# Io language pack: agent guide

Use this guide when you write, review or debug **Io** source (`*.io`) or **Node.js
code that embeds Io** through `@on-the-ground/io-nodejs`. It applies to any
coding agent. Nothing here is tied to one tool.

The rules below were checked on a real runtime. Each runtime-dependent rule
carries a check id such as `[C-NO-AWAIT-ON-FUTURE]`. `io-pack-check <ID>` runs that
check again on the runtime installed here.

- Verified on: `@on-the-ground/io-nodejs` 1.2.0 with `@iolanguage/io` 2026.12.7, Node 24.
- Installed here: `cat /opt/io-language-pack/VERSIONS`. If the versions differ,
  run `io-pack-check` (about 1 minute) before you rely on a tagged rule.
  **When a check fails, trust what you observe, not this text,** and tell the
  user that the pack is stale for that rule.

## Hard rules

These are the mistakes that give **silently wrong results**. Follow them unless
you have just shown, by running code, that this runtime behaves differently.

### Source and text

1. Keep the content of Io **string literals** ASCII. Non-ASCII literal text can
   be corrupted even when eval succeeds. UTF-8 comments are supported.
   Pass non-ASCII text as data. `call` args, results and errors carry UTF-8 intact
   while `size` counts bytes. [L-SOURCE-UTF8-COMMENT] [L-SOURCE-ASCII-STRING]
   [L-TEXT-AS-DATA] [B-UTF8-TEXT]
2. Keep each Io file, and each `eval` string, under 64 KB. Split larger files
   and list them all in `ioFiles`. [B-EVAL-INPUT-LIMIT]

### Results crossing back to JS

3. **`call` returns the method's last value as text.** Return structured
   data with `asJson` and parse it in JS. `println` is independent of the return
   value. [B-CALL-RETURNS-STRING] [B-CALL-RETURN-JSON] [B-CALL-PRINTLN-INDEPENDENT]
4. Log with `JS console log("...")` or `println`. Eval retains printed output
   from before an `await`. What Io prints outside `eval`, including the output of
   a call that raised an Io exception, goes to the pool's `onOutput` listeners
   (or `process.stdout` when there are none); the rejection holds only the
   exception. Exception on 1.2.0: a `concurrency: 1` call rejected with
   `ERR_IO_RESULT_TOO_LARGE` drops its output. Output from different workers is
   not ordered. [B-LOG-VIA-CONSOLE] [C-PRINTLN-BEFORE-AWAIT] [B-ON-OUTPUT]
   [B-FAILED-CALL-OUTPUT] [B-RESULT-TOO-LARGE-OUTPUT]
5. An uncaught exception rejects `call`, including after an `await`.
   Use `guarded(block(...))` in the orders example when the adapter expects
   a structured Result JSON. `try` can also catch a rejected await inside a
   lazy argument. [B-CALL-THROWS] [C-ERROR-AFTER-AWAIT]
   [C-TRY-CATCHES-REJECT] [C-TRY-LAZY-ARG-CATCHES-REJECT]

### The JS/Io contract

6. Expose JS entry points as `Lobby methodName := method(args, ...)` and use
   `args at("key")`. The bridge accepts methods defined on Lobby. Map external
   requests to fixed method names in the adapter.
   [B-CALL-ARGS-AT] [B-CALL-ARGS-GET] [B-CALL-LOBBY-METHOD]
7. Nested plain objects in args arrive as `JSObject` references (read them with
   `get("key")`). Nested arrays arrive as Io `List`s. Prefer flat args or arrays of
   primitives. [B-CALL-NESTED-OBJECT] [B-CALL-NESTED-ARRAY] [B-CALL-ARG-TYPES]
8. **Load definitions with `IoPool.load({ ioFiles: [absolute paths] })`.** Do not
   define them with `eval`, which runs on one worker only. Relative paths resolve
   against `process.cwd()`. [B-EVAL-DEFINES-ONE-WORKER] [B-IOFILES-CWD]
9. **Every worker is a separate Io VM, and Lobby state lives as long as the worker.**
   `IoPool.load` starts 2 workers by default. There is no request scope, so keep request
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
12. Actors can await JS Promises directly. Use the returned actor Future as a
    value. [C-ACTOR-AWAITS-JS] [C-FUTURE-TRANSPARENT]
