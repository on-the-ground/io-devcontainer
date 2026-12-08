// HTTP adapter for the orders domain (no dependencies besides io-nodejs).
//   node server.mjs            then: curl -s localhost:3000/orders -d '{"sku":"A-1","qty":3}'
// The adapter owns all I/O: it loads stock/prices, asks Io to decide, and
// applies the decision. Io never sees the "database".

import http from "node:http";
import { once } from "node:events";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { join } from "node:path";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { IoPool } = await importBridge();
// The pool start() loads. Passed explicitly in a larger app; module state keeps the example short.
let io;
let starting;
let stopping;

export const IO_OPTIONS = {
	workers: 2,
	ioFiles: [here("./domain/result.io"), here("./domain/orders.io"), here("./domain/fx.io")],
};
const WASM = process.env.IO_WASM;

// Pretend database, owned by the JS side.
const db = { stock: { "A-1": 5, "B-2": 0 }, price: { "A-1": 40, "B-2": 10 } };

export async function callIo(name, args, ms = 5000) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`Io call ${name} timed out`)), ms);
	});
	try {
		const raw = await Promise.race([io.call(name, args), timeout]);
		// Every entry point returns Result JSON. Treat other text as a contract error.
		try {
			return JSON.parse(raw);
		} catch {
			throw new Error(`Io call ${name} returned non-JSON output: ${raw.slice(0, 200)}`);
		}
	} finally {
		clearTimeout(timer);
	}
}

// Read -> decide (Io) -> apply must be atomic per SKU: io.call awaits between the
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

// One server per process: a second start() would replace `io` and leak the first pool.
export async function start(port = 3000) {
	if (io || starting || stopping) throw new Error("The orders example is already started. Await stopIo() first.");
	starting = startServer(port);
	try {
		return await starting;
	} finally {
		starting = undefined;
	}
}

async function startServer(port) {
	const pool = await IoPool.load({ ...IO_OPTIONS, wasm: WASM });
	const cancelled = "The orders example was stopped during startup.";
	try {
		if (stopping) throw new Error(cancelled);
		// Give output from the Io domain a prefix in the application log.
		pool.onOutput(text => console.log(`[io] ${text.trimEnd()}`));
		const server = http.createServer(handleOrder);
		server.listen(port);
		await once(server, "listening");
		if (stopping) {
			const closed = once(server, "close");
			server.close();
			server.closeAllConnections();
			await closed;
			throw new Error(cancelled);
		}
		io = pool;
		const shutdown = () => {
			server.close(async () => {
				await stopIo();
				process.exit(0);
			});
			server.closeAllConnections();
		};
		process.on("SIGTERM", shutdown);
		process.on("SIGINT", shutdown);
		server.once("close", () => {
			process.off("SIGTERM", shutdown);
			process.off("SIGINT", shutdown);
		});
		return server;
	} catch (error) {
		await pool.dispose();
		throw error;
	}
}

/** Stop the Io workers and cancel a startup in progress. Pending calls reject. */
export function stopIo() {
	stopping ??= disposeIo().finally(() => {
		stopping = undefined;
	});
	return stopping;
}

async function disposeIo() {
	// A cancelled startup disposes the pool it loaded before rejecting.
	await starting?.catch(() => {});
	const pool = io;
	io = undefined;
	await pool?.dispose();
}

async function handleOrder(req, res) {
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
	const local = join(process.env.IO_NODEJS_HOME ?? "/opt/io-nodejs", "node_modules/@on-the-ground/io-nodejs/bridge.mjs");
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
