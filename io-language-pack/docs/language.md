# Io language: working reference

This is the subset of Io you need daily, with the traps marked. For the full
reference, see `/opt/io/llms-full.txt` and `/opt/io/docs/Reference/`. Rules tagged
`[ID]` are checked by `io-pack-check`.

## Source rules

- **ASCII only** in source that runs through io-nodejs: no non-ASCII characters in
  comments or strings. Non-ASCII text comes in as data. [L-SOURCE-ASCII-COMMENT] [L-SOURCE-ASCII-STRING] [L-TEXT-AS-DATA]
- Comments: `// line`, `# line`, `/* block */`.
- Statements are separated by newlines or `;`. A method body is a sequence of
  statements, and its value is the last one.

## Messages are everything

```io
receiver message                 // unary: no parentheses needed
receiver message(arg1, arg2)     // with arguments
a + b                            // operators are messages too: a +(b)
obj foo bar                      // chain: (obj foo) bar
```

There are no keywords. `if`, `while`, `loop`, `for`, `try`, `return` and `break`
are ordinary messages, and they can be ordinary messages because
arguments are passed unevaluated (see "Unevaluated arguments" below).

## Slots and assignment

```io
x := 1        // create (or overwrite) slot x on the current context
x = 2         // update existing slot x; raises if no slot x is visible  [L-ASSIGN-UPDATE]
obj y := 3    // slot on obj
obj setSlot("y", 3)  obj getSlot("y")  obj hasSlot("y")  obj hasLocalSlot("y")  obj removeSlot("y")
```

- Lookup walks the proto chain: `obj`, then its protos, and so on up to `Object`.
- `=` on a slot found in a proto **creates a local slot on the receiver** (a
  shadow). It does not update the proto. [L-ASSIGN-SHADOWS]
- `getSlot("missing")` is nil. Sending a missing message raises
  "X does not respond to 'name'", unless `forward` is defined.
- There is **no `respondsTo`** in this build: use `hasSlot`. [L-NO-RESPONDSTO]
- Known VM bug: `list(... hasSlot("x") ...)` can hang when `hasSlot` is false.
  Assign the result to a local first. [B-EVAL-CAN-HANG]

## Objects and protos

```io
Account := Object clone do(        // "class-like" proto
    init := method(                 // runs for every clone: per-instance state here
        self _balance := 0
    )
    deposit := method(n, _balance = _balance + n; self)
    balance := method(_balance)
)
a := Account clone                  // init runs
a deposit(10) deposit(5) balance    // 15
```

- `clone` makes a new object whose proto is the receiver. `init` runs on each clone.
- A mutable value assigned in the proto's `do(...)` is **shared** by all clones.
  Put it in `init` instead. [L-PROTO-SHARED-STATE]
- `obj do(...)` evaluates its argument with `obj` as `self` and **returns `obj`**.
  `doString("...")`, `doFile("path")` and `doMessage(msg)` are the same family.
  [L-DO-CONTEXT]
- `appendProto(p)`, `prependProto(p)`, `removeProto(p)`, `setProto(p)` and
  `protos` edit the chain at runtime. [L-PROTOS-EDIT]
- A leading `_` marks an internal slot. Use one underscore (Io convention), not two.
- `type` is the proto's name: `Account clone type == "Account"`.

## Methods and blocks

```io
add := method(a, b, a + b)          // named params are evaluated (eager)
twice := block(x, x * 2)            // a block is a closure
twice call(21)                      // 42
```

| | `method` | `block` |
|---|---|---|
| `self` | the receiver of the message | the context where the block was created |
| Captures the surrounding scope | no [L-METHOD-NO-CLOSURE] | yes, by reference to the scope object |
| Invoked by | sending its slot name | `call(args)` |

- A block captures the *scope object*, not values: later reassignments are
  visible. [L-BLOCK-LATE-BINDING]
- Inside a method, `call sender` is the caller's context, `call message` is the
  message, `call target` is the receiver.

## Unevaluated arguments

Arguments arrive as message trees. Named parameters evaluate them; reading
`call message argAt(n)` does not. [L-LAZY-ARGS]

```io
unless := method(
    (call sender doMessage(call message argAt(0))) ifFalse(
        call sender doMessage(call message argAt(1)))
)
unless(x > 10, "small" println)

m := message(a + 1)                 // capture code as data
Object clone do(a := 41) doMessage(m)   // evaluate it in another context -> 42
```

Use `call evalArgAt(n)` to evaluate argument `n` in the caller's context.

## Control flow (all messages)

