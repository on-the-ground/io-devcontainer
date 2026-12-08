# Pitfalls: symptom → cause → fix

Search this page for the symptom you see. Ids in brackets are checks:
`io-pack-check <ID>` confirms the behaviour on the installed runtime.

## Loading and parsing

| Symptom | Cause | Fix |
|---|---|---|

| Literal text is corrupted even though eval succeeded | Non-ASCII content in an Io string literal [L-SOURCE-ASCII-STRING] | Pass the text as data [L-TEXT-AS-DATA]. UTF-8 comments work [L-SOURCE-UTF8-COMMENT] |
| `IoPool.load` rejects with `ENOENT` | Relative `ioFiles` path, resolved against `process.cwd()` [B-IOFILES-CWD] | Build absolute paths: `fileURLToPath(new URL("./x.io", import.meta.url))` |
| `Error: input too long (max 65535 bytes)` / status -1 | One eval or one file is over 64 KB [B-EVAL-INPUT-LIMIT] | Split the file and list every part in `ioFiles` |
| `RangeError` with `ERR_IO_ARGS_TOO_LARGE` or `ERR_IO_RESULT_TOO_LARGE` | A `call` value is over the 65536-byte bridge buffer [B-BRIDGE-VALUE-LIMIT] | Pass large data by reference or in parts (`node-bridge.md`) |
| Works in `io -e`, fails through io-nodejs | The CLI is a different build: UTF-8 is fine there and `JS` is missing | Test bridge code through io-nodejs (`node-bridge.md` § "Running a snippet") |

## Wrong or missing results

| Symptom | Cause | Fix |
|---|---|---|

| `call` returns a string like ` Map_0x...:` | A Map was returned as-is [B-CALL-RETURN-JSON] | Return `asJson` and parse the result in the adapter |
| An entry method rejects with an exception after an await | The exception escaped the method [B-CALL-THROWS] [C-ERROR-AFTER-AWAIT] | Handle the rejection in JS or catch expected domain errors in the Io method and return a Result |
| Numbers come back as strings in JS | `call` always resolves to a string [B-CALL-RETURNS-STRING] | Return `asJson` and `JSON.parse` |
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

| `try` around an actor result never catches | Exceptions don't cross `@` [C-ACTOR-EXCEPTION] | Catch inside the actor and return an error value [C-ACTOR-CATCH-INSIDE] |
| `Scheduler: nothing left to resume so we are exiting` | An actor raised and the main coroutine waited on its future | Same as above |
| Queued `@@` work has not started | The sender has yet to give the actor a turn. Yielding or awaiting a pending JS Promise can give it one [C-ATAT-NEEDS-YIELD] [C-ATAT-YIELD] [C-ATAT-RUNS-DURING-AWAIT] | Use `@` and wait for the result when the work must finish |
| `can't wait or switch coroutines here` | A `sortBy`/`sortInPlaceBy` comparator waited: `wait`, `yield`, a JS await or an unready `@` future [C-NO-WAIT-IN-SORT] | Load and await first, then sort plain values, or use `sortInPlace(expr)` (`concurrency.md`, "Where a coroutine cannot wait") [C-SORT-SYNC-COMPARATOR] [C-SORT-IN-PLACE-EXPR-CAN-WAIT] |
| A sort fails on the first request only | A getter in the comparator loads on first use [C-LAZY-GETTER-IN-SORT] | Warm the values before sorting |
| `JS error in call` from an Io block passed to JS | JS ran the block during the Io-to-JS call (array callback, `emit()` listener) and it waited [B-NO-WAIT-IN-JS-SYNC-CALLBACK] | Await in Io before or after the JS call; a block that JS runs later from a timer can wait [B-JS-ASYNC-CALLBACK-CAN-WAIT] |
| `JS error in call` from an `EventEmitter` listener that does not wait | `EventEmitter` calls listeners with `.apply`, which an Io block proxy does not support (seen in [B-NO-WAIT-IN-JS-SYNC-CALLBACK]) | Wrap it: `const f = arguments[0]; e.on("x", () => f())` |
| `Scheduler: nothing left to resume so we are exiting` after a caught error | The eval caught a `can't wait` error and awaited later [C-CAUGHT-CANT-WAIT-BREAKS-EVAL] | Do not catch it and continue; fix the waiting callback |
| N I/O calls take N × latency | Awaits are sequential [C-AWAITS-SEQUENTIAL] | Create all Promises first, then await [C-START-THEN-AWAIT], or `JS get("Promise") all(list(...)) await` [C-PROMISE-ALL] |
| `JS Promise all(...)` fails strangely | 0-arg message auto-calls `Promise()` [B-JS-ZERO-ARG-AUTOCALL] | `JS get("Promise") all(...)` |
| `call` waits on a Promise that never settles or runs an infinite loop | The job has no deadline | Set `timeoutMs` and a positive `timeSlice` in `IoPool.load` [B-FOREGROUND-TIMEOUT] [B-TIME-SLICE]. With `concurrency` above 1 the call keeps running after its deadline; see `node-bridge.md` for when the worker is replaced [B-CONCURRENT-TIMEOUT-KEEPS-WORKER] |
| `Io worker replaced: …` rejects a call that did not time out | Another call on the same worker timed out and blocked the worker or queued jobs [B-CONCURRENT-TIMEOUT-UNBLOCKS-QUEUE] [B-CONCURRENT-TIMEOUT-REPLACES-BLOCKED-WORKER] | Give host Promises their own timeouts; keep comparators free of loops |
| `ERR_IO_WORKER_STOPPING` | A replaced worker is still inside a synchronous host call, so its keys wait [B-REPLACED-WORKER-HOLDS-KEY] | Avoid long synchronous host calls in Io; use the async API |

