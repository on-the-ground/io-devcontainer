# Concurrency: coroutines, actors, futures and JS Promises

The Io scheduler manages three kinds of waits. Each parks the current coroutine
when the result or timer is pending, so other runnable coroutines can proceed.

| Wait | What makes the coroutine runnable |
|---|---|
| Read an `@` Future | The actor returns its result. [C-FUTURE-TRANSPARENT] |
| JS Promise `await` | The promise settles and the host schedules a tick. [C-JS-TIMER] [C-BACKGROUND-RUNS-DURING-AWAIT] |
| `wait(seconds)` | The timer expires. [C-WAIT-TIMER] |

One Io VM is single-threaded. Configure `timeSlice` to let the worker's JS event
loop run during long CPU-bound evals. Independent public calls can overlap
within a VM when `concurrency` is greater than 1. [B-TIME-SLICE]
[B-CONCURRENT-CALLS-PER-WORKER]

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
| awaits a pending JS Promise | yes in this case | C-ATAT-RUNS-DURING-AWAIT |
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
body := p await
```

- A JS Promise becomes an Io Future. `await` parks its coroutine and resumes with
  the value. A rejection raises in that coroutine. [C-JS-AWAIT] [C-JS-REJECT]
- `try` catches rejections in method calls, blocks, `doMessage`, and lazy
  arguments evaluated with `call evalArgAt`. [C-TRY-CATCHES-REJECT]
  [C-TRY-LAZY-ARG-CATCHES-REJECT]
- An uncaught exception after an await is an eval error. Printed output from
  before the await stays available to `ioEval`. [C-ERROR-AFTER-AWAIT]
  [C-PRINTLN-BEFORE-AWAIT]
- Sequential awaits in one coroutine take the sum of their waits. Start
  independent Promises first and consume their results later, or use
  `JS get("Promise") all(list(...))`. [C-AWAITS-SEQUENTIAL]
  [C-START-THEN-AWAIT] [C-PROMISE-ALL]

## Actors and JS Promises together

```io
Http := Object clone do(
    getJson := method(url,
        jsfunction("return fetch(arguments[0]).then(r => r.json())") call(url) await
    )
)
f := Http @getJson("/health")
health := f at("ok")
```

An actor can await directly and return the result. An actor that returns a JS
Promise also works if its caller awaits that promise. [C-ACTOR-AWAITS-JS]
[C-ACTOR-RETURNS-PROMISE]

## Where a coroutine cannot wait

A coroutine can park only when every frame between it and the scheduler is an
Io heap frame. Control flow keeps its state in heap frames, so waiting inside
`foreach`, `while`, `for`, `repeat`, `map`, `select`, a block call and `forward`
works. [C-WAIT-IN-CONTROL-FLOW] A C or JS function that runs an Io block puts
a native frame on that path until the block returns. Inside that block, a wait
that has to suspend raises `can't wait or switch coroutines here`: `wait`,
`yield`, awaiting a JS Promise that Io has not yet seen settle (even one JS has
already resolved), and reading an `@` future that is not ready. Awaiting a
future that has already settled does not suspend and works.

Runtime blacklist for Io 2026.12.7 (callbacks that cannot wait):

| Primitive | Waits in the callback | Evidence |
|---|---|---|
| `sortBy(block)`, `sortInPlaceBy(block)` | ❌ raises | [C-NO-WAIT-IN-SORT] |
| `sortInPlace(expr)` | ✅ keys are computed before the C sort | [C-SORT-IN-PLACE-EXPR-CAN-WAIT] |
| `foreach`, `while`, `for`, `repeat`, `map`, `select`, `block call`, `forward` | ✅ | [C-WAIT-IN-CONTROL-FLOW] |

Recheck this table when the runtime version changes.

- A comparator that only computes works, and so does awaiting a future that
  has already settled. [C-SORT-SYNC-COMPARATOR] To sort by a value that needs
  I/O, use `sortInPlace(expr)` or load the values first.
- Hidden waits count too. A getter that loads on first use fails inside a
  comparator only while its cache is cold, so the bug depends on data and
  order. [C-LAZY-GETTER-IN-SORT] Do the I/O first, then sort plain values:
  `rows map(r, list(r price, r)) sortBy(block(a, b, a at(0) < b at(0)))`.
- Do not catch this error and continue. After a caught `can't wait`, a later JS
  await in the same eval fails with `Scheduler: nothing left to resume so we
  are exiting`. The next eval or `ioCall` is unaffected.
  [C-CAUGHT-CANT-WAIT-BREAKS-EVAL]
- At the JS boundary, what matters is whether JS runs the block while an
  Io-to-JS call is still on the stack, not whether JS uses its result. An
  `Array` `map` callback and an `EventEmitter` listener that `emit()` runs
  during the call both fail; the error reads `JS error in call`. (Register the
  listener as `() => f()`: `EventEmitter` calls listeners with `.apply`, which an
  Io block proxy does not support, so a block passed directly fails even
  without a wait.) A block that
  JS runs later, from a timer, can wait. [B-NO-WAIT-IN-JS-SYNC-CALLBACK]
  [B-JS-ASYNC-CALLBACK-CAN-WAIT]
- `timeSlice` cannot interrupt a loop inside a comparator. For a foreground
  job (`concurrency: 1`, or `ioEval`), a deadline interrupts an endless loop in
  a loop body and the worker keeps its state; inside `sortBy` the deadline
  replaces the worker, and its Lobby state is lost.
  [B-TIMEOUT-INTERRUPTS-SLICED-LOOP] [B-TIMEOUT-REPLACES-WORKER-IN-SORT]
  Concurrent calls behave differently; see `node-bridge.md`.

## Cancellation

A foreground timeout can interrupt an eval. If its worker is reused, detached
coroutines may still run and mutate that VM. Use a signal object and have
background loops check it when they run. See `principles.md` §8 and
`node-bridge.md` for worker deadlines. [B-FOREGROUND-TIMEOUT] [L-ASSIGN-SHADOWS]

A coroutine parked on a JS Promise cannot be cancelled from Io:
`raiseException` on it has no effect, and it resumes when the Promise settles.
[C-PARKED-CORO-NOT-CANCELLABLE] Pass an `AbortSignal`, or have the JS side
settle the Promise, when the wait must end early.

## Algebraic-effect style handlers

`withHandler` + `signal` give resumable, fire-and-forget and abortive handlers
within one coroutine (`language.md`). [L-EFFECT-RESUME] They do not cross `@`:
an actor runs in its own coroutine, whose parent is the scheduler, not the sender.
That last point comes from the original notes and is not covered by a check. Pass
the context, or a signal object, to the actor explicitly instead.

## Runtime versions

This pack targets io-nodejs 1.0.0-rc.1 and its bundled Io 2026.12.7. The
historical scheduler and its limitations are recorded in `sources.md`.
