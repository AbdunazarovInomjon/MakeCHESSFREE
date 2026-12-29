// Runs the API on plain Node: local development, or any Node host. In production it also serves the
// built app. The public site runs on Cloudflare instead, see worker/index.ts.
import express from "express";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { aiModel, aiProvider } from "./ai";
import { createApp } from "./app";
import { createStore } from "./db";
import { countHit, type Bucket } from "./limits";
import { checkPassword, hashPassword } from "./passwords";
import { refillFromLichess } from "./puzzles";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Minimal .env loader (avoids an extra dependency).
const envPath = join(root, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const PORT = Number(process.env.PORT || 8787);

const { store, kind } = createStore(root);
const storeReady = store.init().then(
  () => console.log(`Storage: ${kind}`),
  (e) => {
    console.error("Database init failed:", e);
    throw e;
  },
);

const hits = new Map<string, number[]>();
async function allow(bucket: Bucket, ip: string) {
  const key = `${bucket}|${ip}`;
  const r = countHit(hits.get(key) ?? [], bucket);
  hits.set(key, r.hits);
  if (hits.size > 5000) for (const [k, v] of hits) if (Date.now() - (v.at(-1) ?? 0) > 60 * 60 * 1000) hits.delete(k);
  return r.ok;
}

const app = createApp({
  store,
  storage: kind,
  ready: () => storeReady,
  allow,
  hashPassword,
  checkPassword,
  clientIp: (req) => req.ip ?? "unknown",
  refillPuzzles: (target) => refillFromLichess(store, target),
  background: (p) => void p.catch((e) => console.error(e)),
});
app.set("trust proxy", 1); // behind a hosting proxy, so req.ip is the visitor

if (process.env.NODE_ENV === "production") {
  const dist = join(root, "dist");
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(dist, "index.html")));
}

app.listen(PORT, () => {
  console.log(`Rookwise API on http://localhost:${PORT} (coach: ${aiProvider() ? `${aiProvider()} ${aiModel()}` : "no AI key set"})`);
});
