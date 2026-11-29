// Small API server: proxies AI-teacher requests to the Claude API so the
// API key never reaches the browser. In production it also serves the built app.
import Anthropic from "@anthropic-ai/sdk";
import express from "express";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Minimal .env loader (avoids an extra dependency).
const envPath = join(root, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const MODEL = process.env.TEACHER_MODEL || "claude-opus-5-5";
const EFFORT = (process.env.TEACHER_EFFORT || "medium") as "low" | "medium" | "high";
const PORT = Number(process.env.PORT || 8787);

const SYSTEM = `You are Coach Rook, a warm, sharp chess teacher inside the Rookwise game-review app.
The student shows you positions from their own games together with Stockfish engine data.

How to teach:
- Explain in plain language a club player understands. Name concrete squares, pieces and ideas (threats, weak squares, pins, forks, king safety, pawn structure, piece activity).
- Trust the engine data you are given for evaluations and best moves. Never invent engine numbers or claim a line is forced unless the data supports it. If you are unsure about a tactic, say so.
- Say WHY the played move was good or bad, what the better move achieves, and one takeaway the student can reuse in future games.
- Keep answers short: about 80-160 words unless the student asks for more. Use short paragraphs or a few bullet points. Use **bold** sparingly for key moves.
- Write moves in standard algebraic notation (e.g. Nf3, exd5, O-O).
- Be encouraging but honest.`;

type Msg = { role: "user" | "assistant"; content: string };

const app = express();
app.set("trust proxy", 1); // behind Render/other hosting proxies, so req.ip is the visitor
app.use(express.json({ limit: "200kb" }));

// Simple per-visitor rate limit for the AI teacher, so a public site can't run up the API bill.
const LIMIT = Number(process.env.TEACHER_RATE_LIMIT || 30); // requests per window
const WINDOW_MS = 60 * 60 * 1000;
const hits = new Map<string, number[]>();
function allowTeacher(ip: string): boolean {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= LIMIT) {
    hits.set(ip, list);
    return false;
  }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return true;
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, teacher: Boolean(process.env.ANTHROPIC_API_KEY), model: MODEL });
});

app.post("/api/teacher", async (req, res) => {
  if (!process.env.ANTHROPIC_API_KEY) {
    res.status(503).type("text/plain").send("The AI teacher needs an ANTHROPIC_API_KEY. Add it to the .env file and restart the server.");
    return;
  }
  if (!allowTeacher(req.ip ?? "unknown")) {
    res.status(429).type("text/plain").send("You've asked the coach a lot this hour. Please try again a bit later.");
    return;
  }
  const raw = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const messages: Msg[] = raw
    .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-20)
    .map((m: any) => ({ role: m.role, content: String(m.content).slice(0, 12000) }));
  if (!messages.length || messages[messages.length - 1].role !== "user") {
    res.status(400).type("text/plain").send("Send at least one user message.");
    return;
  }

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");

  const client = new Anthropic();
  let aborted = false;
  res.on("close", () => {
    aborted = true;
  });

  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 8000,
      system: SYSTEM,
      messages,
      output_config: { effort: EFFORT },
      // If a safety classifier declines, let the API retry on a suitable fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    stream.on("text", (t) => {
      if (!aborted) res.write(t);
    });
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal" && !aborted) {
      res.write("\n\n(The teacher couldn't answer that one. Try rephrasing your question.)");
    }
    res.end();
  } catch (err) {
    console.error("teacher error:", err);
    const msg =
      err instanceof Anthropic.AuthenticationError
        ? "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in .env."
        : err instanceof Anthropic.RateLimitError
          ? "The AI teacher is rate-limited right now. Try again in a moment."
          : err instanceof Anthropic.APIError
            ? `The AI teacher hit an API error (${err.status ?? "network"}).`
            : "The AI teacher hit an unexpected error.";
    if (!res.headersSent) res.status(502).type("text/plain").send(msg);
    else {
      res.write(`\n\n${msg}`);
      res.end();
    }
  }
});

if (process.env.NODE_ENV === "production") {
  const dist = join(root, "dist");
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(dist, "index.html")));
}

app.listen(PORT, () => {
  console.log(`Rookwise API on http://localhost:${PORT} (teacher model ${MODEL}${process.env.ANTHROPIC_API_KEY ? "" : ", no API key set"})`);
});
