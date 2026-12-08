/**
 * Express adapter (hexagonal architecture — infrastructure layer)
 *
 * Responsibilities:
 *   - HTTP transport (Express)
 *   - Load Io VM and evaluate domain.io at startup
 *   - Delegate business logic to Io via io.call
 *
 * Domain logic lives entirely in domain.io.
 */

import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { IoPool } from "@on-the-ground/io-nodejs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DOMAIN_PATH = join(__dirname, "domain.io");

async function main() {
	// --- Bootstrap Io VM ---
	console.log("Loading the bundled Io VM.");
	const io = await IoPool.load({
		ioFiles: [DOMAIN_PATH],
	});
	console.log("Io VM initialized.");

	// --- Express adapter ---
	const app = express();

	// GET /hello delegates to the Lobby hello method.
	app.get("/hello", (req, res, next) => io.call("hello")
		.then((message) => res.json({ message }))
		.catch(next)
	);

	const server = app.listen(3000, () => {
		console.log("Express listening on http://localhost:3000");
		console.log("Try: curl http://localhost:3000/hello");
	});

	const shutdown = () => {
		server.closeAllConnections();
		server.close(async () => {
			await io.dispose();
			process.exit(0);
		});
	};

	process.on("SIGTERM", shutdown);
	process.on("SIGINT", shutdown);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
