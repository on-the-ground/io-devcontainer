# Sources, verification and corrections

## Where the content comes from

| Source | Used for |
|---|---|
| `on-the-ground/iolang-lesson-learned`, `lesson_learned_1.md` … `_8.md` (8 working sessions) | Principles, rationale, and the first draft of every rule |
| [`lesson_learned_9.md`](https://github.com/on-the-ground/iolang-lesson-learned/blob/main/lesson_learned_9.md) | Changes to the scheduler and Node bridge in the 1.0 release candidate |
| `@on-the-ground/io-nodejs` (npm `latest`, verified on 1.2.0): `bridge.mjs`, `bridge-worker.mjs`, `io/bridge.io`, `io/call.io`, `bridge.d.ts`, README | Bridge API and its behaviour |
| Upstream Io (`IoLanguage/io`), `agents/wasm/Bridge.md`, `llms-full.txt`, commit history | Value mapping, JSObject API, runtime versions |
| Runs on the pinned runtime (`checks/cases.mjs`, probes during authoring) | Final say on every tagged rule |

Mapping from notes to docs:

| Notes | Topics | Now in |
|---|---|---|
| 1 | WASM build, bridge exports, actors, try/catch, JS calls, hexagonal outline | `node-bridge.md`, `concurrency.md`, `language.md`, `principles.md` §3 |
| 2 | Futures and `_become`, scheduling, IoState/workers, resident actors, cancellation, heap frames | `concurrency.md`, `principles.md` §8, `rationale.md` |
| 3 | `do()`, scope as object, homoiconicity, lazy args, `forward`, try/catch internals, JS event-loop yield | `language.md`, `rationale.md`, `concurrency.md` |
| 4 | `ioCall` convention, sync vs async entry, yield chain, "`@` by default" | `node-bridge.md`, `principles.md` §7, `concurrency.md` |
| 5 | Objects as bounded contexts, duck typing, OOP vs FP, BEAM comparison | `principles.md` §1–2, `rationale.md` |
| 6 | Proto API, `withHandler`/`signal`, actor boundaries, AbortSignal, trust boundary, stackless evaluator, `@@` conditions | `language.md`, `concurrency.md`, `principles.md` §5, §8 |
| 7 | Scheduler queue order, why JSYielder starves | `concurrency.md` § "`@@`: fire-and-forget" |
| 8 | `bridge.mjs` vs `_bridge.mjs`, teardown, reference passing, blocks vs methods, `interpolate`, `ioCall` output | `node-bridge.md`, `language.md` |
| 9 | Tick scheduling, JS Promise waits, worker concurrency, output isolation and cancellation | `concurrency.md`, `node-bridge.md`, `rationale.md` |

## Historical corrections on io-nodejs 0.3.0

These observations were recorded on Io `18646aa` with io-nodejs 0.3.0 (and
earlier on 0.2.0). The historical check IDs are from that version of the pack.

| Earlier claim | Observed on 0.3.0 | Historical check ID |
|---|---|---|
| `result await` on an `@` future (notes 1, 2, 4) | Fails: `await` is forwarded to the value. Use the value directly | C-NO-AWAIT-ON-FUTURE, C-FUTURE-TRANSPARENT |
| "Always store a future in a variable; inline use misbehaves" (note 1) | Inline `A @m(1) + 0` works | C-FUTURE-TRANSPARENT |
| An actor may `await` JS internally (note 1, §8-3/8-4 examples) | Works once; the actor's next message silently loses its result. Superseded on the tick runtime | C-ACTOR-AWAITS-JS |
| io-nodejs README: actor `await` fails because of a "second scheduler hop" | The visible failure is mostly `await` sent to a non-Promise future; the lasting hazard is the lost results above. Actors returned Promises as a workaround. Superseded on the tick runtime | C-NO-AWAIT-ON-FUTURE, C-ACTOR-RETURNS-PROMISE |
| `println` output and return value are concatenated (note 8 §9) | Printed text replaces the value; text printed before an await is dropped (note 1 §6 was right about the latter). Superseded on the tick runtime | B-CALL-PRINTLN-REPLACES, C-PRINTLN-BEFORE-AWAIT |
| Catch results must go through a Lobby slot (notes 1, 3) | A local of the enclosing method works | L-CATCH-ASSIGN-LOCAL |
| Use `io.lobby.method()` from JS (note 1 §3) | Not exported since io-nodejs 0.2.0; `ioCall` replaced it (note 4 already flagged it) | B-PUBLIC-API |
| `args get("key")` (io-nodejs README and `bridge.d.ts`) | Fails; `args at("key")` (as in `_bridge.d.ts`) | B-CALL-ARGS-AT, B-CALL-ARGS-GET |
| `loadIo` default `workers: 1` (README, `bridge.d.ts`) | Code default is 2 | B-DEFAULT-WORKERS |
| `respondsTo` for contract checks (notes 3, 6) | Not in this build; use `hasSlot` | L-NO-RESPONDSTO |
| `removeProto` uncertain (note 6) | Works | L-PROTOS-EDIT |
| `e coroutine backtraceString` (note 2) | Not in this build | (authoring probe) |
| Io Map → JS object for `JSON.stringify` (upstream Bridge.md) | Arrives unusable (`{}`); send `asJson` | B-IO-MAP-TO-JS |
| `@@` effectively never runs once JS awaits are involved (note 6 §13) | JS awaits suspend the VM. An explicit `yield` can run the queued work after an await. Another actor's `@` can resolve before the `@@` if the scheduler inserts that actor at the front (note 7). An actor already queued before the `@@` send can leave the `@@` ahead of it. Waiting on a later `@` to the same actor runs its earlier `@@` first. JS await behavior changed on the tick runtime | C-ATAT-AWAIT-NO-TURN, C-ATAT-AWAIT-THEN-YIELD, C-ATAT-FUTURE-WAIT-NO-TURN, C-ATAT-ALREADY-QUEUED-ACTOR, C-ATAT-SAME-ACTOR-ORDER |
| JS event loop starvation by long Io loops (notes 3, 4, 5) | Since io-nodejs 0.2.0, Io runs in worker threads: the main thread is not starved; calls queued on a worker wait. The tick runtime also offers `timeSlice` and configurable concurrency | B-CALLS-SERIAL-PER-WORKER |
| "`@` unless there is a reason not to" (note 4 §7) | Kept as a principle, but this runtime usually supplies the reasons; the pack recommends plain sends in the domain and `@` at effect edges | principles.md §7 |
| `ioCall` rejects on any Io exception (package docs) | Only when nothing has been awaited; after an await, an escaping error resolves as empty or garbage output. Superseded on the tick runtime | C-ERROR-AFTER-AWAIT-LOST |

New findings while verifying (not in the notes):

- Non-ASCII characters in a string literal also break the VM, not only in comments.
  [L-SOURCE-ASCII-STRING]
- `try` around `call evalArgAt(n)` misses rejected Promises. [C-TRY-LAZY-ARG-MISSES-REJECT]
- `list(... hasSlot(...) ...)` can hang the VM. [B-EVAL-CAN-HANG]
- Main-thread globals are invisible to Io; dynamic `import()` works inside the
  worker. [B-MAIN-GLOBALS-INVISIBLE] [B-WORKER-IMPORT]
- The `ioCall` method name is evaluated as code. [B-METHOD-NAME-IS-CODE]
- Awaits never overlap; starting Promises first does overlap them.
  [C-AWAITS-SEQUENTIAL] [C-START-THEN-AWAIT]

## Runtime versions

| Component | Verified |
|---|---|
| `@on-the-ground/io-nodejs` | `1.2.0` (npm `latest`) |
| Bundled Node WASM | `@iolanguage/io@2026.12.7` |
| Io source for CLI and browser REPL | `d04d311640c0591de09514a2bf045ae4bfa8f9c4`, the npm runtime's source revision |
| Node.js | 24 |

The old bridge required `io_resume_eval` from Io `18646aa`. The
RC uses the tick scheduler and loads its compatible WASM from
`@iolanguage/io` by default. The current checks cover the changed behavior:

- JS awaits park a coroutine, giving runnable actors a turn, and actors can await
  directly. [C-ATAT-RUNS-DURING-AWAIT] [C-ACTOR-AWAITS-JS]
- Exceptions after an await are reported, lazy argument rejection can be caught,
  and printing survives an await without replacing a call's return value.
  [C-ERROR-AFTER-AWAIT] [C-TRY-LAZY-ARG-CATCHES-REJECT]
  [C-PRINTLN-BEFORE-AWAIT] [B-CALL-PRINTLN-INDEPENDENT]
- UTF-8 comments and `hasSlot` inside `list` work. Keep string literals ASCII.
  [L-SOURCE-UTF8-COMMENT] [L-SOURCE-ASCII-STRING] [B-EVAL-HASSLOT-LIST]
- `call` only dispatches allowed Lobby methods. [B-CALL-LOBBY-METHOD]

1.1.0 adds worker replacement for concurrent deadlines and size-limit error
codes. [B-CONCURRENT-TIMEOUT-KEEPS-WORKER] [B-CONCURRENT-TIMEOUT-UNBLOCKS-QUEUE]
[B-CONCURRENT-TIMEOUT-REPLACES-BLOCKED-WORKER] [B-REPLACED-WORKER-HOLDS-KEY]
[B-BRIDGE-VALUE-LIMIT]

1.2.0 adds `IoPool` instances with `onOutput`, and deprecates the module-level
`loadIo`, `ioCall`, `ioEval` and `closeIo`. A failed call's printed output goes
to `onOutput` instead of its error, and non-ASCII results and errors arrive
intact. [B-POOLS-ISOLATED] [B-ON-OUTPUT] [B-FAILED-CALL-OUTPUT]
[B-OUTPUT-LISTENER-ERROR] [B-UTF8-TEXT] [B-DEPRECATED-WRAPPERS]

## Keeping the pack honest

- A new runtime rule needs a case in `checks/cases.mjs` and its id in the text.
- A failing check means the text is stale: fix the text (or the runtime), never the
  check's expectation alone.
- `VERSIONS` (written at image build) records what this image actually runs.
