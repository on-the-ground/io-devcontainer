# Design principles

How to shape an Io program, and where Io stops and JS starts when you embed it
with io-nodejs. These are design rules. The runtime facts they rest on carry
check ids (see `../AGENTS.md`).

## 1. Start from messages, not objects

Write down the messages first: what the caller wants to say, such as
`placeOrder(args)`, `quote(items)` or `repo findById(id)`. The objects come later,
as whatever currently answers those messages.

- A message name is the contract. The object behind it can be replaced; the line
  that sends the message cannot.
- Do not build a proto hierarchy up front. Objects are *discovered*: once several
  messages share state and vocabulary, that cluster becomes an object.
- Name messages in the domain's language. The same name may mean different things
  on different objects. That is intended, because each object is its own
  interpretation boundary (a DDD bounded context).

```io
// The caller only knows the protocol; Pricing can be swapped for a test double.
Checkout := Object clone do(
    pricing := nil
    total := method(items, pricing quote(items) at("total"))
)
```

## 2. An object is a boundary of meaning and of state

- Object slots are the only place to keep state between messages. Method locals
  are fresh on every call.
- A leading `_` marks an internal slot (Io convention: one underscore, not two).
  Internal slots are where mutable state lives. Change them **through methods**:
  assigning a proto's slot through a clone creates a shadow slot on the clone, and
  the proto (and its other clones) never see the change. [L-ASSIGN-SHADOWS]
- Per-instance mutable state is created in `init`, never as a List/Map literal in
  the proto's `do(...)`. A literal there is shared by every clone. [L-PROTO-SHARED-STATE]

```io
Cart := Object clone do(
    init := method(self _lines := list())      // each clone gets its own list
    add := method(sku, qty, _lines append(list(sku, qty)); self)
    lineCount := method(_lines size)
)
```

## 3. Io is the domain; JS is the platform

io-nodejs gives you a hexagonal split for free. Use it on purpose.

| Layer | Lives in | Responsibility |
|---|---|---|
| Inbound adapter | JS (Express, Nest, CLI) | Parse and validate the request, call `ioCall`, map the result to HTTP |
| Domain | Io (`*.io` loaded with `ioFiles`) | Decisions, invariants, calculations. Returns JSON. |
| Outbound adapters | JS | Databases, HTTP clients, queues, clocks |

**Default style: functional core, imperative shell.** The JS adapter reads the data
the decision needs, passes it to Io, and carries out the commands Io returns.

```text
JS: load order + stock from DB  ->  ioCall("placeOrder", {...})  ->  Io decides
JS: <- {"ok":true,"reserve":[...],"events":[...]}  ->  JS writes to DB, publishes events
```

The read, the Io decision and the write must be **atomic per aggregate**. `ioCall`
awaits between the read and the write, and other requests run in that gap. Without
a guard, two orders can both see the same stock and both succeed. Use a
transaction, a conditional update (`... WHERE stock >= qty`), or a per-key lock in
the adapter (`examples/orders/server.mjs`).

- Io runs in a worker thread and cannot see main-thread objects (DB pools, clients).
  [B-MAIN-GLOBALS-INVISIBLE]
- JS `await` parks the current coroutine. Each worker admits one public call by
  default, and `concurrency` can admit more. [C-BACKGROUND-RUNS-DURING-AWAIT]
  [B-CALLS-SERIAL-PER-WORKER] [B-CONCURRENT-CALLS-PER-WORKER]
- An actor can await, and it must handle its own exceptions if the sender needs
  an error result. [C-ACTOR-EXCEPTION] [C-ACTOR-AWAITS-JS]

**Io-side effects are the exception.** Use them only when Io must orchestrate several
dependent I/O steps that JS would otherwise have to drive in a loop. Then:

- put each effect behind one adapter object (`Clock`, `Http`, `Repo`) whose
  methods *return Promises*, and let the domain `await` them in one place;
- get modules inside the worker with `jsfunction("return import('pkg')") call await`,
  cache the module in a slot, and do it once per worker; [B-WORKER-IMPORT]
- start independent requests before awaiting any of them. [C-START-THEN-AWAIT]

