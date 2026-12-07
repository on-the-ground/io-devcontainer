// HTTP adapter for the orders domain (no dependencies besides io-nodejs).
//   node server.mjs            then: curl -s localhost:3000/orders -d '{"sku":"A-1","qty":3}'
// The adapter owns all I/O: it loads stock/prices, asks Io to decide, and
// applies the decision. Io never sees the "database".

import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { loadIo, ioCall, closeIo } = await importBridge();

export const IO_OPTIONS = {
	workers: 2,
	ioFiles: [here("./domain/result.io"), here("./domain/orders.io"), here("./domain/fx.io")],
};
const WASM = process.env.IO_WASM ?? "/opt/io/browser/io_browser.wasm";

// Pretend database, owned by the JS side.
const db = { stock: { "A-1": 5, "B-2": 0 }, price: { "A-1": 40, "B-2": 10 } };

export async function callIo(name, args, ms = 5000) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`Io call ${name} timed out`)), ms);
	});
	try {
		const raw = await Promise.race([ioCall(name, args), timeout]);
		// Every entry point returns Result JSON. Anything else means the Io side
		// failed in a way io-nodejs did not report (e.g. an error after an await).
		try {
			return JSON.parse(raw);
		} catch {
			throw new Error(`Io call ${name} returned non-JSON output: ${raw.slice(0, 200)}`);
		}
	} finally {
		clearTimeout(timer);
	}
}

// Read -> decide (Io) -> apply must be atomic per SKU: ioCall awaits between the
// read and the write, so two concurrent orders would otherwise decide on the same
// stock and both succeed. With a real database, use a transaction or a
// conditional update instead of this in-process lock.
const skuQueues = new Map();
function withSkuLock(sku, fn) {
	const prev = skuQueues.get(sku) ?? Promise.resolve();
	const run = prev.then(fn);
	const tail = run.catch(() => {}); // the next order runs even if this one failed
	skuQueues.set(sku, tail);
	tail.then(() => {
		if (skuQueues.get(sku) === tail) skuQueues.delete(sku);
	});
	return run;
}

export function placeOrder({ sku, qty }) {
	return withSkuLock(sku, async () => {
		const decision = await callIo("placeOrder", {
			sku,
			qty,
			stock: db.stock[sku] ?? 0,
			unitPrice: db.price[sku] ?? 0,
		});
		if (decision.ok) db.stock[sku] -= decision.value.reserve.qty; // apply the command
		return decision;
	});
}

export async function start(port = 3000) {
	await loadIo(WASM, IO_OPTIONS);
	const server = http.createServer(async (req, res) => {
		try {
			if (req.method !== "POST" || req.url !== "/orders") return send(res, 404, { error: "not found" });
			const input = await readJson(req);
			if (typeof input.sku !== "string" || !Number.isInteger(input.qty))
				return send(res, 400, { error: "sku (string) and qty (integer) are required" });
			const out = await placeOrder(input);
			if (out.internal) throw new Error(out.error);
			send(res, out.ok ? 200 : 422, out);
		} catch (e) {
			console.error(e);
			send(res, 500, { error: "internal error" });
		}
	});
	await new Promise((r) => server.listen(port, r));
	const shutdown = () => {
		server.closeAllConnections();
		server.close(async () => {
			await closeIo();
			process.exit(0);
		});
	};
	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
	return server;
}

function send(res, status, body) {
	res.writeHead(status, { "content-type": "application/json" });
	res.end(JSON.stringify(body));
}

async function readJson(req) {
	let raw = "";
	for await (const chunk of req) raw += chunk;
	return raw ? JSON.parse(raw) : {};
}

async function importBridge() {
	const local = "/opt/io-nodejs/node_modules/@on-the-ground/io-nodejs/bridge.mjs";
	try {
		return await import("@on-the-ground/io-nodejs"); // the project's own dependency
	} catch {
		if (existsSync(local)) return import(pathToFileURL(local).href); // this image's reference copy
		throw new Error("install @on-the-ground/io-nodejs");
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const port = Number(process.env.PORT ?? 3000);
	await start(port);
	console.log(`orders example listening on http://localhost:${port}`);
}
