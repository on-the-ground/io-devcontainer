# Embedding Io in Node.js with `@on-the-ground/io-nodejs`

Applies to io-nodejs 1.1.0 with bundled `@iolanguage/io` 2026.12.7.
The image provides a reference copy in `/opt/io-nodejs`. Install the same exact
io-nodejs version in your own Node project. The loader defaults to the bundled
WASM and accepts a scheduler-compatible filesystem path as an override.

## API

The package exports exactly `loadIo`, `ioCall`, `ioEval`, `closeIo`. [B-PUBLIC-API]
There is no `io.lobby` proxy since 0.2.0. Older notes and the 0.1 README describe one.

| Call | Does | Notes |
|---|---|---|
| `await loadIo({ workers, maxQueue, ioFiles })` | Starts independent worker VMs and evaluates `ioFiles` on each | Default `workers` is 2. An initialization failure rejects and releases the pool for a retry. [B-DEFAULT-WORKERS] [B-LOAD-FAILURE-RETRY] |
| `await ioCall(name, args, { key })` | Runs a method defined on Lobby | Resolves to a string. An Io exception rejects. [B-CALL-RETURNS-STRING] [B-CALL-THROWS] [B-CALL-LOBBY-METHOD] |
| `await ioEval(code, { key })` | Evaluates source | Returns `{ status, output }`. Status 0 is success, 1 is an exception, and -1 means the VM could not evaluate the input. [B-EVAL-STATUS] [B-EVAL-INPUT-LIMIT] |
| `await closeIo()` | Terminates workers | Rejects queued and in-flight jobs. [B-CLOSE-REJECTS-JOBS] |

The default `concurrency` of 1 serializes public jobs within a worker. A higher
value allows independent calls to overlap. For calls that share VM-local state,
use the same `key` so they run in submission order on the same worker.
[B-CALLS-SERIAL-PER-WORKER] [B-CONCURRENT-CALLS-PER-WORKER] [B-KEYED-CALLS]

## The `ioCall` contract

```js
// JS adapter
const raw = await ioCall("placeOrder", { sku: "A-1", qty: 2, userId: 7 });
const result = JSON.parse(raw);
```

```io
// Io domain (loaded through ioFiles)
Lobby placeOrder := method(args,
    sku := args at("sku")          // at, not get      [B-CALL-ARGS-AT] [B-CALL-ARGS-GET]
    qty := args at("qty")
    ...
    Map clone atPut("ok", true) atPut("orderId", id) asJson    // one string out
)
```

- **One argument:** a plain JS object, which becomes an Io `Map`. Top-level values
  arrive as Io values (Number, Sequence, true/false, nil for `null` and for missing
  keys). [B-CALL-ARG-TYPES] Nested arrays become `List`s. [B-CALL-NESTED-ARRAY]
  Nested objects become **`JSObject` references**: read their fields with
  `get("key")`. [B-CALL-NESTED-OBJECT]
- **One result:** the method's last expression, printed the way the REPL prints it.
  Strings come back bare, numbers as text, `nil` as `""`. A Map or object comes back
  as a debug dump, so **return `asJson`** and `JSON.parse` it in JS. [B-CALL-RETURN-JSON]
- `println` and `JS console log(...)` are independent of the `ioCall` result.
  [B-CALL-PRINTLN-INDEPENDENT] [B-LOG-VIA-CONSOLE]
- Use fixed entry point names and map external input to those names in JS. The
  bridge dispatches to methods defined on Lobby. [B-CALL-LOBBY-METHOD]
- Non-ASCII text travels in args and results. Keep string literals ASCII.
  [L-TEXT-AS-DATA] [L-SOURCE-ASCII-STRING]
- `ioCall` waits for the method to finish. An uncaught exception rejects even
  after an await. [B-CALL-ASYNC] [B-CALL-THROWS]

## Loading code

