# Concurrency: coroutines, actors, futures and JS Promises

Io has two separate ways to "wait", and most bugs come from mixing them up.

| | Io scheduler (inside the VM) | JS `await` (whole VM) |
|---|---|---|
| Triggered by | `@`, `@@`, `yield`, using an `@` future | `await` on a JS Promise (an Io `Future` from the bridge) |
| What pauses | one Io coroutine; others run | the **entire** Io VM. `io_eval_input` returns status 2 to JS |
| Who resumes | the Io scheduler | io-nodejs, when the Promise settles |
| JS event loop runs meanwhile | no | yes |

Everything below was verified on the pinned runtime (Io `18646aa` + io-nodejs
0.3.0). Upstream Io changed this model after `cc45e13` (see "Runtime versions").

## Coroutines and the scheduler

- One Io VM is single-threaded. Coroutines switch only cooperatively: at `yield`,
  when a coroutine waits on an `@` future, or when a queued actor message gets a turn.
  There is no preemption, so a tight loop starves every other coroutine.
- A worker thread runs one Io VM. A long Io computation blocks *that worker*, not
  Node's main thread, but every call queued behind it on that worker waits.
  [B-CALLS-SERIAL-PER-WORKER]

## `@`: an asynchronous message with a future

```io
f := Pricing @quote(items)     // returns a future at once; Pricing runs as an actor
other work...
total := f at("total")         // first message to f waits for the result
```

- The future is **transparent**: when the result arrives, the proxy *becomes* the
  value. Use it directly. Any message waits for it, and after that `f` *is* the value.
  [C-FUTURE-TRANSPARENT]
- **Do not send `await` to an `@` future.** It is forwarded to the value, and
  `Number does not respond to 'await'` follows. The exception is a future whose value
  is a JS Promise, covered below. [C-NO-AWAIT-ON-FUTURE]
- Sending `@` creates the actor coroutine but does not yield. The work starts when
  the sender next waits or yields.
- Messages to the same object queue up and run one at a time, in order.
- Never send `@` to `self`.

## `@@`: fire-and-forget

`obj @@work` queues the message and returns nil. When the sender waits on
another actor's `@` future, whether the `@@` runs before that future resolves
depends on the scheduler's queue:

| The sender... | Queued `@@` runs? | Check |
|---|---|---|
| does nothing more | no | C-ATAT-NEEDS-YIELD |
| calls `yield` | yes | C-ATAT-YIELD |
| `await`s a JS Promise (even a `setTimeout` one) | no: the whole VM suspends, and Io's scheduler does not run | C-ATAT-AWAIT-NO-TURN |
| `await`s a JS Promise, then calls `yield` | yes, at the `yield` | C-ATAT-AWAIT-THEN-YIELD |
| waits on a later `@` that schedules a **different** actor with an empty mailbox | no in this case: the scheduler puts that actor at the front of the queue | C-ATAT-FUTURE-WAIT-NO-TURN |
| waits on a later `@` to a **different** actor that was already queued before the `@@` send | yes in this case: the later send leaves that actor's coroutine in its scheduler position | C-ATAT-ALREADY-QUEUED-ACTOR |
| waits on a newer `@` future of the **same** actor | yes: the actor's mailbox runs in order, so the earlier `@@` runs before the `@` it waits on | C-ATAT-SAME-ACTOR-ORDER |

If the sender's eval finishes first, the message may run later or never matter.

```io
Logger @@flush
yield                     // lets the scheduler run queued work
```

Use `@@` only for best-effort background work. A background loop must
`yield` on every iteration and check a cancellation signal (see
`principles.md` §8).

## Exceptions and actors

An exception raised inside an `@` actor **does not reach the sender's `try`**.
Depending on timing you get a dumped exception or a failed eval
("Scheduler: nothing left to resume"). [C-ACTOR-EXCEPTION]
Catch inside the actor and return a value: [C-ACTOR-CATCH-INSIDE]

```io
Repo := Object clone do(
    find := method(id,
        out := nil
        e := try(out = Db fetch(id))
        e catch(Exception, out = Map clone atPut("error", e error))
        out
    )
)
```

## JS Promises from Io

```io
p := jsfunction("return fetch(arguments[0]).then(r => r.text())") call(url)
body := p await                         // VM suspends; resumes with the value [C-JS-AWAIT]
```

