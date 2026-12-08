// Order decisions. Pure: reads only args, returns JSON text.
// The JS adapter loads stock and prices, calls placeOrder, then applies
// the returned "reserve" command to the database.

Pricing := Object clone do(
    lineTotal := method(unitPrice, qty, unitPrice * qty)
    discount := method(total, if(total >= 100, total * 0.1, 0))
)

Orders := Object clone do(
    pricing := Pricing

    validate := method(sku, qty, stock,
        sku isNil ifTrue(InvalidOrder raise("sku is required"))
        (qty isNil or qty < 1) ifTrue(InvalidOrder raise("qty must be >= 1"))
        (qty > stock) ifTrue(OutOfStock raise("only " .. stock .. " left"))
    )

    place := method(sku, qty, stock, unitPrice,
        validate(sku, qty, stock)
        gross := pricing lineTotal(unitPrice, qty)
        off := pricing discount(gross)
        order := Map clone atPut("sku", sku) atPut("qty", qty)
        order atPut("total", gross - off) atPut("discount", off)
        order atPut("reserve", Map clone atPut("sku", sku) atPut("qty", qty))
    )
)

// Entry point: io.call("placeOrder", { sku, qty, stock, unitPrice })
Lobby placeOrder := method(args,
    guarded(block(
        Result ok(Orders place(args at("sku"), args at("qty"), args at("stock"), args at("unitPrice")))
    ))
)