```js
import { fileURLToPath } from "node:url";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

await loadIo(process.env.IO_WASM, {
    workers: 2,
    ioFiles: [here("./domain/result.io"), here("./domain/orders.io")],   // absolute paths, in dependency order
});
```

- Use `ioFiles` for every definition. An `ioEval("Lobby f := ...")` defines `f` on
  **one** worker only, and calls that land on the others fail.
  [B-EVAL-DEFINES-ONE-WORKER]
- Relative paths resolve against `process.cwd()`, not your module. Build absolute
  paths. [B-IOFILES-CWD]
- Each file is evaluated as one `ioEval`: keep it under 64 KB and keep string literals ASCII.
  [B-EVAL-INPUT-LIMIT] [L-SOURCE-UTF8-COMMENT] [L-SOURCE-ASCII-STRING]
- Files are evaluated with Lobby as the context. Define entry points as
  `Lobby name := method(args, ...)`, and domain objects as Lobby slots
  (`Orders := Object clone do(...)`).

## State and workers

- Every worker is an independent VM. Nothing in Lobby is shared between workers.
  [B-WORKERS-ISOLATED]
- Lobby state persists across calls on the same worker. [B-STATE-PERSISTS]
  Treat entry methods as functions of `args`, and keep durable or shared state in JS
  or a database.
- More workers give more parallel calls, and more memory: one WASM instance each.

## Reaching JS from Io

Io runs **inside a worker thread**. `JS` is that worker's `globalThis`. Objects you
create on the main thread (DB pools, config, `globalThis.x = ...`) are **not
visible**. [B-MAIN-GLOBALS-INVISIBLE]

```io
JS Math sqrt(16)                          // 4       [B-JS-GLOBALS]
JS get("Promise")                         // the constructor (get never calls)
JS get("Date") now                        // Date.now(). `JS Date now` would CALL Date() first [B-JS-ZERO-ARG-AUTOCALL]
obj get("name")  obj set("name", v)  arr at(0)  fn call(a, b)  obj typeof   [B-JSOBJECT-API]
f := jsfunction("return arguments[0] + arguments[1]")   // body of new Function(...)
f call(3, 4)                              // 7
jsfunction("return arguments[0](21)") call(block(x, x * 2))   // Io blocks are callable from JS -> 42 [B-IO-BLOCK-CALLBACK]
mod := jsfunction("return import('node:crypto')") call await  // load modules inside the worker [B-WORKER-IMPORT]
```

Value mapping, as observed:

| From JS into Io | Arrives as |
|---|---|
| number, string, boolean, null | Number, Sequence, true/false, nil |
| Array | List (copied) |
| plain object, class instance, function | JSObject (a live reference) |
| Promise | Future (send `await`) |

| From Io into JS | Arrives as |
|---|---|
| Number, Sequence, true/false/nil | number, string, boolean, null [B-IO-LIST-TO-JS] |
| List | Array (copied) [B-IO-LIST-TO-JS] |
| block or other object | a callable proxy |
| Map | **not a usable object** (`JSON.stringify` gives `{}`). Send `asJson` text instead [B-IO-MAP-TO-JS] |

## Timeouts and failure recovery

Set `timeoutMs` in `loadIo` for a deadline after dispatch. For a foreground
eval, the bridge interrupts the evaluation. Detached work can still run if the
worker is reused. With `concurrency` above 1, an `ioCall` deadline rejects the
caller and the background job retains its slot until it finishes, or until
its worker is replaced (below). Await
`closeIo()` before creating a fresh pool. [B-FOREGROUND-TIMEOUT]
[B-CONCURRENT-CALLS-PER-WORKER] [B-CLOSE-REJECTS-JOBS]

For a foreground job (`concurrency: 1`, or `ioEval`) with a positive
`timeSlice`, a deadline interrupts an endless loop and the worker keeps its
state. A loop inside a `sortBy` comparator cannot be interrupted, so the
deadline replaces that worker and its Lobby state is lost.
[B-TIMEOUT-INTERRUPTS-SLICED-LOOP] [B-TIMEOUT-REPLACES-WORKER-IN-SORT]

