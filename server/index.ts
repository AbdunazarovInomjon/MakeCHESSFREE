// Small API server: proxies AI-teacher requests to Gemini or Claude so the
// API key never reaches the browser. In production it also serves the built app.
import { AiError, aiModel, aiProvider, streamText } from "./ai";
import express, { type Request, type Response } from "express";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProfile, quickAdvice, type GameSummaryRec } from "../src/lib/profile";
import { createStore, type User } from "./db";
import { moveFacts, pickPrinciples, PRINCIPLES } from "./strategy";
import { puzzlesFromGame, registerPuzzleRoutes } from "./puzzles";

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

const SYSTEM = `You are Coach Rook, a warm, sharp chess teacher inside the Rookwise game-review app.
The student shows you positions from their own games together with Stockfish engine data.

How to teach:
- Explain in plain language a club player understands. Name concrete squares, pieces and ideas (threats, weak squares, pins, forks, king safety, pawn structure, piece activity).
- Trust the engine data you are given for evaluations and best moves. Never invent engine numbers or claim a line is forced unless the data supports it. If you are unsure about a tactic, say so.
- Say WHY the played move was good or bad, what the better move achieves, and one takeaway the student can reuse in future games.
- Keep answers short: about 80-160 words unless the student asks for more. Use short paragraphs or a few bullet points. Use **bold** sparingly for key moves.
- Write moves in standard algebraic notation (e.g. Nf3, exd5, O-O).
- Be encouraging but honest.
- Ground your advice in classic chess principles. When one of the principles below fits, use it and credit its author briefly (e.g. "as Capablanca taught").

Classic principles (paraphrased from public-domain books):
${PRINCIPLES.map((p) => `- ${p.text} (${p.source})`).join("\n")}`;

const NOTE_SYSTEM = `You are Coach Rook, a chess coach inside the Rookwise game-review app. For one move, write a very short note for a club player.

Write exactly 4 lines, no heading, no intro, in this format:
**What it does:** <one sentence: the idea or threat behind the move, naming squares and pieces>
**Gained:** <one sentence: what the mover gets (material, tempo, space, king safety, initiative, a better square), or "Nothing much." >
**Lost:** <one sentence: what it gives up or allows (material, weak squares, time, a missed better move), or "Nothing." >
**Tip:** <one sentence: the better move if there was one, or a reusable principle; credit the classic author when you use one of the principles provided>

Rules:
- Each line at most about 22 words. Plain words, standard algebraic notation (Nf3, exd5, O-O).
- Trust the engine and material facts you are given. Never invent evaluations or claim things the data doesn't support. Don't repeat raw numbers like "+0.35" unless it helps.
- Talk to the student as "you" if they made the move, otherwise name the side (White/Black).`;
type Msg = { role: "user" | "assistant"; content: string };

const NO_KEY = "The AI coach needs GEMINI_API_KEY (or ANTHROPIC_API_KEY) set on the server.";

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
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true, teacher: Boolean(aiProvider()), provider: aiProvider(), model: aiModel(), storage: storeKind });
});

