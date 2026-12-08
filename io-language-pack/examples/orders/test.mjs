// node test.mjs  -- exercises the example end to end (domain + HTTP adapter).
import assert from "node:assert/strict";
import { once } from "node:events";
import { start, callIo, stopIo } from "./server.mjs";

const cancelled = assert.rejects(start(0), /stopped during startup/);
await stopIo();
await cancelled;

const starting = start(0);
await assert.rejects(start(0), /already started/);
const server = await starting;
const { port } = server.address();
const post = async (body) => {
	const r = await fetch(`http://127.0.0.1:${port}/orders`, { method: "POST", body: JSON.stringify(body) });
	return { status: r.status, body: await r.json() };
};

try {
	// Two concurrent orders for 3 of the 5 units: exactly one may succeed.
	const both = await Promise.all([post({ sku: "A-1", qty: 3 }), post({ sku: "A-1", qty: 3 })]);
	const won = both.filter((x) => x.status === 200);
	const lost = both.filter((x) => x.status === 422);
	assert.equal(won.length, 1, `want one success, got ${JSON.stringify(both)}`);
	assert.equal(lost.length, 1, `want one stock rejection, got ${JSON.stringify(both)}`);
	assert.deepEqual(won[0].body.value, { sku: "A-1", qty: 3, total: 108, discount: 12, reserve: { sku: "A-1", qty: 3 } });
	assert.equal(lost[0].body.error, "only 2 left");

	let r = await post({ sku: "A-1", qty: 3 }); // still only 2 left
	assert.equal(r.status, 422);
	assert.equal(r.body.error, "only 2 left");

	r = await post({ sku: "A-1", qty: 0 });
	assert.equal(r.status, 422);
	assert.equal(r.body.error, "qty must be >= 1");

	r = await post({ sku: 1 });
	assert.equal(r.status, 400);

	const t = Date.now();
	const fx = await callIo("convertAll", { amount: 10, currencies: ["EUR", "KRW", "USD"] });
	assert.deepEqual(fx, { ok: true, value: { EUR: 9, KRW: 14000, USD: 10 } });
	assert.ok(Date.now() - t < 140, "three 50 ms lookups should overlap");

	const bad = await callIo("convertAll", { amount: 1, currencies: ["XXX"] });
	assert.equal(bad.ok, false);
	assert.equal(bad.internal, true);
	assert.match(bad.error, /unknown currency XXX/);
} finally {
	const closed = once(server, "close");
	server.close();
	server.closeAllConnections();
	await closed;
	const stopping = stopIo();
	const alsoStopping = stopIo();
	await Promise.all([stopping, alsoStopping]);
	assert.equal(alsoStopping, stopping, "overlapping stops should join the same shutdown");
}

console.log("orders example: all checks passed");
