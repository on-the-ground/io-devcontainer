# Io language pack: agent guide

Use this guide when you write, review or debug **Io** source (`*.io`) or **Node.js
code that embeds Io** through `@on-the-ground/io-nodejs`. It applies to any
coding agent. Nothing here is tied to one tool.

The rules below were checked on a real runtime. Each runtime-dependent rule
carries a check id such as `[C-NO-AWAIT-ON-FUTURE]`. `io-pack-check <ID>` runs that
check again on the runtime installed here.

- Verified on: Io `18646aa` (2026-11-16) + `@on-the-ground/io-nodejs` 0.3.0, Node 24.
- Installed here: `cat /opt/io-language-pack/VERSIONS`. If the versions differ,
  run `io-pack-check` (about 1 minute) before you rely on a tagged rule.
  **When a check fails, trust what you observe, not this text,** and tell the
  user that the pack is stale for that rule.

## Hard rules

These are the mistakes that give **silently wrong results**. Follow them unless
you have just shown, by running code, that this runtime behaves differently.

### Source and text

1. **Io source that runs through io-nodejs (`ioEval`, `ioFiles`) must be pure ASCII.**
   This includes comments and string literals. A non-ASCII comment breaks
   parsing, and a non-ASCII string literal fails with a memory error.
   Pass non-ASCII text in as data instead: `ioCall` args round-trip UTF-8 fine,
   but `size` counts bytes.
   [L-SOURCE-ASCII-COMMENT] [L-SOURCE-ASCII-STRING] [L-TEXT-AS-DATA]
2. Keep each Io file, and each `ioEval` string, under 64 KB. Split larger files
   and list them all in `ioFiles`. [B-EVAL-INPUT-LIMIT]

### Results crossing back to JS

3. **An Io method that JS calls returns exactly one string, its last expression.**
   Return structured data with `asJson` and parse it in JS. Never `println` in code
   whose result JS reads: the printed text replaces the return value, and text
   printed before an `await` disappears.
   [B-CALL-RETURNS-STRING] [B-CALL-RETURN-JSON] [B-CALL-PRINTLN-REPLACES] [C-PRINTLN-BEFORE-AWAIT]
4. Log with `JS console log("...")`. It goes to the Node process and does not touch
   the result. [B-LOG-VIA-CONSOLE]
5. **An entry method that awaits a JS Promise must catch every exception itself
   and return an error value.** After an `await`, an escaping exception is *not*
   reported as a failure: `ioCall` resolves with empty or garbage text. Wrap the
   body in a helper that takes a **block** (`guarded(block(...))`, see
   `examples/orders/domain/result.io`). A `try` around a lazy argument
   (`call evalArgAt`) does not catch rejected Promises. In JS, treat a result that
   is not valid JSON as a failure.
   [C-ERROR-AFTER-AWAIT-LOST] [C-TRY-CATCHES-REJECT] [C-TRY-LAZY-ARG-MISSES-REJECT]

### The JS/Io contract

6. **JS calls Io only through `ioCall("methodName", { ...plain object })`.** The Io
   side is `Lobby methodName := method(args, ...)` and reads fields with
   `args at("key")`, not `get`, whatever some package docs show. The method name
   is pasted into Io source, so it must be a constant, never request data.
   [B-CALL-ARGS-AT] [B-CALL-ARGS-GET] [B-METHOD-NAME-IS-CODE]
7. Nested plain objects in args arrive as `JSObject` references (read them with
   `get("key")`). Nested arrays arrive as Io `List`s. Prefer flat args or arrays of
   primitives. [B-CALL-NESTED-OBJECT] [B-CALL-NESTED-ARRAY] [B-CALL-ARG-TYPES]
8. **Load definitions with `loadIo(wasm, { ioFiles: [absolute paths] })`.** Do not
   define them with `ioEval`, which runs on one worker only. Relative paths resolve
   against `process.cwd()`. [B-EVAL-DEFINES-ONE-WORKER] [B-IOFILES-CWD]
9. **Every worker is a separate Io VM, and Lobby state lives as long as the worker.**
   `loadIo` starts 2 workers by default. There is no request scope, so keep request
   data in `args` and in method locals. Keep shared, durable state outside Io.
   [B-WORKERS-ISOLATED] [B-STATE-PERSISTS] [B-DEFAULT-WORKERS]
10. **Io runs inside a worker thread, so it cannot see objects created on the main
   thread** (your DB pool, your config object). Keep effects in the JS adapter
   (preferred), or import modules inside the worker with a dynamic `import()`.
   [B-MAIN-GLOBALS-INVISIBLE] [B-WORKER-IMPORT]

### Concurrency

11. **Use an `@` future as the value itself.** Never send it `await`, unless the
    actor's result is a JS Promise. `f + 1` and `f .. ""` wait for it;
    `f await` raises "Number does not respond to 'await'".
    [C-FUTURE-TRANSPARENT] [C-NO-AWAIT-ON-FUTURE]