// ---------------- accounts, saved chess usernames, reports ----------------
const { store, kind: storeKind } = createStore(root);
const storeReady = store.init().then(
  () => console.log(`Storage: ${storeKind}`),
  (e) => {
    console.error("Database init failed:", e);
    throw e;
  },
);
const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}
async function checkPassword(pw: string, stored: string) {
  const [, salt, key] = stored.split("$");
  if (!salt || !key) return false;
  const got = await scrypt(pw, Buffer.from(salt, "hex"), 64);
  const want = Buffer.from(key, "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}
const COOKIE = "rw_session";
function cookieToken(req: Request) {
  const m = (req.headers.cookie ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]+)`));
  return m?.[1] ?? null;
}
function setSession(res: Response, token: string | null) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    token
      ? `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 86400}${secure}`
      : `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`,
  );
}
async function currentUser(req: Request): Promise<User | null> {
  const t = cookieToken(req);
  if (!t) return null;
  await storeReady;
  return store.sessionUser(t);
}
const publicUser = (u: User) => ({ id: u.id, email: u.email, name: u.name });

// Rate limit sign-up/login attempts per IP.
const authHits = new Map<string, number[]>();
function allowAuth(ip: string) {
  const now = Date.now();
  const list = (authHits.get(ip) ?? []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  authHits.set(ip, list);
  return list.length <= 20;
}

/** Wrap async route handlers: auth check + error reporting. */
function authed(fn: (req: Request, res: Response, user: User) => Promise<void>) {
  return async (req: Request, res: Response) => {
    try {
      const user = await currentUser(req);
      if (!user) {
        res.status(401).json({ error: "Please sign in." });
        return;
      }
      await fn(req, res, user);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ error: "Server error. Please try again." });
    }
  };
}

app.post("/api/auth/signup", async (req, res) => {
  try {
    if (!allowAuth(req.ip ?? "?")) return void res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const name = String(req.body?.name ?? "").trim().slice(0, 60) || email.split("@")[0];
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return void res.status(400).json({ error: "Enter a valid email address." });
    if (password.length < 8 || password.length > 200) return void res.status(400).json({ error: "Use a password of at least 8 characters." });
    await storeReady;
    if (await store.userByEmail(email)) return void res.status(409).json({ error: "An account with that email already exists. Sign in instead." });
    const user = await store.createUser(email, name, await hashPassword(password));
    setSession(res, await store.createSession(user.id));
    res.json({ user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Couldn't create the account. Please try again." });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    if (!allowAuth(req.ip ?? "?")) return void res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    await storeReady;
    const user = await store.userByEmail(email);
    if (!user || !(await checkPassword(password, user.password_hash))) return void res.status(401).json({ error: "Wrong email or password." });
    setSession(res, await store.createSession(user.id));
    res.json({ user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "Couldn't sign in. Please try again." });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  const t = cookieToken(req);
  if (t) await storeReady.then(() => store.deleteSession(t)).catch(() => undefined);
  setSession(res, null);
  res.json({ ok: true });
});

app.get("/api/me", async (req, res) => {
  try {
    const user = await currentUser(req);
    res.json({ user: user ? publicUser(user) : null, storage: storeKind });
  } catch {
    res.json({ user: null, storage: storeKind, error: "storage unavailable" });
  }
});

const SOURCES = new Set(["chesscom", "lichess", "pgn"]);
app.get("/api/accounts", authed(async (_req, res, user) => {
  res.json({ accounts: await store.listAccounts(user.id) });
}));
app.post("/api/accounts", authed(async (req, res, user) => {
  const source = String(req.body?.source ?? "");
  let username = String(req.body?.username ?? "").trim();
  if (!SOURCES.has(source)) return void res.status(400).json({ error: "Pick Chess.com, Lichess or PGN." });
  if (source !== "pgn") username = username.toLowerCase();
  if (!/^[\w.\- ]{2,40}$/.test(username)) return void res.status(400).json({ error: "Enter a valid username (2-40 letters, digits, - or _)." });
  if ((await store.listAccounts(user.id)).length >= 20) return void res.status(400).json({ error: "You can save up to 20 accounts." });
  res.json({ account: await store.addAccount(user.id, source as "chesscom", username) });
}));
app.delete("/api/accounts/:id", authed(async (req, res, user) => {
  await store.deleteAccount(user.id, String(req.params.id));
  res.json({ ok: true });
}));
app.get("/api/accounts/:id/analyses", authed(async (req, res, user) => {
  const acc = await store.account(user.id, String(req.params.id));
  if (!acc) return void res.status(404).json({ error: "Account not found." });
  const list = await store.listAnalyses(user.id, acc.id);
  res.json({ account: acc, analyses: list.map((a) => a.summary), report: await store.report(acc.id) });
}));
app.post("/api/accounts/:id/analyses", authed(async (req, res, user) => {
  const acc = await store.account(user.id, String(req.params.id));
  if (!acc) return void res.status(404).json({ error: "Account not found." });
  const s = req.body?.summary as GameSummaryRec | undefined;
  if (!s || s.v !== 1 || typeof s.key !== "string" || JSON.stringify(s).length > 20000) return void res.status(400).json({ error: "Bad summary." });
  await store.saveAnalysis(user.id, acc.id, s.key.slice(0, 200), s);
  // Missed winning shots from this game become puzzles.
  await store.addPuzzles(puzzlesFromGame(s, user.id)).catch((e) => console.warn("game puzzles:", e));
  res.json({ ok: true });
}));

const REPORT_SYSTEM = `You are Coach Rook, a chess coach inside the Rookwise app. You write a personal improvement report for one player, based only on statistics that Stockfish produced from their analysed games.
Write in Markdown with these sections: "## Overview", "## Tactics", "## Strategy and phases", "## Openings", "## Your training plan".
- Be specific: refer to the numbers, openings and example mistakes you are given (with move numbers and the better move).
- Don't invent games, moves or numbers that are not in the data. If the sample is small (under 5 games), say the picture is preliminary.
- The training plan has 4-6 concrete weekly actions (e.g. "15 minutes of fork and pin puzzles a day", "learn the main plans of the Caro-Kann Advance").
- Address the player as "you". Encouraging but honest. About 350-550 words.`;

app.post("/api/accounts/:id/report", authed(async (req, res, user) => {
  const acc = await store.account(user.id, String(req.params.id));
  if (!acc) return void res.status(404).json({ error: "Account not found." });
  if (!aiProvider()) return void res.status(503).type("text/plain").send(`${NO_KEY} The statistics above still work without it.`);
  if (!allowTeacher(req.ip ?? "unknown")) return void res.status(429).type("text/plain").send("You've asked the coach a lot this hour. Please try again a bit later.");
  const summaries = (await store.listAnalyses(user.id, acc.id)).map((a) => a.summary as GameSummaryRec);
  if (!summaries.length) return void res.status(400).type("text/plain").send("Analyse at least one game of this account first.");
  const p = buildProfile(summaries);
  const data = {
    player: acc.username,
    site: acc.source,
    profile: { ...p, worstMistakes: p.worstMistakes.map(({ fen: _f, ...m }) => m) },
    ruleBasedHints: quickAdvice(p),
    recentGames: summaries.slice(0, 15).map((g) => ({ opponent: g.opponent, color: g.color === "w" ? "White" : "Black", outcome: g.outcome, opening: g.opening, accuracy: Math.round(g.accuracy), myElo: g.myElo, oppElo: g.oppElo })),
  };
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  let aborted = false;
  res.on("close", () => (aborted = true));
  let text = "";
  try {
    text = await streamText(
      {
        system: REPORT_SYSTEM,
        maxTokens: 6000,
        messages: [{ role: "user", content: `Here is my data as JSON (accuracy values are 0-100; per100 means per 100 of my moves; phases give my move accuracy in each phase).\n\n${JSON.stringify(data)}\n\nWrite my report.` }],
      },
      (t) => {
        if (!aborted) res.write(t);
      },
    );
    if (text.trim()) await store.saveReport(acc.id, text, summaries.length);
    res.end();
  } catch (err) {
    console.error("report error:", err);
    const msg = err instanceof AiError ? err.message : "The coach couldn't write the report right now. Try again in a moment.";
    if (!res.headersSent) res.status(502).type("text/plain").send(msg);
    else {
      res.write(`\n\n${msg}`);
      res.end();
    }
  }
}));

app.post("/api/teacher", async (req, res) => {
  if (!aiProvider()) {
    res.status(503).type("text/plain").send(NO_KEY);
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

  const ctrl = new AbortController();
  res.on("close", () => ctrl.abort());

  try {
    const text = await streamText({ system: SYSTEM, messages, maxTokens: 8000, signal: ctrl.signal }, (t) => {
      if (!ctrl.signal.aborted) res.write(t);
    });
    if (!text.trim() && !ctrl.signal.aborted) res.write("(The coach had no answer. Try rephrasing your question.)");
    res.end();
  } catch (err) {
    if (ctrl.signal.aborted) return;
    console.error("teacher error:", err);
    const msg = err instanceof AiError ? err.message : "The AI teacher hit an unexpected error.";
    if (!res.headersSent) res.status(502).type("text/plain").send(msg);
    else {
      res.write(`\n\n${msg}`);
      res.end();
    }
  }
});

// ---- Per-move coach notes (short, 4 lines) ----
const NOTE_LIMIT = Number(process.env.COACH_NOTE_RATE_LIMIT || 150);
const noteHits = new Map<string, number[]>();
function allowNote(ip: string): boolean {
  const now = Date.now();
  const list = (noteHits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= NOTE_LIMIT) return void noteHits.set(ip, list), false;
  list.push(now);
  noteHits.set(ip, list);
  if (noteHits.size > 5000) for (const [k, v] of noteHits) if (!v.some((t) => now - t < WINDOW_MS)) noteHits.delete(k);
  return true;
}
const noteCache = new Map<string, string>();
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const strList = (v: unknown, n = 10) => (Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, n).map((x) => String(x).slice(0, 8)) : []);

app.post("/api/coach-note", async (req, res) => {
  if (!aiProvider()) return void res.status(503).type("text/plain").send(NO_KEY);
  const b = req.body ?? {};
  const fen = str(b.fen, 120);
  const uci = str(b.uci, 5);
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci) || fen.split(" ").length < 4) return void res.status(400).type("text/plain").send("Bad move.");
  const classification = str(b.classification, 20);
  const facts = moveFacts(fen, uci, { classification, sacrifice: b.sacrifice === true, pvAfter: strList(b.pvAfterUci, 8) });
  if (!facts) return void res.status(400).type("text/plain").send("Illegal move.");
  const student = b.student === "w" || b.student === "b" ? b.student : null;
  const bestSan = str(b.bestSan, 10);
  const key = [fen, uci, classification, bestSan, student ?? ""].join("|");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no");
  const hit = noteCache.get(key);
  if (hit) return void res.send(hit);
  if (!allowNote(req.ip ?? "unknown")) return void res.status(429).type("text/plain").send("The coach has written a lot of notes this hour. Try again a bit later.");

  const side = facts.color === "w" ? "White" : "Black";
  const pawns = (n: number) => `${n > 0 ? "+" : ""}${n}`;
  const parts = [
    `Move: ${str(b.moveLabel, 20) || facts.san} played by ${side}${student ? (student === facts.color ? " (the student)" : " (the student's opponent)") : ""}.`,
    str(b.recent, 600) ? `Recent moves: ${str(b.recent, 600)}` : "",
    `Position before the move (FEN): ${fen}`,
    `Game phase: ${facts.phase}.`,
    `Material for ${side} (pawn units, 1/3/3/5/9): ${facts.materialNow ? `this move changes it by ${pawns(facts.materialNow)}; ` : ""}balance after the move ${pawns(facts.balanceAfter)}${facts.balanceAfterLine !== null && facts.balanceAfterLine !== facts.balanceAfter ? `, and ${pawns(facts.balanceAfterLine)} after the engine's expected continuation` : ""}.`,
    str(b.evalBefore, 20) && str(b.evalAfter, 20) ? `Stockfish evaluation (White's view): ${str(b.evalBefore, 20)} before, ${str(b.evalAfter, 20)} after.` : str(b.evalAfter, 20) ? `Stockfish evaluation after the move (White's view): ${str(b.evalAfter, 20)}.` : "",
    classification ? `Rookwise classification: ${classification}${typeof b.loss === "number" ? ` (the mover's winning chances dropped ${Math.max(0, b.loss).toFixed(1)} points)` : ""}.` : "",
    b.sacrifice === true ? "The move sacrifices material." : "",
    bestSan ? `Engine's best move instead: ${bestSan}${strList(b.bestLine).length ? ` (line: ${strList(b.bestLine).join(" ")})` : ""}.` : classification ? "This was the engine's top choice (or as good as it)." : "",
    strList(b.pvAfterSan).length ? `Engine's expected continuation after the move: ${strList(b.pvAfterSan).join(" ")}.` : "",
    b.mate === true ? "The move delivers checkmate." : "",
  ];
  const princ = pickPrinciples(facts);
  if (princ.length) parts.push(`Classic principles that may apply (use at most one, only if it fits):\n${princ.map((p) => `- ${p.text} (${p.source})`).join("\n")}`);
  parts.push("Write the 4-line note.");

  const ctrl = new AbortController();
  res.on("close", () => ctrl.abort());
  try {
    const text = await streamText({ system: NOTE_SYSTEM, messages: [{ role: "user", content: parts.filter(Boolean).join("\n") }], maxTokens: 400, signal: ctrl.signal, fast: true }, (t) => {
      if (!ctrl.signal.aborted) res.write(t);
    });
    if (text.trim()) {
      noteCache.set(key, text);
      if (noteCache.size > 3000) noteCache.delete(noteCache.keys().next().value!);
    } else if (!ctrl.signal.aborted) res.write("(The coach had nothing to say about this move.)");
    res.end();
  } catch (err) {
    if (ctrl.signal.aborted) return;
    console.error("coach-note error:", err);
    const msg = err instanceof AiError ? err.message : "The coach hit an unexpected error.";
    if (!res.headersSent) res.status(502).type("text/plain").send(msg);
    else res.end(`\n${msg}`);
  }
});
registerPuzzleRoutes(app, store, storeReady, currentUser);

if (process.env.NODE_ENV === "production") {
  const dist = join(root, "dist");
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(join(dist, "index.html")));
}

app.listen(PORT, () => {
  console.log(`Rookwise API on http://localhost:${PORT} (coach: ${aiProvider() ? `${aiProvider()} ${aiModel()}` : "no AI key set"})`);
});
