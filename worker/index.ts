// Cloudflare Worker entry. Static files (the built app, engine, intro video) are served by Workers
// static assets; only /api/* and the full engine download reach this code (see wrangler.jsonc).
import { env, waitUntil } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import { createServer } from "node:http";
import { createApp } from "../server/app";
import { D1Store } from "./d1-store";
import { Guard } from "./guard";

export { Guard };

const store = new D1Store(env.DB);
const guard = (name: string) => env.GUARD.get(env.GUARD.idFromName(name));

// Not a shared promise: a Worker request can't wait on I/O that another request started.
let tablesExist = false;
async function ready() {
  if (tablesExist) return;
  await store.init();
  tablesExist = true;
}

const app = createApp({
  store,
  storage: "d1",
  ready,
  allow: (bucket, ip) => guard(`ip:${ip}`).allow(bucket),
  hashPassword: (pw, ip) => guard(`ip:${ip}`).hash(pw),
  checkPassword: (pw, stored, ip) => guard(`ip:${ip}`).check(pw, stored),
  clientIp: (req) => String(req.headers["cf-connecting-ip"] ?? "unknown"),
  refillPuzzles: (target) => guard("lichess").refill(target),
  background: (p) => waitUntil(p.catch((e) => console.error(e))),
});
const PORT = 8787; // only a routing key inside the Worker
createServer(app).listen(PORT);

const FULL_ENGINE = "/engine/stockfish-19-single.wasm";

/** The full engine is over the 25 MiB limit for one static file, so the build cuts it up (scripts/split-engine.mjs). */
async function fullEngine(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  const asset = (path: string) => env.ASSETS.fetch(new URL(path, request.url));
  const info = await asset(`${FULL_ENGINE}.json`);
  if (!info.ok || !info.headers.get("content-type")?.includes("json")) return new Response("Engine not found", { status: 404 });
  const { size, parts, etag } = (await info.json()) as { size: number; parts: number; etag: string };
  const headers = { "Content-Type": "application/wasm", "Cache-Control": "public, max-age=604800", ETag: etag };
  if (request.headers.get("if-none-match")?.includes(etag)) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") return new Response(null, { headers: { ...headers, "Content-Length": String(size) } });

  const { readable, writable } = new FixedLengthStream(size);
  waitUntil(
    (async () => {
      try {
        for (let i = 0; i < parts; i++) {
          const part = await asset(`${FULL_ENGINE}.${i}`);
          if (!part.ok || !part.body) throw new Error(`engine part ${i}: ${part.status}`);
          await part.body.pipeTo(writable, { preventClose: true });
        }
        await writable.close();
      } catch (e) {
        await writable.abort(e).catch(() => undefined); // also lands here when the visitor leaves
      }
    })(),
  );
  return new Response(readable, { headers });
}

export default {
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === FULL_ENGINE) return fullEngine(request);
    if (pathname.startsWith("/api/")) return handleAsNodeRequest(PORT, request);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
