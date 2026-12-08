// Io-side effect adapter (the exception, not the default; see principles.md 3).
// Fx rate returns a pending JS Promise so the caller can overlap requests.
// convertAll starts every request first, then awaits, so the waits overlap.

Fx := Object clone do(
    rate := method(currency,
        jsfunction("const t = { USD: 1, EUR: 0.9, KRW: 1400 }, c = arguments[0]; return new Promise((ok, no) => setTimeout(() => c in t ? ok(t[c]) : no(new Error('unknown currency ' + c)), 50))") call(currency)
    )
)

// Entry point: io.call("convertAll", { amount, currencies: ["EUR", "KRW"] })
Lobby convertAll := method(args,
    guarded(block(
        amount := args at("amount")
        currencies := args at("currencies")
        pending := currencies map(c, Fx rate(c))        // start all requests
        out := Map clone
        currencies foreach(i, c, out atPut(c, amount * (pending at(i) await)))
        Result ok(out)
    ))
)
