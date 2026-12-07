# Embedding Io in Node.js with `@on-the-ground/io-nodejs`

Applies to io-nodejs 0.3.0, the npm `latest` when this was verified (its code is
the same as 0.2.0, so 0.2.0 behaves the same). In this image
a reference copy lives in `/opt/io-nodejs`, and the VM is
`$IO_WASM` (`/opt/io/browser/io_browser.wasm`). Your project still installs the
package itself: `npm install @on-the-ground/io-nodejs`.

## API

The package exports exactly `loadIo`, `ioCall`, `ioEval`, `closeIo`. [B-PUBLIC-API]
There is no `io.lobby` proxy since 0.2.0. Older notes and the 0.1 README describe one.

| Call | Does | Notes |
|---|---|---|
| `await loadIo(wasmPath, { workers, maxQueue, ioFiles })` | Starts `workers` threads, each with its own VM, and evaluates every file in `ioFiles` on each | Default `workers` is **2** (README says 1) [B-DEFAULT-WORKERS]. Rejects if a file fails to load [B-IOFILES-CWD] |
| `await ioCall(name, args)` | Runs `name(args)` on a free worker | Resolves to a **string** [B-CALL-RETURNS-STRING]. Rejects on an Io exception [B-CALL-THROWS] or when the queue is full |
| `await ioEval(code)` | Evaluates source on a free worker | `{ status, output }`. status 0 ok, 1 exception, -1 input too long [B-EVAL-STATUS] [B-EVAL-INPUT-LIMIT] |
| `await closeIo()` | Terminates all workers | Queued and in-flight calls are lost |

Calls are queued: each worker runs one call at a time, and `maxQueue` (default
1000) bounds the backlog. [B-CALLS-SERIAL-PER-WORKER]

## The `ioCall` contract

```js
// JS adapter
const raw = await ioCall("placeOrder", { sku: "A-1", qty: 2, userId: 7 });
const result = JSON.parse(raw);
```

```io
// Io domain (loaded through ioFiles; ASCII only)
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
- **Do not print.** If the method prints, the printed text comes back and the
  return value is lost. [B-CALL-PRINTLN-REPLACES] Log with `JS console log(...)`,
  which goes to the Node process's stdout. [B-LOG-VIA-CONSOLE]
- **The method name is code.** io-nodejs builds the source `name(__io_call_args)`,
  so `ioCall(userInput, ...)` is code injection. Only pass constant names.
  [B-METHOD-NAME-IS-CODE]
- **Non-ASCII text** travels fine in args and results. It must never appear in Io
  source. [L-TEXT-AS-DATA]
- Async Io methods (with JS `await` inside) are fine. `ioCall` resolves when the
  whole chain finishes. [B-CALL-ASYNC] **But** an exception that escapes *after*
  an await does not reject `ioCall`: it resolves with empty or garbage text.
  [C-ERROR-AFTER-AWAIT-LOST] Catch everything in Io (`guarded(block(...))` in
  `examples/orders/domain/result.io`), and treat output that is not JSON as an
  error in JS (`callIo` in `examples/orders/server.mjs`).

## Loading code

```js
import { fileURLToPath } from "node:url";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));

await loadIo(process.env.IO_WASM ?? "/opt/io/browser/io_browser.wasm", {
    workers: 2,
    ioFiles: [here("./domain/result.io"), here("./domain/orders.io")],   // absolute paths, in dependency order
});
```

- Use `ioFiles` for every definition. An `ioEval("Lobby f := ...")` defines `f` on
  **one** worker only, and calls that land on the others fail.
  [B-EVAL-DEFINES-ONE-WORKER]
- Relative paths resolve against `process.cwd()`, not your module. Build absolute
  paths. [B-IOFILES-CWD]
- Each file is evaluated as one `ioEval`: keep it under 64 KB and pure ASCII.
  [B-EVAL-INPUT-LIMIT] [L-SOURCE-ASCII-COMMENT] [L-SOURCE-ASCII-STRING]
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

`ioCall` has no timeout, and a stuck eval holds its worker forever. This happens:
see [B-EVAL-CAN-HANG]. Guard every call, and restart the pool when a call times out:

```js
async function callIo(name, args, ms = 5000) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Io call ${name} timed out`)), ms);
    });
    try {
        return await Promise.race([ioCall(name, args), timeout]);
    } finally {
        clearTimeout(timer);
    }
}
// On a timeout: await closeIo(); await loadIo(...same options...)  (all workers restart)
```

## HTTP adapter skeleton

```js
import http from "node:http";
import { loadIo, ioCall, closeIo } from "@on-the-ground/io-nodejs";

await loadIo(WASM, { workers: 2, ioFiles: [DOMAIN] });     // before listening

const server = http.createServer(async (req, res) => {
    try {
        const input = await readJson(req);                 // validate here (trust boundary)
        const out = JSON.parse(await callIo("placeOrder", input));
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