| Independent requests queue on one worker | Default `concurrency` is 1 [B-CALLS-SERIAL-PER-WORKER] | Increase `concurrency` for overlapping waits, or add `workers` for parallel VMs [B-CONCURRENT-CALLS-PER-WORKER] |

## Workers and state

| Symptom | Cause | Fix |
|---|---|---|
| `Object does not respond to 'f'` on some calls only | `f` was defined with `eval`, so only one worker has it [B-EVAL-DEFINES-ONE-WORKER] | Define everything through `ioFiles` |
| Counters or caches disagree between requests | Each worker has its own Lobby [B-WORKERS-ISOLATED] | Keep shared state in JS or a database |
| Two concurrent requests both succeed against the same stock or balance | The adapter read state, awaited `call`, then wrote; another request ran in between (`examples/orders`) | Make read, decide and write atomic per key: transaction, conditional update, or a per-key lock (`principles.md` §3) |
| Data from a previous request shows up in the next | Lobby state persists per worker [B-STATE-PERSISTS] | Keep request data in `args` and locals only |
| `JS get("myPool")` is `undefined` in Io | Main-thread globals are invisible in the worker [B-MAIN-GLOBALS-INVISIBLE] | Keep I/O in the JS adapter, or `import()` inside the worker [B-WORKER-IMPORT] |
| A `call` rejects with `Io worker pool is closed.` | The pool was disposed, or `dispose` ran too early | Load the pool before `listen()` and dispose it in the shutdown handler |
| Process exits right after `listen()` / VM gone | `dispose` chained to `main().finally()` | Close in the shutdown handler, after `server.close` (`node-bridge.md`) |
| Io output shows up on stdout instead of your logger | No `onOutput` listener on that pool [B-ON-OUTPUT] | `io.onOutput(text => logger.info(text))` |
| A failed call's error no longer contains what the method printed | On an `IoPool` that output goes to `onOutput` [B-FAILED-CALL-OUTPUT] | Read it from the listener; only the deprecated `ioCall` keeps it in the error |
| A call rejected with `ERR_IO_RESULT_TOO_LARGE` printed nothing to `onOutput` | With `concurrency: 1`, io-nodejs 1.2.0 drops the output of a call whose result does not fit the bridge [B-RESULT-TOO-LARGE-OUTPUT] | Keep results small (pass large data by reference); log through `JS console log(...)` if that output matters |
| Log lines from different requests arrive out of order | Output from different workers is not ordered | Put a request id or timestamp in the line and sort downstream |
| `call` rejects an unknown method | The supplied name is invalid or points to an inherited method [B-CALL-LOBBY-METHOD] | Define a Lobby method and map routes to fixed method names in JS |

## Things older notes say that are wrong on this runtime

- `result await` on an `@` future: use the value. [C-NO-AWAIT-ON-FUTURE]
- `println` goes to the output stream while `call` returns the method value. [B-CALL-PRINTLN-INDEPENDENT]

- `io.lobby.method()` from JS: not exported by io-nodejs (since 0.2.0). [B-PUBLIC-API]
- `args get("key")` (package README): use `at`. [B-CALL-ARGS-GET]
- `respondsTo`: does not exist in this build. [L-NO-RESPONDSTO]
- `e coroutine backtraceString`: does not exist in this build.
- "Store catch results in a Lobby slot": a local works. [L-CATCH-ASSIGN-LOCAL]
- "`removeProto` may not exist": it does. [L-PROTOS-EDIT]
- `loadIo` default of 1 worker (README): it is 2. [B-DEFAULT-WORKERS]
- `loadIo`, `ioCall`, `ioEval`, `closeIo` (io-nodejs 1.1 and older notes):
  deprecated in 1.2 in favor of `IoPool.load()` instances. [B-DEPRECATED-WRAPPERS]

`sources.md` lists every correction with its origin.