```io
if(cond, thenValue, elseValue)      // returns the chosen value
cond ifTrue(...) ifFalse(...)
while(i < 10, i = i + 1)
for(i, 1, 10, sum = sum + i)        // inclusive bounds
loop(i = i + 1; if(i >= 3, break))
list(1, 2, 3) foreach(i, v, v println)
return value                        // from the enclosing method
```

`nil ifNil(x)` returns nil. Use `ifNilEval(x)` to get `x` back.

## Strings

```io
"a" .. "b" .. 3                     // "ab3"; .. calls asString [L-CONCAT]
n := 3; "#{n} items" interpolate    // "3 items"; without interpolate it is literal [L-INTERPOLATE]
s := "ab" asMutable; s appendSeq("c")   // literals are immutable [L-STRING-IMMUTABLE]
"a,b" split(",")  "abc" size  "abc" asUppercase  "x" == "x"
"12" asNumber  12 asString
```

`size` counts bytes (UTF-8), not characters. [L-TEXT-AS-DATA]

## Numbers, booleans, nil

- Numbers are doubles. `2 pow(53) + 1` prints `9007199254740992`. Integer division
  needs `floor`: `(7 / 2) floor`.
- Arithmetic returns new objects; reassigning a parameter never affects the
  caller. Lists, Maps and objects are passed by reference and mutate in place.
  [L-NUMBER-IMMUTABLE] [L-REF-MUTABLE]
- `true`, `false`, `nil`. Only `false` and `nil` are falsy (`0` and `""` are true).

## Collections

```io
l := list(3, 1, 2)
l append(4)  l at(0)  l size  l first  l last  l remove(3)  l atPut(0, 9)
l sort  l map(x, x * 2)  l select(x, x > 1)  l detect(x, x > 1)  l reduce(+)
l foreach(i, v, ...)  l join(",")  l contains(2)

m := Map clone atPut("a", 1) atPut("b", 2)
m at("a")  m hasKey("a")  m keys  m values  m removeAt("a")  m size
m foreach(k, v, ...)
```

**JSON out:** `asJson` works on Map, List, Sequence, Number, true/false/nil.
[L-ASJSON] **JSON in:** there is no JSON parser in this build (no `Yajl`). Take input
through `ioCall` args, which are already Io values, or use
`JS JSON parse(text)`, which returns a JSObject; arrays inside it come back as
Lists.

## Exceptions

```io
InvalidOrder := Exception clone                 // custom error = a clone
e := try(InvalidOrder raise("qty must be >= 1"))  // nil on success, exception on failure [L-TRY-VALUE]

result := nil
e catch(InvalidOrder, result = "invalid: " .. e error)    // assign inside the body
 catch(Exception,    result = "unexpected: " .. e error)  // unmatched -> passes e on
result
```

- `catch` matches by proto chain (`isKindOf`). [L-CATCH-BY-PROTO]
- `catch` returns nil when it matched and drops the body's value. Assign inside the
  body. A local of the enclosing method works; no Lobby slot is needed.
  [L-CATCH-RETURNS-NIL] [L-CATCH-ASSIGN-LOCAL]
- `e error` is the message. To rethrow: `e pass`, or raise a new error.
- `e coroutine backtraceString` (seen in older notes) does not exist in this build.

## Resumable effects: `withHandler` / `signal`

`signal` (instead of `raise`) asks the nearest handler. The handler may resume
the signalling code with a value. [L-EFFECT-RESUME]

```io
NeedConfig := Exception clone
withHandler(NeedConfig, block(e, resume, resume invoke(42)),
    NeedConfig signal("port") + 1                // -> 43
)
```

A handler can also ignore `resume`, returning a value without resuming, or raise to
abort. Handlers are found along the *current coroutine* only. A `signal` inside an
`@` actor does not reach the sender's handler (from the original notes; not checked).

## `forward`: answering unknown messages

```io
Repo := Object clone do(
    forward := method(
        name := call message name                     // e.g. "findByEmail"
        args := call message argsEvaluatedIn(call sender)
        name beginsWithSeq("findBy") ifFalse(
            Exception raise("Repo does not understand " .. name))
        query(name afterSeq("findBy") asLowercase, args first)
    )
)
```

`forward` runs only after the proto chain has no answer. [L-FORWARD] Use it when the
message name is data, or to wrap every message (logging, remote proxy). For plain
delegation, use `appendProto`. It is cheaper and clearer. `forward` can
`setSlot` a real method on first use, so later calls skip `forward`.

## Reflection and debugging

```io
obj slotNames          obj protos          obj type          obj uniqueId
obj getSlot("m") code  // source of a method
Coroutine currentCoroutine currentFrame   // an EvalFrame; walk with: frame parent
```

The REPL's printed form of nested collections is not stable: inner values can
show up quoted. Never parse it. Return `asJson`. [L-ASJSON]
