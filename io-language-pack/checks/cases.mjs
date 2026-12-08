// Executable claims. Every rule in docs/ that depends on runtime behaviour
// carries one of these ids, e.g. [C-NO-AWAIT-ON-FUTURE]. Each case runs on a
// fresh worker pool, so cases cannot leak state into each other.
//
// case shape:
//   id, claim        - id used in the docs, one-line statement of the claim
//   loadOptions      - options for IoPool.load (default { workers: 1 }); the
//                      runner adds `wasm`
//   run(pool, env)   - returns the observed value. `pool` is the case's IoPool;
//                      env is { bridge, wasm, load(options) }: the package module,
//                      the WASM override, and IoPool.load with that WASM. Pools
//                      that a case loads itself are disposed after it.
//   expect(observed) - true if the claim holds, otherwise a short reason
//   expectError(err) - optional: the claim is that IoPool.load/run throws

const ev = async (b, code) => {
	const r = await b.eval(code);
	return { status: r.status, output: r.output };
};
const is = (want) => (o) => (o.status === 0 && o.output === want) || `want status 0 and ${JSON.stringify(want)}`;
const notOk = (o) => o.status !== 0 || "want a non-zero status";
const define = (b, code) => b.eval(code).then((r) => {
	if (r.status !== 0) throw new Error(`setup failed: ${r.output}`);
});
const elapsed = async (fn) => {
	const t = Date.now();
	const value = await fn();
	return { value, ms: Date.now() - t };
};
// A JS Promise that resolves to its argument after `ms` milliseconds.
const delayed = (ms) => `jsfunction("return new Promise(r => setTimeout(() => r(arguments[0]), ${ms}))")`;

