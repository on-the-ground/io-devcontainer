# Rationale: why Io works the way it does

Background for design discussions and code review. These are not rules; the
rules live in `../AGENTS.md`. This page condenses the original lesson notes
(sessions 2, 3, 5 and 6, see `sources.md`).

## Only objects and messages

Io drops the stack, lexical scope, functions, keywords and the boundary between
code and data. What remains is objects that receive messages. Everything else is
rebuilt from those two, inside the language:

- `if`, `while`, `try` are methods. They work because arguments arrive as
  *unevaluated message trees*, and the method decides when (and where) to evaluate
  them. Named parameters are just a convenience that evaluates them eagerly.
- Code is a runtime-inspectable tree of `Message` objects (Lisp's homoiconicity,
  shaped as message sends). `message(...)` captures code; `doMessage` runs it in
  any context. Macros and DSLs need no special machinery.
- Scope is an object. `obj do(...)` runs code *in obj's world*: the receiver
  decides what names mean, not where the code was written.
- State lives in exactly one kind of place: object slots. Globals are Lobby slots,
  locals are slots of a per-call `locals` object, closures keep a reference to that
  object, frames are objects too.

Seen this way, a function is an immature object: its implicit parts (scope, caller,
synchrony, `this`, captured state) become explicit (receiver, parent frame, `@` and
`@@`, slots).

## Message-first, not class-first

A proto is not "a class without the keyword". The proto-versus-class debate still
starts by defining what an object *is*. Io's stronger claim is: **define the
messages, and let objects be the current implementations**. Contracts written as
protocols (message names) are the cheapest to change. Contracts in type
hierarchies are the most expensive. This is the common idea behind Smalltalk
messaging, Go interfaces, Erlang PIDs and hexagonal ports. Objects are
*discovered* from the messages that share context, the way tests drive design in
TDD.

An object is the boundary inside which a message has one meaning, a bounded
context in DDD terms. `clone` makes a new boundary; protos chain boundaries for
delegation; `forward` hands messages a boundary does not understand to someone
who does; `@` sends across boundaries asynchronously.

## Late-bound receivers and the trust boundary

A function call ties caller to implementation at compile time. A message leaves
the receiver open until runtime. That is OOP's laziness (about *who* acts), as FP's
laziness is about *when* something is computed. The price is that nothing proves,
ahead of time, that a receiver understands a message. Io's answer is not checks at
every send. It validates once at the boundary where untrusted input enters, and
trusts the messages inside. Hexagonal adapters, anti-corruption layers and "parse,
don't validate" all say the same thing.

`forward` is not error handling. Its default happens to raise, but overriding it
turns "I don't know this message" into delegation. JS `Proxy` wraps an object from
outside, a decision made by a distrustful sender; `forward` is the receiver
deciding for itself. Use the proto chain for plain delegation and `forward` when
the message *name* is data or every message needs the same treatment.

## Expression problem: rows or columns

OOP groups by type (easy to add a type, harder to add an operation). FP groups by
operation (the reverse). Pick the axis that changes more often in your domain.
Precise types are a bet that the domain is stable. Volatile business rules favour
loose, message-based boundaries, strict at the edge and permissive inside.

## Heap frames: no function colouring

Io keeps execution state in heap-allocated frame objects. The C stack holds one
evaluation loop, however deep the Io call graph goes. Because of that:

- suspending a coroutine means saving a pointer, so there is no `async` keyword and
  no colouring that spreads up the call stack. `42 println` and `future println`
  look the same, and the second simply suspends;
- an `@` future can *become* its value (`_become`) instead of staying a container
  to unwrap. JS Promises are monads that track the effect explicitly; Io futures
  are transparent stand-ins;
- under WASM, JS `await` parks the coroutine while runnable work continues. The
  host schedules a tick when the Promise settles and the coroutine resumes with
  its preserved frames. [C-JS-AWAIT] [C-BACKGROUND-RUNS-DURING-AWAIT]

The cost is stack locality (cache misses, GC pressure). For I/O-bound services that
cost is small next to network latency. With io-nodejs you scale CPU by adding
workers (separate VMs).

## Cooperative scheduling, object-owned lifecycles

Io coroutines give queued work a turn when they yield or wait. The bridge can
also slice a long evaluation to give the Node worker's event loop a turn.
[C-ATAT-YIELD] [C-ATAT-RUNS-DURING-AWAIT] [B-TIME-SLICE]
For cooperative domain cancellation, a task stops when the scope object it belongs to says so
(compare Go's `context`, which follows
the call chain, and Erlang supervisors, which follow ownership). The same
isolation that makes coroutines safe stops effect handlers (`withHandler`) and
exceptions from crossing into actors on their own. Context must be passed
explicitly.

## Effects at the edge

Haskell tracks effects in types. Io isolates them behind object boundaries: the
domain sends messages, and adapters at the boundary talk to the outside world.
With io-nodejs the natural boundary is the JS/Io split itself: Io decides, JS acts
(`principles.md` §3).
