# Sources, verification and corrections

## Where the content comes from

| Source | Used for |
|---|---|
| `on-the-ground/iolang-lesson-learned`, `lesson_learned_1.md` … `_8.md` (8 working sessions) | Principles, rationale, and the first draft of every rule |
| `@on-the-ground/io-nodejs` (npm `latest`, verified on 0.3.0): `bridge.mjs`, `_bridge.mjs`, `bridge.d.ts`, README | Bridge API and its behaviour |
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
| 7 | Scheduler queue order, why JSYielder starves | `concurrency.md` § "Yielding to the JS event loop" |
| 8 | `bridge.mjs` vs `_bridge.mjs`, teardown, reference passing, blocks vs methods, `interpolate`, `ioCall` output | `node-bridge.md`, `language.md` |

## Corrections to the notes and package docs

Every item was observed on Io `18646aa` + io-nodejs 0.3.0 (and earlier on 0.2.0). The check id reproduces
it.

| Earlier claim | Observed | Check |
|---|---|---|
| `result await` on an `@` future (notes 1, 2, 4) | Fails: `await` is forwarded to the value. Use the value directly | C-NO-AWAIT-ON-FUTURE, C-FUTURE-TRANSPARENT |
| "Always store a future in a variable; inline use misbehaves" (note 1) | Inline `A @m(1) + 0` works | C-FUTURE-TRANSPARENT |
| An actor may `await` JS internally (note 1, §8-3/8-4 examples) | Works once; the actor's next message silently loses its result | C-ACTOR-AWAITS-JS |
| io-nodejs README: actor `await` fails because of a "second scheduler hop" | The visible failure is mostly `await` sent to a non-Promise future; the lasting hazard is the lost results above. The README's rule (actors return Promises) stands | C-NO-AWAIT-ON-FUTURE, C-ACTOR-RETURNS-PROMISE |
| `println` output and return value are concatenated (note 8 §9) | Printed text replaces the value; text printed before an await is dropped (note 1 §6 was right about the latter) | B-CALL-PRINTLN-REPLACES, C-PRINTLN-BEFORE-AWAIT |
| Catch results must go through a Lobby slot (notes 1, 3) | A local of the enclosing method works | L-CATCH-ASSIGN-LOCAL |
| Use `io.lobby.method()` from JS (note 1 §3) | Not exported since io-nodejs 0.2.0; `ioCall` replaced it (note 4 already flagged it) | B-PUBLIC-API |
| `args get("key")` (io-nodejs README and `bridge.d.ts`) | Fails; `args at("key")` (as in `_bridge.d.ts`) | B-CALL-ARGS-AT, B-CALL-ARGS-GET |
| `loadIo` default `workers: 1` (README, `bridge.d.ts`) | Code default is 2 | B-DEFAULT-WORKERS |
| `respondsTo` for contract checks (notes 3, 6) | Not in this build; use `hasSlot` | L-NO-RESPONDSTO |
| `removeProto` uncertain (note 6) | Works | L-PROTOS-EDIT |
| `e coroutine backtraceString` (note 2) | Not in this build | (authoring probe) |
| Io Map → JS object for `JSON.stringify` (upstream Bridge.md) | Arrives unusable (`{}`); send `asJson` | B-IO-MAP-TO-JS |
| `@@` effectively never runs once JS awaits are involved (note 6 §13) | JS awaits suspend the VM. An explicit `yield` can run the queued work after an await. Another actor's `@` can resolve before the `@@` if the scheduler inserts that actor at the front (note 7). An actor already queued before the `@@` send can leave the `@@` ahead of it. Waiting on a later `@` to the same actor runs its earlier `@@` first | C-ATAT-AWAIT-NO-TURN, C-ATAT-AWAIT-THEN-YIELD, C-ATAT-FUTURE-WAIT-NO-TURN, C-ATAT-ALREADY-QUEUED-ACTOR, C-ATAT-SAME-ACTOR-ORDER |
| JS event loop starvation by long Io loops (notes 3, 4, 5) | Since io-nodejs 0.2.0, Io runs in worker threads: the main thread is not starved; only calls queued on that worker wait | B-CALLS-SERIAL-PER-WORKER |
| "`@` unless there is a reason not to" (note 4 §7) | Kept as a principle, but this runtime usually supplies the reasons; the pack recommends plain sends in the domain and `@` at effect edges | principles.md §7 |
| `ioCall` rejects on any Io exception (package docs) | Only when nothing has been awaited; after an await, an escaping error resolves as empty or garbage output | C-ERROR-AFTER-AWAIT-LOST |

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

| Component | Verified | Notes |
|---|---|---|
| Io | `18646aa32ad90642ac6b7982850a21b6906a9850` (2026-11-16) | Last commit before `cc45e13` "Browser scheduler" |
| `@on-the-ground/io-nodejs` | 0.3.0 (npm `latest`, published 2026-12-07; GitHub `main` 364ede1) | Same code as 0.2.0 (2026-05-26, GitHub 2a39539): the release only bumps `package.json`. The worker pool, `closeIo` and output stripping arrived in 0.2.0 |
| Node.js | 24 (devcontainer base image) | |

With Io at `cc45e13` or later, io-nodejs 0.3.0 (like 0.2.0) throws
`wasm.exports.io_resume_eval is not a function` on every JS `await` (every check
that awaits a Promise fails). The image therefore pins Io with the `IO_REF` build argument. Upstream
also publishes its own Node/browser package, `@iolanguage/io`, built for the new
scheduler. Moving to it, or porting io-nodejs to the tick API, would change many of
the C-* and B-* rules. Re-run `io-pack-check` after any such move.

## Keeping the pack honest

- A new runtime rule needs a case in `checks/cases.mjs` and its id in the text.
- A failing check means the text is stale: fix the text (or the runtime), never the
  check's expectation alone.
- `VERSIONS` (written at image build) records what this image actually runs.
