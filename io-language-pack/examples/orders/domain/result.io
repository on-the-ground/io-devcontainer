// Result: the one shape every entry method returns to JS (as JSON text).
// ASCII only in this file: it is loaded through io-nodejs.

Result := Object clone do(
    ok := method(value,
        Map clone atPut("ok", true) atPut("value", value) asJson
    )
    fail := method(message,
        Map clone atPut("ok", false) atPut("error", message) asJson
    )
)

// Domain errors are plain Exception clones; catch matches by proto chain.
DomainError := Exception clone
InvalidOrder := DomainError clone
OutOfStock := DomainError clone

// guarded(block(...)): run the block; turn every exception into a Result.
// DomainErrors become {"ok":false,"error":...}; anything else also gets
// "internal":true so the adapter can answer 500.
// Return the same Result shape for validation errors and asynchronous failures.
// The block captures the entry method's arguments and locals.
Lobby guarded := method(body,
    out := nil
    e := try(out = body call)
    e catch(DomainError, out = Result fail(e error)) catch(Exception,
        out = Map clone atPut("ok", false) atPut("internal", true) atPut("error", e error) asJson)
    out
)