## 4. Domain entry points are pure functions of their args

Each worker keeps its Lobby for the whole process, and several workers run side by
side. Whatever an entry method leaves in Lobby is seen by later calls on that
worker only. [B-STATE-PERSISTS] [B-WORKERS-ISOLATED]

- An entry method (`Lobby placeOrder := method(args, ...)`) reads only `args`, its
  locals, and *immutable* configuration loaded at startup.
- Durable or shared state belongs in the outbound side (DB, cache), not in Lobby.
- Caches in Lobby are fine only if they are per-worker by nature, such as memoised
  pure functions.

## 5. One trust boundary, then trust

Validate where the outside world enters: the JS adapter (schema validation) and
the first lines of the Io entry method (domain invariants). Inside the domain,
send messages without defensive checks. There is no `respondsTo` in this build
anyway [L-NO-RESPONDSTO], and sprinkling checks everywhere is a design smell, not
safety.

```io
Lobby placeOrder := method(args,
    qty := args at("qty")
    (qty isNil or qty < 1) ifTrue(return Result fail("qty must be >= 1"))
    // from here on, trust qty
    Result ok(Orders place(args at("sku"), qty))
)
```

## 6. Errors become values at the boundary

- Inside the domain, raise domain errors: `InvalidOrder := Exception clone`, then
  `InvalidOrder raise("...")`. Catch them by proto. [L-CATCH-BY-PROTO]
- At the entry method, turn known domain errors into a result value
  (`{"ok":false,"error":"..."}`) so the adapter can map them to 4xx. Let unknown
  errors escape: `ioCall` rejects, and the adapter answers 500. [B-CALL-THROWS]
- Exceptions also reject after a JS await. The orders example uses
  `guarded(block(...))` to return structured Result JSON for both domain and
  internal errors. [C-ERROR-AFTER-AWAIT] [B-CALL-THROWS]
- An actor catches its own errors and returns a value, because the caller's `try`
  never sees them. [C-ACTOR-EXCEPTION] [C-ACTOR-CATCH-INSIDE]
- `catch` throws away its body's value: assign to a local inside the body.
  [L-CATCH-RETURNS-NIL] [L-CATCH-ASSIGN-LOCAL]

## 7. Plain sends in the domain; `@` at the edges

- Domain-to-domain collaboration uses ordinary synchronous sends.
- Use `@` to overlap work on independent actors. Await JS Promises inside an
  actor or start several Promises before awaiting them in one coroutine.
  [C-ACTOR-AWAITS-JS] [C-START-THEN-AWAIT]
- Use `@@` for best-effort work. Yielding or waiting on a pending Promise can
  give it a turn. Use `@` and consume its result when completion matters.
  [C-ATAT-YIELD] [C-ATAT-RUNS-DURING-AWAIT] [C-ATAT-SAME-ACTOR-ORDER]
- Never send `@` to `self`. It queues on your own mailbox while you are processing it.

## 8. Cancellation is cooperative and object-based

Use a shared signal object to stop detached domain work and check it at every
yield point. The bridge's foreground evaluation deadline can leave detached
work running. [B-FOREGROUND-TIMEOUT]

```io
AbortSignal := Object clone do(
    init := method(self _aborted := false)
    abort := method(_aborted = true)          // change state through a method
    isAborted := method(_aborted)
)
// Worker loop:  loop(signal isAborted ifTrue(break); step; yield)
```

Chain scopes with protos (`child appendProto(parent)`, a child scope that does not
own `_aborted`) to cancel a whole tree with one `abort`. Never write `_aborted`
directly on a child: that makes a shadow slot and cuts the chain. [L-ASSIGN-SHADOWS]

## 9. Use dynamic features deliberately

`forward`, `setSlot` from code, message objects, and unevaluated arguments are
powerful. Reach for them when the message name itself is data (`findByEmail`),
when every message needs the same wrapping (logging, remote proxy), or when you
need control flow you define yourself. For plain delegation, use the proto chain
(`appendProto`). [L-FORWARD] [L-LAZY-ARGS] [L-PROTOS-EDIT]