- A JS function that returns a Promise gives Io a `Future`. `await` on it suspends
  the whole VM until it settles. Timers and I/O work. [C-JS-TIMER]
- A rejected Promise raises at `await`. Catch it with `try`. Its `error` text is
  `"Future rejected: <message>"`. [C-JS-REJECT] The `try` may sit around a method
  call, a block call, `doMessage` or a loop that awaits [C-TRY-CATCHES-REJECT].
  It must **not** wrap a lazy argument evaluated with `call evalArgAt`, which
  misses rejections. [C-TRY-LAZY-ARG-MISSES-REJECT]
- Anything that escapes after an await is not reported to JS as an error (status 0,
  empty or garbage output). Catch everything before returning. [C-ERROR-AFTER-AWAIT-LOST]
- **Awaits are sequential.** Two awaits one after the other take the sum of their
  waits. [C-AWAITS-SEQUENTIAL]
- **For parallel I/O, start everything before awaiting anything:** [C-START-THEN-AWAIT] [C-PROMISE-ALL]

```io
pUser  := Http getJson("/users/" .. id)        // returns a Promise, does not await
pOrder := Http getJson("/orders?user=" .. id)
user  := pUser await
order := pOrder await
// or: both := JS get("Promise") all(list(pUser, pOrder)) await   -> a List
```

- `println` before an `await` is dropped from the eval's output. Use
  `JS console log` for tracing. [C-PRINTLN-BEFORE-AWAIT] [B-LOG-VIA-CONSOLE]

## Actors and JS Promises together

**An actor method must not `await` a JS Promise.** It works once, then the actor's
next message silently loses its result: the eval reports success with empty
output. [C-ACTOR-AWAITS-JS] Return the Promise instead. The caller's future then
holds a JS Promise, and the caller `await`s it: [C-ACTOR-RETURNS-PROMISE]

```io
Http := Object clone do(
    getJson := method(url,
        jsfunction("return fetch(arguments[0]).then(r => r.json())") call(url)
        // no await here
    )
)
f := Http @getJson("/health")
health := f await              // allowed: the future's value is a JS Promise
```

Simpler still: effect adapters return Promises from **plain** methods (no `@`), and
the domain awaits them, starting independent ones first. You rarely need `@` for
I/O at all.

## Yielding to the JS event loop

- `yield` switches Io coroutines only. It never lets JS run.
- The only way to let the JS event loop run from inside Io is to await a JS Promise.
  `Promise.resolve()` runs microtasks only. A `setTimeout(…, 0)` Promise lets timers
  and I/O run:

```io
Lobby yieldToJs := method(
    jsfunction("return new Promise(r => setTimeout(r, 0))") call await
)
```

- With io-nodejs 0.2.0 and later, Io runs in worker threads, so a long Io computation cannot
  starve the main thread. You need `yieldToJs` only when Io code itself depends on
  JS callbacks that run in its own worker.
- `js-yielder.io` (shipped with io-nodejs) defines a `JSYielder` that reschedules
  itself with `setTimeout`. The original notes found it gets no scheduler turns while
  the main coroutine awaits JS Promises. Do not depend on it. Use an explicit
  `yieldToJs` in long loops instead.

## Cancellation

Nothing can cancel a running coroutine from outside. Share a signal object, and
have loops check it at every yield or await. Chain signals through protos to
cancel a tree with one call. See `principles.md` §8. [L-ASSIGN-SHADOWS]

## Algebraic-effect style handlers

`withHandler` + `signal` give resumable, fire-and-forget and abortive handlers
within one coroutine (`language.md`). [L-EFFECT-RESUME] They do not cross `@`:
an actor runs in its own coroutine, whose parent is the scheduler, not the sender.
That last point comes from the original notes and is not covered by a check. Pass
the context, or a signal object, to the actor explicitly instead.

## Runtime versions

The pinned Io (`18646aa`) uses the "whole VM suspends" model described here.
Upstream commit `cc45e13` (2026-11-16) replaced it with a tick scheduler:
coroutines park on futures, many awaits can be pending at once, and `@` work and
`wait` run inside the JS event loop. That fixes several limits above (sequential
awaits, `@@` starvation, the lone suspended coroutine). It also removes
`io_resume_eval`, so io-nodejs 0.3.0 (and 0.2.0) fails on every `await`. If you move to a newer
Io, re-run `io-pack-check` and expect the C-* rules to change.
