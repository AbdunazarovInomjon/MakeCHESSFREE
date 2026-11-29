// Copies the single-threaded Stockfish builds (lite and full) into public/engine so the
// browser can load it as a Web Worker without cross-origin isolation headers.
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("stockfish/package.json"));
const outDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "engine");
mkdirSync(outDir, { recursive: true });
for (const f of [
  "stockfish-19-lite-single.js",
  "stockfish-19-lite-single.wasm",
  // Full-strength network, offered as an option in the app (large download).
  "stockfish-19-single.js",
  "stockfish-19-single.wasm",
]) {
  copyFileSync(join(pkgDir, "bin", f), join(outDir, f));
}
console.log("Stockfish engine copied to public/engine");
