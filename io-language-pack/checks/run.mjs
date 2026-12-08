#!/usr/bin/env node
// io-pack-check: run every claim in checks/cases.mjs against the installed
// io-nodejs bridge and its WASM runtime, and report which claims still hold.
//
// Usage:
//   io-pack-check                 # all cases
//   io-pack-check C-ACTOR-EXC     # only ids starting with this prefix
//   io-pack-check --json          # machine-readable output
//
// Environment:
//   IO_WASM          optional path to a compatible WASM (default: bundled)
//   IO_NODEJS_HOME   dir holding node_modules/@on-the-ground/io-nodejs
//                    (default /opt/io-nodejs; falls back to normal resolution)
//
// Exit code: 0 if every case passed, 1 if any failed, 2 if nothing could run
// (no case id starts with the given prefix, or the runtime is missing).

import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { cases } from "./cases.mjs";

const WASM = process.env.IO_WASM;
const HOME = process.env.IO_NODEJS_HOME ?? "/opt/io-nodejs";
const TIMEOUT_MS = Number(process.env.IO_PACK_CHECK_TIMEOUT_MS ?? 8000);

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const prefix = args.find((a) => !a.startsWith("--"));
const writeReport = process.stdout.write.bind(process.stdout);
if (asJson) process.stdout.write = process.stderr.write.bind(process.stderr);

async function importBridge() {
	const local = join(HOME, "node_modules/@on-the-ground/io-nodejs/bridge.mjs");
	if (existsSync(local)) return import(pathToFileURL(local).href);
	return import("@on-the-ground/io-nodejs");
}

function withTimeout(promise, ms) {
	let timer;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`TIMEOUT after ${ms} ms`)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function runCase(bridge, c) {
	// Pools the case loads itself (env.load) are disposed with the case's pool.
	const pools = [];
	const load = async (options) => {
		const pool = await bridge.IoPool.load({ ...options, wasm: WASM });
		pools.push(pool);
		return pool;
	};
	try {
		const pool = await load("loadOptions" in c ? c.loadOptions : { workers: 1 });
		const observed = await withTimeout(c.run(pool, { bridge, wasm: WASM, load }), c.timeoutMs ?? TIMEOUT_MS);
		const verdict = c.expect(observed);
		return { ok: verdict === true, observed, note: verdict === true ? "" : String(verdict) };
	} catch (e) {
		if (c.expectError) {
			const verdict = c.expectError(e);
			return { ok: verdict === true, observed: `throws: ${e.message}`, note: verdict === true ? "" : String(verdict) };
		}
		return { ok: false, observed: `throws: ${e.message}`, note: "unexpected error" };
	} finally {
		await Promise.all(pools.map(pool => pool.dispose()));
	}
}

async function main() {
	if (WASM && !existsSync(WASM)) {
		console.error(`io_browser.wasm not found at ${WASM} (set IO_WASM)`);
		process.exit(2);
	}
	const selected = cases.filter((c) => !prefix || c.id.startsWith(prefix));
	if (selected.length === 0) {
		// A typo in a check id must not read as "all claims hold".
		console.error(`io-pack-check: no check id starts with "${prefix}" (ids are listed in ${new URL("./cases.mjs", import.meta.url).pathname})`);
		process.exit(2);
	}
	const bridge = await importBridge();
	if (typeof bridge.IoPool?.load !== "function") {
		console.error("io-pack-check: the installed @on-the-ground/io-nodejs has no IoPool (needs 1.2.0 or newer)");
		process.exit(2);
	}
	const results = [];
	for (const c of selected) {
		const r = await runCase(bridge, c);
		results.push({ id: c.id, claim: c.claim, ...r });
		if (!asJson) {
			const shown = typeof r.observed === "string" ? r.observed : JSON.stringify(r.observed);
			console.log(`${r.ok ? "PASS" : "FAIL"}  ${c.id}  ${c.claim}`);
			if (!r.ok) console.log(`      observed: ${shown}${r.note ? `  (${r.note})` : ""}`);
		}
	}
	const failed = results.filter((r) => !r.ok).length;
	if (asJson) writeReport(JSON.stringify({ wasm: WASM ?? "bundled @iolanguage/io", results }, null, 2) + "\n");
	else console.log(`\n${results.length - failed}/${results.length} claims hold on this runtime.`);
	process.exitCode = failed ? 1 : 0;
}

main().catch((e) => {
	console.error(e);
	process.exit(2);
});