12. **Methods that run through `@` must not `await` a JS Promise.** Return the
    Promise and let the caller `await` it. An actor that awaits by itself loses
    results without any error. [C-ACTOR-AWAITS-JS] [C-ACTOR-RETURNS-PROMISE]
13. **Exceptions do not cross `@`.** Catch inside the actor and return a value, such
    as an error map. [C-ACTOR-EXCEPTION] [C-ACTOR-CATCH-INSIDE]
14. Each JS `await` suspends the whole VM, so awaits run one after another. For
    parallel I/O, create every Promise first and then await them (or await
    `JS get("Promise") all(list(...))`). [C-AWAITS-SEQUENTIAL] [C-START-THEN-AWAIT] [C-PROMISE-ALL]
15. An explicit `yield` gives queued `@@` work a chance to run. Awaiting a JS
    Promise suspends the VM. When you wait on another actor's `@` future, the
    order depends on which coroutines were already queued. If you wait on a later
    `@` to the same actor, its earlier `@@` runs first because its mailbox is
    processed in order. Use `@@` only for best-effort work. [C-ATAT-NEEDS-YIELD]
    [C-ATAT-YIELD] [C-ATAT-AWAIT-NO-TURN] [C-ATAT-AWAIT-THEN-YIELD]
    [C-ATAT-FUTURE-WAIT-NO-TURN] [C-ATAT-ALREADY-QUEUED-ACTOR]
    [C-ATAT-SAME-ACTOR-ORDER]

### Language traps

16. `:=` creates a slot and `=` updates one (it raises if the slot is missing).
    Assigning through a clone creates a shadow slot and leaves the proto alone.
    [L-ASSIGN-UPDATE] [L-ASSIGN-SHADOWS]
17. A mutable value (List, Map) assigned in a proto's `do(...)` is shared by every
    clone. Create per-instance state in `init`. [L-PROTO-SHARED-STATE]
18. `"#{x}"` is literal text until you send `interpolate`. [L-INTERPOLATE]
19. `try(...)` returns nil or the exception. `catch(Proto, body)` returns nil and
    drops the body's value, so assign inside the body. Custom errors are
    `Exception clone`s and match by proto chain.
    [L-TRY-VALUE] [L-CATCH-RETURNS-NIL] [L-CATCH-ASSIGN-LOCAL] [L-CATCH-BY-PROTO]
20. `obj do(...)` returns `obj`, not the value of its body. A `method` does not
    capture its surrounding scope; a `block` does.
    [L-DO-CONTEXT] [L-METHOD-NO-CLOSURE] [L-BLOCK-LATE-BINDING]
21. This build has no `respondsTo`; use `hasSlot`. Assign `hasSlot` results to a
    local before you put them in `list(...)`, which can hang.
    [L-NO-RESPONDSTO] [B-EVAL-CAN-HANG]

### Operations

22. `await loadIo(...)` before any call. Wrap `ioCall` in your own timeout: a stuck
    eval holds its worker forever. On shutdown, stop the HTTP server first and then
    `await closeIo()`. See `docs/node-bridge.md`. [B-EVAL-CAN-HANG] [B-CALLS-SERIAL-PER-WORKER]

## Where to look

| Task | Read |
|---|---|
| Decide what goes in Io and what goes in JS, and shape objects and messages | `docs/principles.md` |
| Write or review Io code | `docs/language.md`, then `docs/pitfalls.md` |
| Actors, futures, `await`, timers, background work | `docs/concurrency.md` |
| JS ↔ Io glue: Express/Nest adapters, workers, start and shutdown | `docs/node-bridge.md` |
| Something behaves strangely | `docs/pitfalls.md`, then `io-pack-check` |
| Why Io is designed this way (for design discussions) | `docs/rationale.md` |
| Where a rule came from, and what changed from the original notes | `docs/sources.md` |
| A full, working example to copy | `examples/orders/` |
| Full language reference | `/opt/io/llms-full.txt`, `/opt/io/docs/Reference/` |
| The WASM bridge's own spec (upstream) | `/opt/io/agents/wasm/Bridge.md` |

## Verify before you claim

- Try plain Io (no `JS`, no `jsfunction`, no `await`) with `io -e '<code>'` or
  `io file.io`. The CLI accepts UTF-8, so it **does not** catch rule 1.
- For anything that touches the bridge, run it through io-nodejs. See
  `docs/node-bridge.md` § "Running a snippet" for a ten-line script.
- Re-check a tagged rule with `io-pack-check <ID-or-prefix>`. With `--json` you get
  machine-readable output. Exit status: 0 all pass, 1 a claim failed, 2 nothing ran
  (for example, no id matches what you typed).
- The image pins Io to a revision io-nodejs supports. Upstream Io after
  `cc45e13` (2026-11-16) replaced the VM entry points io-nodejs uses, and every
  JS `await` through io-nodejs fails on it. Do not "upgrade" Io in this
  environment unless io-nodejs has been updated. See `docs/sources.md`.