With `concurrency` above 1, a call runs in a background coroutine that the VM
cannot interrupt. The deadline rejects the caller with `ERR_IO_TIMEOUT`, and the
call keeps running, with its slot and its `key`, until Io finishes it. A worker
that still answers and keeps no job waiting keeps its state.
[B-CONCURRENT-TIMEOUT-KEEPS-WORKER] The pool replaces the worker, rejecting its
other calls in flight, when:

- the timed-out call keeps a same-key call or an `ioEval` waiting for another
  `timeoutMs`. The queued jobs then run on the fresh VM.
  [B-CONCURRENT-TIMEOUT-UNBLOCKS-QUEUE]
- the worker does not answer a liveness check within
  `max(250 ms, 2 × timeSlice)`, as when it is blocked in a `sortBy` comparator.
  [B-CONCURRENT-TIMEOUT-REPLACES-BLOCKED-WORKER]
- every slot is held by a timed-out call.

A replacement has no Lobby state beyond `ioFiles`. Terminating the old worker
cannot cut short a synchronous host call such as `spawnSync`, so calls with that
worker's keys wait until it has exited. [B-REPLACED-WORKER-HOLDS-KEY] If that
takes longer than `max(timeoutMs, 250 ms, 2 × timeSlice)`, they reject with
`ERR_IO_WORKER_STOPPING` until it exits.

Replacement is a safety net. Give host Promises their own timeouts (for example
`AbortSignal.timeout`) so a timed-out call ends by itself, and keep comparators
free of loops.

## Size limits

`ioCall` args and results cross a 65536-byte JS bridge buffer. Larger values
reject with a `RangeError` whose code is `ERR_IO_ARGS_TOO_LARGE` (the method
does not run) or `ERR_IO_RESULT_TOO_LARGE`. [B-BRIDGE-VALUE-LIMIT] An `ioEval`
source over 65535 bytes returns status -1. [B-EVAL-INPUT-LIMIT] Pass large
data by reference (a key the Io code fetches through JS), or in parts.

## HTTP adapter skeleton

```js
import http from "node:http";
import { loadIo, ioCall, closeIo } from "@on-the-ground/io-nodejs";

await loadIo({ workers: 2, ioFiles: [DOMAIN] });           // before listening

const server = http.createServer(async (req, res) => {
    try {
        const input = await readJson(req);                 // validate here (trust boundary)
        const out = JSON.parse(await ioCall("placeOrder", input));
        res.writeHead(out.ok ? 200 : 422, { "content-type": "application/json" });
        res.end(JSON.stringify(out));
    } catch (e) {
        res.writeHead(500).end();                          // unexpected Io exception or timeout
    }
});
server.listen(3000);

function shutdown() {
    server.closeAllConnections();         // otherwise keep-alive sockets delay close()
    server.close(async () => {            // stop accepting, drain...
        await closeIo();                  // ...then stop the VMs
        process.exit(0);
    });
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
```

Do not hang `closeIo` on `main().finally(...)`: it runs right after `listen()`,
before any request arrives. Do not pass an async function straight to
`process.on(...)` and assume Node waits for it.

A complete runnable version is in `../examples/orders/`.

## Running a snippet

```js
// try.mjs: node try.mjs   (inside this image)
import { pathToFileURL } from "node:url";
const { loadIo, ioEval, closeIo } = await import(pathToFileURL(
    "/opt/io-nodejs/node_modules/@on-the-ground/io-nodejs/bridge.mjs").href);
await loadIo(process.env.IO_WASM, { workers: 1 });
console.log(await ioEval(`list(1, 2) map(x, x * 10) asJson`));
await closeIo();
```

The `io` CLI (`io -e '...'`) is a separate WASI build. It has no `JS` or `jsfunction`,
and it accepts UTF-8 source. Use it for pure-language questions only.
