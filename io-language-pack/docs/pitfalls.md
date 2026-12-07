# Pitfalls: symptom → cause → fix

Search this page for the symptom you see. Ids in brackets are checks:
`io-pack-check <ID>` confirms the behaviour on the installed runtime.

## Loading and parsing

| Symptom | Cause | Fix |
|---|---|---|
| `Object does not respond to '/'` (or `'L'`, or another odd one-letter name) while loading a file | Non-ASCII character in a comment or string in Io source [L-SOURCE-ASCII-COMMENT] | Make the file pure ASCII: `grep -nP '[^\x00-\x7F]' *.io`. Pass non-ASCII text in as data [L-TEXT-AS-DATA] |
| `memory access out of bounds` from `ioEval` | Non-ASCII string literal in source [L-SOURCE-ASCII-STRING] | Same as above |
| `loadIo` rejects with `ENOENT` | Relative `ioFiles` path, resolved against `process.cwd()` [B-IOFILES-CWD] | Build absolute paths: `fileURLToPath(new URL("./x.io", import.meta.url))` |
| `Error: input too long (max 65535 bytes)` / status -1 | One eval or one file is over 64 KB [B-EVAL-INPUT-LIMIT] | Split the file and list every part in `ioFiles` |
| Works in `io -e`, fails through io-nodejs | The CLI is a different build: UTF-8 is fine there and `JS` is missing | Test bridge code through io-nodejs (`node-bridge.md` § "Running a snippet") |

## Wrong or missing results

| Symptom | Cause | Fix |
|---|---|---|
| `ioCall` returns the printed text and the return value is gone | `println` in the method [B-CALL-PRINTLN-REPLACES] | Don't print. Log with `JS console log(...)` [B-LOG-VIA-CONSOLE] |
| Debug `println` before an `await` never shows up | Output written before an await is dropped [C-PRINTLN-BEFORE-AWAIT] | `JS console log(...)` |
| `ioCall` returns ` Map_0x...:` or ` Coroutine_0x...` text | A Map was returned as-is, or an error escaped after an await [B-CALL-RETURN-JSON] [C-ERROR-AFTER-AWAIT-LOST] | Return `asJson`; catch everything in async entry methods; reject non-JSON output in the adapter |
| `ioCall` returns `""` for an operation that should have failed | Exception or rejected Promise after an await was swallowed [C-ERROR-AFTER-AWAIT-LOST] | Same as above. Use `guarded(block(...))`, not a lazy-argument wrapper [C-TRY-LAZY-ARG-MISSES-REJECT] |
| Numbers come back as strings in JS | `ioCall` always resolves to a string [B-CALL-RETURNS-STRING] | Return `asJson` and `JSON.parse` |
| `nil does not respond to ...` reading an arg | Wrong key, or `args get("k")` [B-CALL-ARGS-GET] | `args at("k")`. Missing keys and `null` are nil [B-CALL-ARG-TYPES] |
| A nested object arg has no `at` | Nested objects arrive as JSObject [B-CALL-NESTED-OBJECT] | `obj get("k")`, or flatten the args |
| `JSON.stringify` of a value from Io gives `{}` | An Io Map was passed to JS [B-IO-MAP-TO-JS] | Pass `asJson` text, or a List |
| `"#{x}"` shows up literally | Interpolation is explicit [L-INTERPOLATE] | `"#{x}" interpolate` |
| A method returns an object instead of the computed value | `obj do(...)` returns `obj` [L-DO-CONTEXT] | Make the value the last expression *outside* `do`, or use a method |
| `catch(...)` result is nil | `catch` drops its body's value [L-CATCH-RETURNS-NIL] | Assign inside the body: `e catch(X, out = ...)` [L-CATCH-ASSIGN-LOCAL] |
| Clones affect each other's lists or maps | The List/Map lives on the proto [L-PROTO-SHARED-STATE] | Create it in `init` |
| Setting a flag on a child scope doesn't affect siblings | `=` through a clone made a shadow slot [L-ASSIGN-SHADOWS] | Change state via a method on the object that owns the slot |
| `x does not respond to 'y'` inside a returned method | Methods don't capture their creation scope [L-METHOD-NO-CLOSURE] | Return a `block`, or store the value in a slot |
| Text length looks doubled | `size` counts UTF-8 bytes [L-TEXT-AS-DATA] | Count characters in JS, or keep the text opaque in Io |

## Concurrency