13. **Exceptions do not cross `@`.** Catch inside the actor and return a value,
    such as an error map. [C-ACTOR-EXCEPTION] [C-ACTOR-CATCH-INSIDE]
14. JS `await` parks the awaiting coroutine. Independent I/O can overlap
    across actors or when one coroutine starts several Promises before waiting.
    [C-AWAITS-SEQUENTIAL] [C-ACTOR-AWAITS-JS] [C-START-THEN-AWAIT] [C-PROMISE-ALL]
15. Waiting on a pending JS Promise can give `@@` work a turn. Use `@` and
    consume the result when completion matters. [C-ATAT-RUNS-DURING-AWAIT]
    [C-ATAT-YIELD] [C-ATAT-SAME-ACTOR-ORDER]

16. **A block that C or JS runs during a call never waits.** In a `sortBy`
    comparator, or a block JS runs while an Io-to-JS call is on the stack (an
    array callback, a listener `emit()` runs), a wait that has to suspend
    raises: `wait`, `yield`, awaiting an unsettled JS Promise, an unready `@`
    future. Load and await first, then pass plain values. Loop bodies
    (`foreach`, `while`, `map`, ...) and `sortInPlace(expr)` keys can wait.
    [C-NO-WAIT-IN-SORT] [C-LAZY-GETTER-IN-SORT] [B-NO-WAIT-IN-JS-SYNC-CALLBACK]
    [C-WAIT-IN-CONTROL-FLOW] [C-SORT-IN-PLACE-EXPR-CAN-WAIT]

### Language traps

17. `:=` creates a slot and `=` updates one (it raises if the slot is missing).
    Assigning through a clone creates a shadow slot and leaves the proto alone.
    [L-ASSIGN-UPDATE] [L-ASSIGN-SHADOWS]
18. A mutable value (List, Map) assigned in a proto's `do(...)` is shared by every
    clone. Create per-instance state in `init`. [L-PROTO-SHARED-STATE]
19. `"#{x}"` is literal text until you send `interpolate`. [L-INTERPOLATE]
20. `try(...)` returns nil or the exception. `catch(Proto, body)` returns nil and
    drops the body's value, so assign inside the body. Custom errors are
    `Exception clone`s and match by proto chain.
    [L-TRY-VALUE] [L-CATCH-RETURNS-NIL] [L-CATCH-ASSIGN-LOCAL] [L-CATCH-BY-PROTO]
21. `obj do(...)` returns `obj`, not the value of its body. A `method` does not
    capture its surrounding scope; a `block` does.
    [L-DO-CONTEXT] [L-METHOD-NO-CLOSURE] [L-BLOCK-LATE-BINDING]
22. This build has no `respondsTo`. Use `hasSlot`, which can also be used as
    an argument inside `list(...)`. [L-NO-RESPONDSTO] [B-EVAL-HASSLOT-LIST]

### Operations

23. Create pools with `const io = await IoPool.load(...)` before submitting jobs,
    and pass `io` to the code that uses it. Pools are independent. `loadIo`,
    `ioCall`, `ioEval` and `closeIo` are deprecated: do not use them in new code.
    `timeoutMs` can interrupt a foreground eval while detached work can continue
    on that VM. `io.dispose()` rejects pending work. [B-POOLS-ISOLATED]
    [B-DEPRECATED-WRAPPERS] [B-FOREGROUND-TIMEOUT] [B-CLOSE-REJECTS-JOBS]
24. With `concurrency` above 1, a deadline does not stop the call: give host
    Promises their own timeouts. A stuck call can get its worker replaced, which
    rejects the other calls on it and drops Lobby state. Keep `call` values
    under 64 KB. [B-CONCURRENT-TIMEOUT-KEEPS-WORKER]
    [B-CONCURRENT-TIMEOUT-UNBLOCKS-QUEUE] [B-BRIDGE-VALUE-LIMIT]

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
- The bridge defaults to the scheduler-compatible WASM bundled with
  `@iolanguage/io`. With a custom WASM, verify the ABI and re-run the checks. See
  `docs/sources.md`.