export const cases = [
	// ---------------------------------------------------------------- language
	{
		id: "L-ASSIGN-UPDATE",
		claim: "`=` on a slot that does not exist raises; `:=` creates it",
		run: (b) => ev(b, `e := try(Object clone do(missing = 1)); list(e isNil, Object clone do(fresh := 1) fresh)`),
		expect: is("list(false, 1)"),
	},
	{
		id: "L-SOURCE-UTF8-COMMENT",
		claim: "Non-ASCII text in a comment leaves the surrounding code intact",
		run: (b) => ev(b, `x := 1 // 한글 comment\nx + 1`),
		expect: is("2"),
	},
	{
		id: "L-SOURCE-ASCII-STRING",
		claim: "A non-ASCII string literal can produce corrupted text even with status 0",
		run: (b) => ev(b, `"한글" .. "!"`),
		expect: (o) => (o.status === 0 && o.output !== "한글!") || "want the observed successful eval with corrupted output",
	},
	{
		id: "L-TEXT-AS-DATA",
		claim: "Non-ASCII text passed in as data round-trips; `size` counts UTF-8 bytes",
		run: async (b) => {
			await define(b, `Lobby f := method(a, list(a at("s") .. "!", a at("s") size) asJson)`);
			return b.call("f", { s: "한글" });
		},
		expect: (o) => o === '["한글!",6]' || 'want ["한글!",6]',
	},
	{
		id: "L-INTERPOLATE",
		claim: "#{...} is only expanded by an explicit `interpolate`",
		run: (b) => ev(b, `n := 3; ("#{n} bottles" .. "|" .. "#{n} bottles" interpolate)`),
		expect: is("#{n} bottles|3 bottles"),
	},
	{
		id: "L-CONCAT",
		claim: "`..` concatenates and converts the argument with asString",
		run: (b) => ev(b, `"n=" .. 42`),
		expect: is("n=42"),
	},
	{
		id: "L-STRING-IMMUTABLE",
		claim: "String literals are immutable; `..` makes a new string, `asMutable` gives an editable copy",
		run: (b) => ev(b, `s := "ab"; t := s; s = s .. "c"; m := "ab" asMutable; n := m; m appendSeq("c"); list(t, n)`),
		expect: is('list("ab", "abc")'),
	},
	{
		id: "L-LAZY-ARGS",
		claim: "Arguments are unevaluated messages unless the method names a parameter",
		run: (b) => ev(b, `c := 0; lazy := method(call message argAt(0)); eager := method(a, nil); lazy(c = c + 1); r1 := c; eager(c = c + 1); list(r1, c)`),
		expect: is("list(0, 1)"),
	},
	{
		id: "L-DO-CONTEXT",
		claim: "`obj do(...)` evaluates its argument with obj as self and returns obj, not the value",
		run: (b) => ev(b, `O := Object clone do(v := 42; seen := v + 1); list(O seen, (O do(nil)) == O)`),
		expect: is("list(43, true)"),
	},
	{
		id: "L-METHOD-NO-CLOSURE",
		claim: "A method does not capture the scope it was created in; a block does",
		run: (b) => ev(b, `mkM := method(y := 5; method(y)); mkB := method(y := 5; block(y)); m := mkM; e := try(m); list(e isNil, mkB call)`),
		expect: is("list(false, 5)"),
	},
	{
		id: "L-BLOCK-LATE-BINDING",
		claim: "A block captures its scope object, so it sees later reassignment",
		run: (b) => ev(b, `x := 1; blk := block(x); x = 2; blk call`),
		expect: is("2"),
	},
	{
		id: "L-PROTO-SHARED-STATE",
		claim: "A mutable value stored on a proto is shared by every clone; `init` gives each clone its own",
		run: (b) => ev(b, `P := Object clone do(items := list()); a := P clone; c := P clone; a items append(1); Q := Object clone do(init := method(self items := list())); d := Q clone; e := Q clone; d items append(1); list(c items size, e items size)`),
		expect: is("list(1, 0)"),
	},
	{
		id: "L-ASSIGN-SHADOWS",
		claim: "Assigning a proto's slot through a clone creates a local slot; the proto is untouched",
		run: (b) => ev(b, `P := Object clone do(x := 1); c := P clone; c x = 2; list(P x, c x, c hasLocalSlot("x"))`),
		expect: is("list(1, 2, true)"),
	},
	{
		id: "L-REF-MUTABLE",
		claim: "Arguments are references: a List mutated in a method changes for the caller",
		run: (b) => ev(b, `a := list(1); f := method(l, l append(2)); f(a); a size`),
		expect: is("2"),
	},
	{
		id: "L-NUMBER-IMMUTABLE",
		claim: "Number arithmetic returns new objects; reassigning a parameter does not touch the caller",
		run: (b) => ev(b, `n := 1; g := method(x, x = x + 1); g(n); n`),
		expect: is("1"),
	},
	{
		id: "L-FORWARD",
		claim: "`forward` receives messages no slot answers",
		run: (b) => ev(b, `P := Object clone do(forward := method(call message name)); P anythingAtAll`),
		expect: is("anythingAtAll"),
	},
	{
		id: "L-NO-RESPONDSTO",
		claim: "This build has no `respondsTo`; `hasSlot` (proto chain) and `hasLocalSlot` exist",
		run: (b) => ev(b, `O := Object clone; O f := method(1); e := try(O respondsTo("f")); r1 := O hasSlot("f"); r2 := O hasSlot("g"); list(e isNil, r1, r2)`),
		expect: is("list(false, true, false)"),
	},
	{
		id: "L-PROTOS-EDIT",
		claim: "`appendProto` and `removeProto` both work at runtime",
		run: (b) => ev(b, `a := Object clone; p := Object clone do(z := 1); a appendProto(p); had := a z; a removeProto(p); list(had, a protos size, try(a z) isNil)`),
		expect: is("list(1, 1, false)"),
	},
	{
		id: "L-TRY-VALUE",
		claim: "`try` returns nil on success and the exception object on failure",
		run: (b) => ev(b, `list(try(1 + 1) isNil, try(Exception raise("boom")) error)`),
		expect: is('list(true, "boom")'),
	},
	{
		id: "L-CATCH-RETURNS-NIL",
		claim: "`catch` discards its body's value (returns nil when it matched)",
		run: (b) => ev(b, `r := try(Exception raise("boom")) catch(Exception, "handled"); r isNil`),
		expect: is("true"),
	},
	{
		id: "L-CATCH-ASSIGN-LOCAL",
		claim: "A catch body can assign a local of the enclosing method (no Lobby slot needed)",
		run: (b) => ev(b, `f := method(result := "ok"; e := try(Exception raise("boom")); e catch(Exception, result = "ERR: " .. e error); result); f`),
		expect: is("ERR: boom"),
	},
	{
		id: "L-CATCH-BY-PROTO",
		claim: "catch matches by proto chain, so custom errors are plain clones",
		run: (b) => ev(b, `NetErr := Exception clone; r := "none"; e := try(NetErr raise("x")); e catch(NetErr, r = "net") catch(Exception, r = "other"); r`),
		expect: is("net"),
	},
	{
		id: "L-EFFECT-RESUME",
		claim: "`withHandler` + `signal` resume the signalling code with the handler's value",
		run: (b) => ev(b, `Ask := Exception clone; withHandler(Ask, block(e, resume, resume invoke(42)), Ask signal("need a number") + 1)`),
		expect: is("43"),
	},
	{
		id: "L-ASJSON",
		claim: "`asJson` serialises Maps, Lists, strings, numbers, booleans and nil",
		run: (b) => ev(b, `Map clone atPut("items", list(Map clone atPut("q", 2), "a\\"b", nil, true)) asJson`),
		expect: is('{"items":[{"q":2},"a\\"b",null,true]}'),
	},

	// ------------------------------------------------------------- concurrency
	{
		id: "C-FUTURE-TRANSPARENT",
		claim: "An @ future is used as the value itself; the first message waits for it",
		run: (b) => ev(b, `A := Object clone do(double := method(x, x * 2)); f := A @double(21); list(f + 0, A @double(1) + 0)`),
		expect: is("list(42, 2)"),
	},
	{
		id: "C-NO-AWAIT-ON-FUTURE",
		claim: "Sending `await` to an @ future fails unless its value is a JS Promise",
		run: (b) => ev(b, `A := Object clone do(double := method(x, x * 2)); f := A @double(21); f await`),
		expect: notOk,
	},
	{
		id: "C-ATAT-NEEDS-YIELD",
		claim: "An @@ message has not run yet if the sender never yields",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1)); W @@run; W hits`),
		expect: is("0"),
	},
	{
		id: "C-ATAT-YIELD",
		claim: "An @@ message runs once the sender calls `yield`",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1)); W @@run; yield; W hits`),
		expect: is("1"),
	},
	{
		id: "C-ATAT-RUNS-DURING-AWAIT",
		claim: "A pending JS Promise gives queued @@ work a scheduler turn",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1)); W @@run; ${delayed(20)} call(1) await; W hits`),
		expect: is("1"),
	},
	{
		id: "C-BACKGROUND-RUNS-DURING-AWAIT",
		claim: "A background coroutine can run while the foreground waits on a JS Promise",
		run: (b) => ev(b, `Lobby hits := 0; coroDoLater(Lobby hits = 1); ${delayed(20)} call(1) await; Lobby hits`),
		expect: is("1"),
	},
	{
		id: "C-ATAT-FUTURE-WAIT-NO-TURN",
		claim: "A newly scheduled actor can return its @ result before another actor runs its queued @@",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1)); W @@run; V := Object clone do(v := method(7)); f := V @v; x := f + 0; x .. " " .. W hits`),
		expect: is("7 0"),
	},
	{
		id: "C-ATAT-ALREADY-QUEUED-ACTOR",
		claim: "Waiting on an already queued actor can let another actor run its queued @@",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1))
			V := Object clone do(v := method(7))
			V @@v
			W @@run
			f := V @v
			x := f + 0
			x .. " " .. W hits`),
		expect: is("7 1"),
	},
	{
		id: "C-ATAT-SAME-ACTOR-ORDER",
		claim: "Waiting on a later @ to the same actor runs its earlier @@ message first",
		run: (b) => ev(b, `W := Object clone do(hits := 0; run := method(hits = hits + 1); v := method(7)); W @@run; f := W @v; x := f + 0; x .. " " .. W hits`),
		expect: is("7 1"),
	},
	{
		id: "C-ACTOR-EXCEPTION",
		claim: "An exception inside an @ actor is not caught by the caller's try",
		run: (b) => ev(b, `B := Object clone do(boom := method(Exception raise("inside"))); f := B @boom; e := try(f + 0); if(e isNil, "not caught", "caught: " .. e error)`),
		expect: (o) => !(o.status === 0 && o.output === "caught: inside") || "the caller's try caught it",
	},
	{
		id: "C-ACTOR-CATCH-INSIDE",
		claim: "An actor that catches its own error and returns a value works",
		run: (b) => ev(b, `B := Object clone do(run := method(r := nil; e := try(Exception raise("bad")); e catch(Exception, r = "ERR: " .. e error); r)); f := B @run; f .. ""`),
		expect: is("ERR: bad"),
	},
	{
		id: "C-JS-AWAIT",
		claim: "`await` on a JS Promise returns its value",
		run: (b) => ev(b, `(jsfunction("return Promise.resolve(41)") call await) + 1`),
		expect: is("42"),
	},
	{
		id: "C-JS-TIMER",
		claim: "Awaiting a setTimeout Promise lets the JS event loop run and resumes",
		run: (b) => ev(b, `${delayed(20)} call(5) await`),
		expect: is("5"),
	},
	{
		id: "C-JS-REJECT",
		claim: "A rejected JS Promise surfaces as an Io exception at `await`",
		run: (b) => ev(b, `r := "none"; e := try(jsfunction("return Promise.reject(new Error('db down'))") call await); e catch(Exception, r = "ERR " .. e error); r`),
		expect: (o) => (o.status === 0 && o.output.includes("db down")) || "want status 0 and output containing 'db down'",
	},
	{
		id: "C-ACTOR-RETURNS-PROMISE",
		claim: "An actor that returns a JS Promise (the caller awaits it) works",
		run: (b) => ev(b, `S := Object clone do(work := method(n, ${delayed(20)} call(n))); f := S @work(7); f await`),
		expect: is("7"),
	},
	{
		id: "C-ACTOR-AWAITS-JS",
		claim: "An actor can await a JS Promise inside its method and return the value on successive messages",
		run: (b) => ev(b, `S := Object clone do(work := method(n, ${delayed(20)} call(n) await)); a := S @work(1); c := S @work(2); x := a + 0; y := c + 0; x + y`),
		expect: is("3"),
	},
	{
		id: "C-WAIT-TIMER",
		claim: "wait(seconds) resumes after the timer without polling",
		run: (b) => elapsed(() => ev(b, `wait(0.04); 7`)),
		expect: (o) => (o.value.status === 0 && o.value.output === "7" && o.ms >= 35) || "want 7 after the timer",
	},
	{
		id: "C-AWAITS-SEQUENTIAL",
		claim: "Dependent awaits in one coroutine run one after another",
		run: (b) => elapsed(() => ev(b, `p := method(n, ${delayed(150)} call(n) await); p(1) + p(2)`)),
		expect: (o) => (o.value.output === "3" && o.ms >= 280) || `want 3 after >= 280 ms (two 150 ms waits)`,
	},
	{
		id: "C-START-THEN-AWAIT",
		claim: "Creating every Promise before awaiting any of them overlaps the waits",
		run: (b) => elapsed(() => ev(b, `p1 := ${delayed(150)} call(1); p2 := ${delayed(150)} call(2); (p1 await) + (p2 await)`)),
		expect: (o) => (o.value.output === "3" && o.ms < 280) || `want 3 in < 280 ms`,
	},
	{
		id: "C-ERROR-AFTER-AWAIT",
		claim: "An uncaught exception after a JS await appears in the eval error",
		run: (b) => ev(b, `jsfunction("return Promise.resolve(1)") call await; Exception raise("after await")`),
		expect: (o) => (o.status === 1 && o.output.includes("after await")) || "want status 1 and the exception message",
	},
	{
		id: "C-TRY-CATCHES-REJECT",
		claim: "try catches a rejected await reached through a method, a block or doMessage",
		run: (b) => ev(b, `R := method(jsfunction("return Promise.reject(new Error('zz'))") call await); g := method(out := list(); bl := block(R); e := try(R); out append(e error); e := try(bl call); out append(e error); e := try(doMessage(message(R))); out append(e error); out size); g`),
		expect: is("3"),
	},
	{
		id: "C-TRY-LAZY-ARG-CATCHES-REJECT",
		claim: "try around call evalArgAt(n) catches a rejected await in that argument",
		run: (b) => ev(b, `h := method(out := "none"; e := try(call evalArgAt(0)); e catch(Exception, out = "caught"); out); h(jsfunction("return Promise.reject(new Error('zz'))") call await)`),
		expect: is("caught"),
	},
	{
		id: "C-PROMISE-ALL",
		claim: "`JS get(\"Promise\") all(list(...)) await` returns a List of results",
		run: (b) => ev(b, `r := JS get("Promise") all(list(${delayed(20)} call(1), ${delayed(20)} call(2))) await; list(r type, r at(0) + r at(1))`),
		expect: is('list("List", 3)'),
	},
	{
		id: "C-WAIT-IN-CONTROL-FLOW",
		claim: "A coroutine can wait inside foreach, while, for, repeat, map, select, a block call and forward",
		run: (b) => ev(b, `s := 0
			list(1, 2) foreach(x, wait(0.001); s = s + x)
			i := 0; while(i < 2, wait(0.001); i = i + 1)
			for(j, 1, 2, wait(0.001); s = s + j)
			2 repeat(wait(0.001))
			m := list(1, 2) map(x, wait(0.001); x * 10)
			sel := list(1, 2, 3) select(x, wait(0.001); x > 1)
			bl := block(x, wait(0.001); x + 1)
			o := Object clone; o forward := method(wait(0.001); call message name)
			list(s, i, m, sel, bl call(1), o foo)`),
		expect: is('list(6, 2, list(10, 20), list(2, 3), 2, "foo")'),
	},
	{
		id: "C-NO-WAIT-IN-SORT",
		claim: "A sortBy or sortInPlaceBy comparator cannot suspend: wait, yield, awaiting a JS Promise that Io has not seen settle (even an already resolved one) or an unready @ future raises",
		run: async (b) => {
			await define(b, `Lobby W := Object clone do(v := method(x, x))`);
			// One eval per variant: after a caught failure, the rest of that eval is unreliable [C-CAUGHT-CANT-WAIT-BREAKS-EVAL].
			const variants = [
				`list(2, 1) sortBy(block(a, b, wait(0.001); a < b))`,
				`coroDoLater(nil); list(2, 1) sortBy(block(a, b, yield; a < b))`,
				`list(2, 1) sortBy(block(a, b, jsfunction("return Promise.resolve(1)") call await; a < b))`,
				`list(2, 1) sortBy(block(a, b, (W @v(a)) < b))`,
				`list(2, 1) sortInPlaceBy(block(a, b, wait(0.001); a < b))`,
			];
			const results = [];
			for (const code of variants) results.push(await ev(b, code));
			return results.map(r => r.status === 1 && r.output.includes("can't wait or switch coroutines here"));
		},
		expect: (o) => o.every(Boolean) || `want every variant to raise, got ${JSON.stringify(o)}`,
	},
	{
		id: "C-SORT-IN-PLACE-EXPR-CAN-WAIT",
		claim: "sortInPlace(expr) computes every key before it sorts, so the key expression can await a pending JS Promise",
		run: (b) => ev(b, `Lobby waitKey := method(Lobby jsfunction("return new Promise(r => setTimeout(() => r(arguments[0]), 5))") call(self) await)
			list(3, 1, 2) sortInPlace(waitKey)`),
		expect: is("list(1, 2, 3)"),
	},
	{
		id: "C-CAUGHT-CANT-WAIT-BREAKS-EVAL",
		claim: "After a caught `can't wait` error, a later JS await in the same eval fails with `Scheduler: nothing left to resume`",
		run: async (b) => [
			await ev(b, `try(list(2, 1) sortBy(block(a, b, wait(0.001); a < b)))
				jsfunction("return Promise.resolve(5)") call await`),
			await ev(b, `jsfunction("return Promise.resolve(5)") call await`),
		],
		expect: ([broken, next]) => (broken.status === 1 && broken.output.includes("nothing left to resume")
			&& next.status === 0 && next.output === "5") || "want the same eval to fail and the next one to work",
	},
	{
		id: "C-SORT-SYNC-COMPARATOR",
		claim: "A comparator that does not wait works, including one that prints or awaits an already settled Io future",
		run: (b) => ev(b, `f := jsfunction("return Promise.resolve(1)") call
			wait(0.01)
			list(list(3, 1, 2) sortBy(block(a, b, a < b)), list(3, 1, 2) sortBy(block(a, b, f await; a < b)))`),
		expect: is("list(list(1, 2, 3), list(1, 2, 3))"),
	},
	{
		id: "C-LAZY-GETTER-IN-SORT",
		claim: "A getter that loads on first use fails inside a sortBy comparator only while its cache is cold",
		run: (b) => ev(b, `fetchScore := method(id, ${delayed(5)} call(id * 10) await)
			User := Object clone do(id := 0; cached := nil; score := method(if(cached isNil, cached = fetchScore(id)); cached))
			users := list(3, 1, 2) map(i, u := User clone; u id := i; u)
			cold := try(users sortBy(block(a, b, a score < b score)))
			users foreach(u, u score)
			list(cold isNil not, users sortBy(block(a, b, a score < b score)) map(id))`),
		expect: is("list(true, list(1, 2, 3))"),
	},
	{
		id: "C-PARKED-CORO-NOT-CANCELLABLE",
		claim: "raiseException on a coroutine parked on a JS Promise does not stop it",
		run: (b) => ev(b, `c := coroDoLater(jsfunction("return new Promise(() => {})") call await)
			wait(0.01)
			try(c raiseException(Exception clone setError("cancel")))
			wait(0.01)
			c isFinished`),
		expect: is("false"),
	},
	{
		id: "B-JS-ZERO-ARG-AUTOCALL",
		claim: "A 0-arg message to a JSObject calls a function-valued property; use get(\"name\") to read it",
		run: (b) => ev(b, `list(JS get("Promise") typeof, try(JS Promise) isNil)`),
		expect: is('list("function", false)'),
	},
	{
		id: "C-PRINTLN-BEFORE-AWAIT",
		claim: "println output written before an await stays in the eval's output",
		run: (b) => ev(b, `"before" println; jsfunction("return Promise.resolve(1)") call await`),
		expect: is("before"),
	},

	// ------------------------------------------------------------------ bridge
	{
		id: "B-EVAL-HASSLOT-LIST",
		claim: "A hasSlot result can be used directly as a list argument",
		run: (b) => ev(b, `list(Lobby hasSlot("x"))`),
		expect: is("list(false)"),
	},
	{
		id: "B-PUBLIC-API",
		claim: "The package exports IoPool, the deprecated loadIo, ioCall, ioEval, closeIo, and no `io`/lobby proxy",
		run: async (b, { bridge }) => Object.keys(bridge).sort().join(","),
		expect: (o) => o === "IoPool,closeIo,ioCall,ioEval,loadIo" || "different export list",
	},
	{
		id: "B-EVAL-STATUS",
		claim: "eval reports an uncaught Io exception as status 1",
		run: (b) => ev(b, `Exception raise("kaput")`),
		expect: (o) => (o.status === 1 && o.output.includes("kaput")) || "want status 1 mentioning kaput",
	},
	{
		id: "B-EVAL-INPUT-LIMIT",
		claim: "One eval (and one ioFiles file) must be under 64 KB of source",
		run: (b) => ev(b, "x := 1\n".repeat(10000)),
		expect: (o) => o.status === -1 || "want status -1",
	},
	{
		id: "B-CALL-ARGS-AT",
		claim: "call passes one Map; read fields with `args at(\"key\")`",
		run: async (b) => {
			await define(b, `Lobby f := method(args, args at("userId") + 1)`);
			return b.call("f", { userId: 41 });
		},
		expect: (o) => o === "42" || "want \"42\"",
	},
	{
		id: "B-CALL-ARGS-GET",
		claim: "`args get(\"key\")` (shown in some package docs) does not work on the args Map",
		run: async (b) => {
			await define(b, `Lobby f := method(args, args get("userId"))`);
			return b.call("f", { userId: 41 });
		},
		expect: (o) => `it returned ${JSON.stringify(o)}`,
		expectError: () => true,
	},
	{
		id: "B-CALL-ARG-TYPES",
		claim: "Top-level args: numbers, booleans and strings arrive as Io values, null and missing keys as nil",
		run: async (b) => {
			await define(b, `Lobby f := method(a, list(a at("n") type, a at("ok"), a at("v") isNil, a at("missing") isNil, a at("s") type) asJson)`);
			return b.call("f", { n: 1, ok: true, v: null, s: "x" });
		},
		expect: (o) => o === '["Number",true,true,true,"Sequence"]' || 'want ["Number",true,true,true,"Sequence"]',
	},
	{
		id: "B-CALL-NESTED-ARRAY",
		claim: "Nested arrays in call args arrive as Io Lists",
		run: async (b) => {
			await define(b, `Lobby f := method(args, args at("items") type .. ":" .. args at("items") size)`);
			return b.call("f", { items: [1, 2, 3] });
		},
		expect: (o) => o === "List:3" || "want List:3",
	},
	{
		id: "B-CALL-NESTED-OBJECT",
		claim: "Nested plain objects in call args arrive as JSObject references: read them with `get`",
		run: async (b) => {
			await define(b, `Lobby f := method(args, item := args at("item"); item type .. ":" .. item get("qty"))`);
			return b.call("f", { item: { qty: 2 } });
		},
		expect: (o) => o === "JSObject:2" || "want JSObject:2",
	},
	{
		id: "B-CALL-RETURNS-STRING",
		claim: "call resolves to a string; nil and the empty string become \"\", and line breaks are preserved",
		run: async (b) => {
			await define(b, `Lobby number := method(args, 40 + 2); Lobby nothing := method(args, nil);
				Lobby empty := method(args, ""); Lobby lines := method(args, "one\\ntwo\\n")`);
			return Promise.all(["number", "nothing", "empty", "lines"].map(name => b.call(name)));
		},
		expect: (o) => JSON.stringify(o) === JSON.stringify(["42", "", "", "one\ntwo\n"]) || "want text, empty string twice, and both line breaks",
	},
	{
		id: "B-CALL-RETURN-JSON",
		claim: "Returning a Map prints an object dump; return `asJson` and JSON.parse in JS",
		run: async (b) => {
			await define(b, `Lobby f := method(args, Map clone atPut("ok", true)); Lobby g := method(args, Map clone atPut("ok", true) asJson)`);
			return [await b.call("f", {}), await b.call("g", {})];
		},
		expect: (o) => (o[0].includes("Map_0x") && o[1] === '{"ok":true}') || "want a Map dump, then {\"ok\":true}",
	},
	{
		id: "B-CALL-PRINTLN-INDEPENDENT",
		claim: "call returns the method value independently of println output",
		run: async (b) => {
			await define(b, `Lobby f := method(args, "log line" println; "value")`);
			return b.call("f", {});
		},
		expect: (o) => o === "value" || "want the returned value",
	},
	{
		id: "B-LOG-VIA-CONSOLE",
		claim: "`JS console log(...)` writes to the Node process and does not touch the result",
		run: async (b) => {
			await define(b, `Lobby f := method(args, JS console log("[io] handled"); "value")`);
			return b.call("f", {});
		},
		expect: (o) => o === "value" || "want \"value\"",
	},
	{
		id: "B-CALL-ASYNC",
		claim: "call waits for awaits inside the Io method",
		run: async (b) => {
			await define(b, `Lobby f := method(args, ${delayed(10)} call(args at("n") * 2) await)`);
			return b.call("f", { n: 21 });
		},
		expect: (o) => o === "42" || "want \"42\"",
	},
	{
		id: "B-CALL-THROWS",
		claim: "call rejects when the Io method raises after an await",
		run: async (b) => {
			await define(b, `Lobby f := method(args, JS get("Promise") resolve(0) await; Exception raise("invalid order"))`);
			return b.call("f", {});
		},
		expect: (o) => `resolved with ${JSON.stringify(o)}`,
		expectError: (e) => e.message.includes("invalid order") || "error does not mention the Io message",
	},
	{
		id: "B-CALL-LOBBY-METHOD",
		claim: "call accepts local Lobby methods and rejects unknown names, inherited slots and data slots",
		run: async (b) => {
			await define(b, `Lobby f := method(a, "f"); Lobby dataSlot := 7`);
			const calls = await Promise.allSettled(["f", "missingMethod", "type", "dataSlot", "f()"].map(name => b.call(name)));
			return calls.map(c => c.status).join(",");
		},
		expect: (o) => o === "fulfilled,rejected,rejected,rejected,rejected" || "want only the local method to resolve",
	},
	{
		id: "B-STATE-PERSISTS",
		claim: "Lobby state survives between calls on the same worker (no request scope)",
		run: async (b) => {
			await define(b, `Lobby hits := 0; Lobby f := method(a, hits = hits + 1)`);
			await b.call("f");
			return b.call("f");
		},
		expect: (o) => o === "2" || "want \"2\"",
	},
	{
		id: "B-CALLS-SERIAL-PER-WORKER",
		claim: "With the default concurrency of 1, calls on one worker queue behind each other",
		run: async (b) => {
			await define(b, `Lobby f := method(a, ${delayed(100)} call(a at("n")) await)`);
			return elapsed(() => Promise.all([1, 2, 3].map((n) => b.call("f", { n }))));
		},
		expect: (o) => (o.value.join(",") === "1,2,3" && o.ms >= 280) || "want 1,2,3 after >= 280 ms",
	},
	{
		id: "B-CONCURRENT-CALLS-PER-WORKER",
		claim: "concurrency lets independent calls overlap in one worker",
		loadOptions: { workers: 1, concurrency: 2 },
		run: async (b) => {
			await define(b, `Lobby f := method(a, ${delayed(130)} call(a at("n")) await)`);
			return elapsed(() => Promise.all([1, 2].map(n => b.call("f", { n }))));
		},
		expect: (o) => (o.value.join(",") === "1,2" && o.ms < 225) || "want both results with overlapping waits",
	},
	{
		id: "B-KEYED-CALLS",
		claim: "A key keeps calls ordered on the same worker even when concurrency is enabled",
		loadOptions: { workers: 2, concurrency: 2 },
		run: async (b) => {
			const key = { key: "counter" };
			await b.eval(`Lobby count := 0; Lobby increment := method(a, before := Lobby count; ${delayed(20)} call(0) await; Lobby count = before + 1)`, key);
			return Promise.all([b.call("increment", {}, key), b.call("increment", {}, key)]);
		},
		expect: (o) => o.join(",") === "1,2" || "want ordered updates to the same counter",
	},
	{
		id: "B-TIME-SLICE",
		claim: "timeSlice allows a JS timer to fire during CPU-bound evaluation in its worker",
		loadOptions: { workers: 1, timeSlice: 10 },
		run: (b) => ev(b, `jsfunction("globalThis.ticks = 0; globalThis.timer = setInterval(() => ticks++, 1)") call; for(i, 1, 1000000, i * i); jsfunction("clearInterval(timer); return ticks") call`),
		expect: (o) => (o.status === 0 && Number(o.output) > 0) || "want a timer tick on the same worker",
	},
	{
		id: "B-TIMEOUT-INTERRUPTS-SLICED-LOOP",
		claim: "With timeSlice, a foreground timeout (concurrency 1) interrupts an endless loop and the worker keeps its state",
		loadOptions: { workers: 1, timeoutMs: 300, timeSlice: 20 },
		run: async (b) => {
			await define(b, `Lobby marker := 1; Lobby stuck := method(a, loop(nil))`);
			const code = await b.call("stuck").then(() => "resolved", e => e.code);
			return { code, kept: (await b.eval(`Lobby hasLocalSlot("marker")`)).output };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.kept === "true") || "want a timeout on the same VM",
	},
	{
		id: "B-TIMEOUT-REPLACES-WORKER-IN-SORT",
		claim: "A foreground timeout (concurrency 1) cannot interrupt an endless loop in a sortBy comparator, even with timeSlice; it replaces the worker",
		loadOptions: { workers: 1, timeoutMs: 300, timeSlice: 20 },
		run: async (b) => {
			await define(b, `Lobby marker := 1; Lobby stuck := method(a, list(2, 1) sortBy(block(x, y, loop(nil); x < y)))`);
			const code = await b.call("stuck").then(() => "resolved", e => e.code);
			return { code, kept: (await b.eval(`Lobby hasLocalSlot("marker")`)).output };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.kept === "false") || "want a timeout and a fresh VM",
	},
	{
		id: "B-CONCURRENT-TIMEOUT-KEEPS-WORKER",
		claim: "With concurrency above 1, a timed-out call that keeps no job waiting leaves a responsive worker and its state in place",
		loadOptions: { workers: 1, concurrency: 2, timeoutMs: 300 },
		run: async (b) => {
			await define(b, `Lobby marker := "kept"; Lobby parked := method(a, jsfunction("return new Promise(() => {})") call await)
				Lobby recall := method(a, if(Lobby hasLocalSlot("marker"), Lobby marker, "missing"))`);
			const code = await b.call("parked").then(() => "resolved", e => e.code);
			await new Promise(r => setTimeout(r, 400));
			// An unkeyed call uses the free slot; an eval would wait for the parked call.
			return { code, recall: await b.call("recall") };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.recall === "kept") || `want a timeout on the same VM, got ${JSON.stringify(o)}`,
	},
	{
		id: "B-CONCURRENT-TIMEOUT-UNBLOCKS-QUEUE",
		claim: "A timed-out concurrent call that keeps a same-key call or an eval waiting for another timeoutMs gets its worker replaced; the queued jobs then run on a fresh VM",
		loadOptions: { workers: 1, concurrency: 2, timeoutMs: 300 },
		run: async (b) => {
			await define(b, `Lobby marker := 1; Lobby parked := method(a, jsfunction("return new Promise(() => {})") call await); Lobby recall := method(a, "kept")`);
			const code = await b.call("parked", {}, { key: "A" }).then(() => "resolved", e => e.code);
			const [sameKey, evaluation] = await Promise.all([
				b.call("recall", {}, { key: "A" }).catch(e => e.message),
				b.eval(`Lobby hasLocalSlot("marker")`),
			]);
			return { code, sameKey, evaluation: evaluation.output };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.sameKey.includes("Unknown") && o.evaluation === "false") || `want both queued jobs to run on a fresh VM, got ${JSON.stringify(o)}`,
	},
	{
		id: "B-CONCURRENT-TIMEOUT-REPLACES-BLOCKED-WORKER",
		claim: "With concurrency above 1, a worker blocked in a sortBy comparator does not answer the liveness check after a deadline: it is replaced and its other calls reject",
		loadOptions: { workers: 1, concurrency: 2, timeoutMs: 600, timeSlice: 20 },
		run: async (b) => {
			await define(b, `Lobby stuck := method(a, list(2, 1) sortBy(block(x, y, loop(nil); x < y))); Lobby recall := method(a, "kept")`);
			const stuck = b.call("stuck").then(() => "resolved", e => e.code);
			await new Promise(r => setTimeout(r, 300));
			// Dispatched to the blocked worker; replaced before its own deadline.
			const other = await b.call("recall").then(() => "resolved", e => e.message);
			// The replacement is a fresh VM, without the definitions made by eval.
			return { stuck: await stuck, other, after: await b.call("recall").catch(e => e.message) };
		},
		expect: (o) => (o.stuck === "ERR_IO_TIMEOUT" && o.other.includes("did not respond") && o.after.includes("Unknown")) || `want a timeout, a replaced worker and a fresh VM, got ${JSON.stringify(o)}`,
	},
	{
		id: "B-REPLACED-WORKER-HOLDS-KEY",
		claim: "A same-key call waits until a replaced worker has exited, even when a synchronous host call (spawnSync) outlives terminate()",
		loadOptions: { workers: 1, concurrency: 2, timeoutMs: 500, timeSlice: 20 },
		run: async (b) => {
			const { mkdtempSync, readFileSync } = await import("node:fs");
			const { tmpdir } = await import("node:os");
			const { join } = await import("node:path");
			const file = join(mkdtempSync(join(tmpdir(), "io-pack-")), "finished");
			const script = `setTimeout(() => require("fs").writeFileSync(${JSON.stringify(file)}, String(Date.now())), 1000)`;
			await define(b, `Lobby blockHost := method(a, jsfunction("process.getBuiltinModule('node:child_process').spawnSync(process.execPath, ['-e', arguments[0]]); return 1") call(a at("script"))); Lobby echo := method(a, a at("v"))`);
			const code = await b.call("blockHost", { script }, { key: "A" }).then(() => "resolved", e => e.code);
			// The replacement is a fresh VM without echo, so the call fails; what matters is when it is answered.
			const answer = await b.call("echo", { v: "next" }, { key: "A" }).catch(e => e.message);
			const answeredAt = Date.now();
			return { code, answer, afterHostCall: Number(readFileSync(file, "utf8")) <= answeredAt };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.answer.includes("Unknown") && o.afterHostCall) || `want the same-key call to run on the replacement after the host call finished, got ${JSON.stringify(o)}`,
	},
	{
		id: "B-BRIDGE-VALUE-LIMIT",
		claim: "call args or results over the 65536-byte JS bridge buffer reject with RangeError and ERR_IO_ARGS_TOO_LARGE or ERR_IO_RESULT_TOO_LARGE",
		loadOptions: { workers: 1, concurrency: 2 },
		run: async (b) => {
			await define(b, `Lobby echo := method(a, a at("v")); Lobby big := method(a, "x" repeated(70000))`);
			const err = (e) => `${e.name}:${e.code}`;
			return {
				ok: (await b.call("echo", { v: "x".repeat(60000) })).length,
				args: await b.call("echo", { v: "x".repeat(65536) }).then(() => "resolved", err),
				result: await b.call("big").then(() => "resolved", err),
			};
		},
		expect: (o) => (o.ok === 60000 && o.args === "RangeError:ERR_IO_ARGS_TOO_LARGE" && o.result === "RangeError:ERR_IO_RESULT_TOO_LARGE") || `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-FOREGROUND-TIMEOUT",
		claim: "A foreground timeout rejects the job, and detached work can resume in the reused VM",
		loadOptions: { workers: 1, timeoutMs: 250 },
		run: async (b) => {
			await define(b, `Lobby done := false; Lobby f := method(a,
				coroDoLater(jsfunction("return new Promise(resolve => { globalThis.releaseCheck = resolve })") call await; Lobby done = true)
				jsfunction("return new Promise(() => {})") call await)`);
			const code = await b.call("f").then(() => "resolved", e => e.code);
			const result = await b.eval(`JS releaseCheck(0); wait(0.03); Lobby done`);
			return { code, result };
		},
		expect: (o) => (o.code === "ERR_IO_TIMEOUT" && o.result.status === 0 && o.result.output === "true") || "want a timeout followed by completion of the detached work",
	},
	{
		id: "B-CLOSE-REJECTS-JOBS",
		claim: "dispose rejects both in-flight and queued public jobs",
		run: async (b) => {
			const settled = Promise.allSettled([b.eval(`jsfunction("return new Promise(() => {})") call await`), b.eval("7")]);
			await b.dispose();
			return (await settled).map(r => r.status).join(",");
		},
		expect: (o) => o === "rejected,rejected" || "want both jobs to reject",
	},

	{
		id: "B-WORKERS-ISOLATED",
		claim: "Each worker is a separate VM: Lobby state is not shared between workers",
		loadOptions: { workers: 2 },
		run: async (b) => {
			const code = `Lobby n := if(Lobby hasSlot("n"), Lobby n + 1, 1); n`;
			const rs = await Promise.all([1, 2, 3, 4].map(() => b.eval(code)));
			return rs.map((r) => r.output).sort().join(",");
		},
		expect: (o) => (o.startsWith("1,1,") && o !== "1,2,3,4") || "want two separate counters (1,1,...)",
	},
	{
		id: "B-EVAL-DEFINES-ONE-WORKER",
		claim: "With several workers, a definition made by eval exists on one worker only",
		loadOptions: { workers: 2 },
		run: async (b) => {
			await define(b, `Lobby f := method(a, "hi")`);
			const rs = await Promise.allSettled([b.call("f"), b.call("f")]);
			return rs.map((r) => r.status).sort().join(",");
		},
		expect: (o) => o === "fulfilled,rejected" || "want one fulfilled and one rejected",
	},
	{
		id: "B-DEFAULT-WORKERS",
		claim: "IoPool.load without options starts two workers",
		loadOptions: undefined,
		run: async (b) => {
			const code = `Lobby n := if(Lobby hasSlot("n"), Lobby n + 1, 1); n`;
			const rs = await Promise.all([1, 2].map(() => b.eval(code)));
			return rs.map((r) => r.output).sort().join(",");
		},
		expect: (o) => o === "1,1" || "both evals hit the same VM",
	},
	{
		id: "B-IOFILES-CWD",
		claim: "Relative ioFiles paths resolve against process.cwd(); IoPool.load rejects if missing",
		loadOptions: { workers: 1, ioFiles: ["io-pack-check-no-such-file.io"] },
		run: async () => "loaded",
		expect: () => "IoPool.load resolved",
		expectError: (e) => e.message.includes("ENOENT") || "want ENOENT",
	},
	{
		id: "B-LOAD-FAILURE-RETRY",
		claim: "A failed IoPool.load cleans up its workers, and loading again works at once",
		run: async (b, { load }) => {
			const error = await load({ workers: 2, ioFiles: ["io-pack-check-no-such-file.io"] })
				.then(() => "loaded", e => e.message);
			const pool = await load({ workers: 2 });
			return { error, result: await ev(pool, "1 + 1") };
		},
		expect: (o) => (o.error.includes("ENOENT") && is("2")(o.result) === true) || "want failed file load followed by a successful eval",
	},
	{
		id: "B-POOLS-ISOLATED",
		claim: "IoPool instances are independent: separate VMs, and disposing one leaves the other working",
		run: async (b, { load }) => {
			const other = await load({ workers: 1 });
			await define(b, `Lobby marker := "first"`);
			const seen = await ev(other, `Lobby hasLocalSlot("marker")`);
			await other.dispose();
			const disposed = await other.eval("1").then(() => "resolved", e => e.message);
			return { seen, disposed, still: await ev(b, "Lobby marker") };
		},
		expect: (o) => (is("false")(o.seen) === true && /closed/.test(o.disposed) && is("first")(o.still) === true)
			|| `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-ON-OUTPUT",
		claim: "onOutput receives what Io prints outside eval (calls, timers) instead of stdout, and its return value unsubscribes",
		run: async (b) => {
			await define(b, `Lobby say := method(args, args at("text") println; "said")`);
			const heard = [];
			const off = b.onOutput(text => heard.push(text));
			const value = await b.call("say", { text: "from a call" });
			const afterCall = heard.join("");
			await b.eval(`coroDoLater(wait(0.02); "from a timer" println)`);
			await new Promise(r => setTimeout(r, 200));
			off();
			await b.eval(`coroDoLater(wait(0.02); "unheard" println)`);
			await new Promise(r => setTimeout(r, 200));
			return { value, afterCall, heard: heard.join("") };
		},
		expect: (o) => (o.value === "said" && o.afterCall === "from a call\n" && o.heard === "from a call\nfrom a timer\n")
			|| `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-FAILED-CALL-OUTPUT",
		claim: "What a failed call printed goes to onOutput and its error holds only the exception, at any concurrency",
		run: async (b, { load }) => {
			const results = [];
			for (const concurrency of [1, 2]) {
				const pool = await load({ workers: 1, concurrency });
				await define(pool, `Lobby fail := method(args, "before failure" println; Exception raise("failure detail"))`);
				let heard = "";
				pool.onOutput(text => { heard += text; });
				const message = await pool.call("fail").then(() => "resolved", e => e.message);
				results.push({ concurrency, heard, first: message.split("\n")[0] });
			}
			return results;
		},
		expect: (o) => o.every(r => r.heard === "before failure\n" && r.first === "Exception: failure detail")
			|| `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-RESULT-TOO-LARGE-OUTPUT",
		claim: "A call rejected with ERR_IO_RESULT_TOO_LARGE drops its printed output at concurrency 1; above 1 the output reaches onOutput",
		run: async (b, { load }) => {
			const results = [];
			for (const concurrency of [1, 2]) {
				const pool = await load({ workers: 1, concurrency });
				await define(pool, `Lobby big := method(args, "before large result" println; "x" repeated(65536))`);
				let heard = "";
				pool.onOutput(text => { heard += text; });
				const code = await pool.call("big").then(() => "resolved", e => e.code);
				await new Promise(r => setTimeout(r, 100));
				results.push({ concurrency, code, heard });
			}
			return results;
		},
		expect: ([one, two]) => (one.code === "ERR_IO_RESULT_TOO_LARGE" && one.heard === ""
			&& two.code === "ERR_IO_RESULT_TOO_LARGE" && two.heard === "before large result\n")
			|| `got ${JSON.stringify([one, two])}`,
	},
	{
		id: "B-OUTPUT-LISTENER-ERROR",
		claim: "An output listener that throws or rejects is reported as an IoOutputListenerWarning; other listeners and the call keep working",
		run: async (b) => {
			await define(b, `Lobby say := method(args, "text" println; "said")`);
			const codes = [];
			const onWarning = w => codes.push(w.code);
			process.on("warning", onWarning);
			try {
				b.onOutput(() => { throw new Error("listener failed"); });
				b.onOutput(async () => { throw new Error("async listener failed"); });
				let heard = "";
				b.onOutput(text => { heard += text; });
				const value = await b.call("say");
				await new Promise(r => setTimeout(r, 50));
				return { value, heard, codes };
			} finally {
				process.off("warning", onWarning);
			}
		},
		expect: (o) => (o.value === "said" && o.heard === "text\n" && o.codes.filter(c => c === "ERR_IO_OUTPUT_LISTENER").length === 2)
			|| `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-UTF8-TEXT",
		claim: "Non-ASCII call results and errors arrive intact at any concurrency",
		run: async (b, { load }) => {
			const results = [];
			for (const concurrency of [1, 2]) {
				const pool = await load({ workers: 1, concurrency });
				await define(pool, `Lobby ret := method(args, "é한😀"); Lobby fail := method(args, Exception raise("é한😀"))`);
				const message = await pool.call("fail").then(() => "resolved", e => e.message);
				results.push([await pool.call("ret"), message.split("\n")[0]]);
			}
			return results;
		},
		expect: (o) => o.every(([r, e]) => r === "é한😀" && e === "Exception: é한😀") || `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-DEPRECATED-WRAPPERS",
		claim: "The deprecated loadIo, ioCall, ioEval, closeIo still drive one default pool next to IoPool instances",
		run: async (b, { bridge, wasm }) => {
			await bridge.loadIo(wasm, { workers: 1 });
			try {
				await bridge.ioEval(`Lobby who := method(args, "default")`);
				await define(b, `Lobby who := method(args, "instance")`);
				return [await bridge.ioCall("who"), await b.call("who")];
			} finally {
				await bridge.closeIo();
			}
		},
		expect: (o) => (o[0] === "default" && o[1] === "instance") || `got ${JSON.stringify(o)}`,
	},
	{
		id: "B-JS-GLOBALS",
		claim: "`JS` reaches the worker's globalThis: `JS Math sqrt(16)`",
		run: (b) => ev(b, `JS Math sqrt(16)`),
		expect: is("4"),
	},
	{
		id: "B-MAIN-GLOBALS-INVISIBLE",
		claim: "Globals set on the main thread are not visible to Io (it runs in a worker)",
		run: (b) => {
			globalThis.__ioPackMainOnly = 1;
			return ev(b, `JS get("__ioPackMainOnly")`);
		},
		expect: is("undefined"),
	},
	{
		id: "B-WORKER-IMPORT",
		claim: "Io can load Node modules inside its worker with a dynamic import()",
		run: (b) => ev(b, `jsfunction("return import('node:os').then(m => typeof m.hostname)") call await`),
		expect: is("function"),
	},
	{
		id: "B-IO-LIST-TO-JS",
		claim: "Io Lists, strings, numbers, booleans and nil arrive in JS as copied JSON-like values",
		run: (b) => ev(b, `JS JSON stringify(list(1, "a", nil, true, list(2)))`),
		expect: is('[1,"a",null,true,[2]]'),
	},
	{
		id: "B-IO-MAP-TO-JS",
		claim: "An Io Map does not arrive in JS as a usable object (JSON.stringify gives {})",
		run: (b) => ev(b, `JS JSON stringify(Map clone atPut("a", 1))`),
		expect: is("{}"),
	},
	{
		id: "B-JSOBJECT-API",
		claim: "JSObject supports get / set / at / call / typeof",
		run: (b) => ev(b, `o := JS JSON parse("{}"); o set("n", 2); a := JS JSON parse("[5,6]"); list(o get("n"), o typeof, a type, a at(1), JS get("Date") now > 0, jsfunction("return arguments[0] + 1") call(1))`),
		expect: is('list(2, "object", "List", 6, true, 2)'),
	},
	{
		id: "B-IO-BLOCK-CALLBACK",
		claim: "An Io block passed to JS is callable as a function",
		run: (b) => ev(b, `jsfunction("return arguments[0](21)") call(block(x, x * 2))`),
		expect: is("42"),
	},
	{
		id: "B-NO-WAIT-IN-JS-SYNC-CALLBACK",
		claim: "An Io block that JS runs during an Io-to-JS call cannot wait, whether JS uses its result (Array map) or not (an EventEmitter listener run by emit); the same blocks without the wait succeed, and the error reads `JS error in call`",
		run: async (b) => {
			// The listener wraps the block: EventEmitter calls listeners with .apply, which the
			// Io block proxy does not support, so passing the block directly fails even without a wait.
			const viaMap = (body) => `jsfunction("return [3, 1, 2].map(arguments[0])") call(block(x, ${body}x))`;
			const viaEmit = (body) => `Lobby heard := false
				jsfunction("const e = new (process.getBuiltinModule('node:events').EventEmitter)(); const f = arguments[0]; e.on('x', () => f()); e.emit('x'); return 1") call(block(${body}Lobby heard = true))
				Lobby heard`;
			const fails = (r) => r.status === 1 && r.output.includes("JS error in call");
			return {
				mapControl: (await ev(b, viaMap(""))).output === "list(3, 1, 2)",
				emitControl: (await ev(b, viaEmit(""))).output === "true",
				mapWaits: fails(await ev(b, viaMap("wait(0.001); "))),
				emitWaits: fails(await ev(b, viaEmit("wait(0.001); "))),
			};
		},
		expect: (o) => Object.values(o).every(Boolean) || `want both controls to succeed and both waits to fail, got ${JSON.stringify(o)}`,
	},
	{
		id: "B-JS-ASYNC-CALLBACK-CAN-WAIT",
		claim: "An Io block that JS runs later, from a timer, can wait",
		run: (b) => ev(b, `Lobby hit := false
			jsfunction("setTimeout(arguments[0], 0)") call(block(wait(0.01); Lobby hit = true))
			wait(0.1)
			Lobby hit`),
		expect: is("true"),
	},
];