| Symptom | Cause | Fix |
|---|---|---|
| `Number does not respond to 'await'` (or `Sequence`, `Map`) | `await` sent to an `@` future [C-NO-AWAIT-ON-FUTURE] | Use the future as the value: `f + 0`, `f at("k")` [C-FUTURE-TRANSPARENT] |
| An actor works once, then later calls return empty | The actor awaits a JS Promise itself [C-ACTOR-AWAITS-JS] | Return the Promise and await in the caller [C-ACTOR-RETURNS-PROMISE] |
| `try` around an actor result never catches | Exceptions don't cross `@` [C-ACTOR-EXCEPTION] | Catch inside the actor and return an error value [C-ACTOR-CATCH-INSIDE] |
| `Scheduler: nothing left to resume so we are exiting` | An actor raised and the main coroutine waited on its future | Same as above |
| `@@` work never happens | JS awaits suspend the VM. Waiting on another actor's `@` future can leave the work queued [C-ATAT-AWAIT-NO-TURN] [C-ATAT-FUTURE-WAIT-NO-TURN] [C-ATAT-ALREADY-QUEUED-ACTOR] | Use explicit `yield` in the sender's loop for best-effort work [C-ATAT-AWAIT-THEN-YIELD]. Use `@` and wait for the result when the work must finish |
| N I/O calls take N × latency | Awaits are sequential [C-AWAITS-SEQUENTIAL] | Create all Promises first, then await [C-START-THEN-AWAIT], or `JS get("Promise") all(list(...)) await` [C-PROMISE-ALL] |
| `JS Promise all(...)` fails strangely | 0-arg message auto-calls `Promise()` [B-JS-ZERO-ARG-AUTOCALL] | `JS get("Promise") all(...)` |
| `ioCall` never resolves | A stuck eval: see the hang below, an infinite loop, or a Promise that never settles [B-EVAL-CAN-HANG] | Timeout wrapper, then `closeIo()` + `loadIo()` (`node-bridge.md`) |
| An eval hangs on `list(..., x hasSlot("k"), ...)` | VM bug when `hasSlot` is false inside `list(...)` args [B-EVAL-CAN-HANG] | Assign to a local first: `h := x hasSlot("k"); list(h)` |
| Concurrent requests are slow | One call per worker at a time [B-CALLS-SERIAL-PER-WORKER] | More `workers`; keep I/O in JS, not in Io |

## Workers and state

| Symptom | Cause | Fix |
|---|---|---|
| `Object does not respond to 'f'` on some calls only | `f` was defined with `ioEval`, so only one worker has it [B-EVAL-DEFINES-ONE-WORKER] | Define everything through `ioFiles` |
| Counters or caches disagree between requests | Each worker has its own Lobby [B-WORKERS-ISOLATED] | Keep shared state in JS or a database |
| Two concurrent requests both succeed against the same stock or balance | The adapter read state, awaited `ioCall`, then wrote; another request ran in between (`examples/orders`) | Make read, decide and write atomic per key: transaction, conditional update, or a per-key lock (`principles.md` §3) |
| Data from a previous request shows up in the next | Lobby state persists per worker [B-STATE-PERSISTS] | Keep request data in `args` and locals only |
| `JS get("myPool")` is `undefined` in Io | Main-thread globals are invisible in the worker [B-MAIN-GLOBALS-INVISIBLE] | Keep I/O in the JS adapter, or `import()` inside the worker [B-WORKER-IMPORT] |
| An `ioCall` made at startup never settles | Called before `loadIo` resolved: it waits in the queue, and nothing drains it until another call arrives (read from `bridge.mjs`) | `await loadIo(...)` before `listen()` |
| Process exits right after `listen()` / VM gone | `closeIo` chained to `main().finally()` | Close in the shutdown handler, after `server.close` (`node-bridge.md`) |
| Unexpected code runs inside Io | The `ioCall` method name came from input [B-METHOD-NAME-IS-CODE] | Only constant method names; map routes to names in JS |

## Things older notes say that are wrong on this runtime

- `result await` on an `@` future: use the value. [C-NO-AWAIT-ON-FUTURE]
- "println output and the return value are joined": the println text *replaces*
  the value. [B-CALL-PRINTLN-REPLACES]
- `io.lobby.method()` from JS: not exported by io-nodejs (since 0.2.0). [B-PUBLIC-API]
- `args get("key")` (package README): use `at`. [B-CALL-ARGS-GET]
- `respondsTo`: does not exist in this build. [L-NO-RESPONDSTO]
- `e coroutine backtraceString`: does not exist in this build.
- "Store catch results in a Lobby slot": a local works. [L-CATCH-ASSIGN-LOCAL]
- "`removeProto` may not exist": it does. [L-PROTOS-EDIT]
- `loadIo` default of 1 worker (README): it is 2. [B-DEFAULT-WORKERS]

`sources.md` lists every correction with its origin.
