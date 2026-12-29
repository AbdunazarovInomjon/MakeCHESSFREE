// Cloudflare refuses static files over 25 MiB, and the full Stockfish network is about 95 MB. Cut it
// into parts after the build; the Worker streams them back as one file (worker/index.ts).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PART = 20 * 1024 * 1024;
const file = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "engine", "stockfish-19-single.wasm");
if (!existsSync(file)) throw new Error(`${file} is missing. Run "npm run build" first.`);
const data = readFileSync(file);
const parts = Math.ceil(data.length / PART);
for (let i = 0; i < parts; i++) writeFileSync(`${file}.${i}`, data.subarray(i * PART, (i + 1) * PART));
const etag = `"${createHash("sha256").update(data).digest("hex").slice(0, 32)}"`;
writeFileSync(`${file}.json`, JSON.stringify({ size: data.length, parts, etag }));
rmSync(file);
console.log(`Full engine split into ${parts} parts`);
