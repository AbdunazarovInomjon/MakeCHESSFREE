// Puzzles: an adaptive puzzle trainer.
// Puzzles come from two places and are kept in the database so the pool grows:
//  - Lichess's free puzzle API (CC0 puzzle database), fetched in small batches as needed;
//  - positions from games reviewed in Rookwise where the player missed a winning shot.
// Signed-in users get a stored rating (seeded from their game Elo); guests keep theirs in the browser.
import { createHash } from "node:crypto";
import type { Express, Request, Response } from "express";
import { Chess } from "chess.js";
import type { KeyMistake, GameSummaryRec } from "../src/lib/profile";
import {
  DIFFICULTIES,
  DEFAULT_RATING,
  clampRating,
  startingRating,
  targetRating,
  updateRating,
  type Difficulty,
} from "../src/lib/puzzleRating";
import type { Deps } from "./app";
import type { Puzzle, PuzzlePool, PuzzleStats, Store, User } from "./db";

const LICHESS = process.env.LICHESS_API ?? "https://lichess.org";

const sha = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);

// ---------------- Lichess ----------------

interface LichessPuzzle {
  game: { id: string; pgn: string };
  puzzle: { id: string; rating: number; solution: string[]; themes?: string[]; initialPly?: number };
}

/** Turn a Lichess API puzzle into ours: the position the solver faces, plus the move that led there. */
export function fromLichess(p: LichessPuzzle): Puzzle | null {
  try {
    const sans = p.game.pgn.split(/\s+/).filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
    const sol = p.puzzle.solution;
    if (!sol?.length) return null;
    const c = new Chess();
    for (const san of sans) c.move(san.replace(/^\d+\.+/, ""));
    // The PGN normally ends with the opponent's move that sets the puzzle up. Be tolerant if it
    // stops one move short or long.
    const legal = (g: Chess) => {
      try {
        const t = new Chess(g.fen());
        for (const u of sol) t.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
        return true;
      } catch {
        return false;
      }
    };
    if (!legal(c)) {
      c.undo();
      if (!legal(c)) return null;
    }
    const last = c.history({ verbose: true }).at(-1);
    return {
      id: `li-${p.puzzle.id}`,
      fen: c.fen(),
      last_move: last ? last.from + last.to : null,
      moves: sol.join(" "),
      rating: clampRating(p.puzzle.rating),
      themes: (p.puzzle.themes ?? []).join(" "),
      source: "lichess",
      owner: null,
      game_url: `https://lichess.org/training/${p.puzzle.id}`,
    };
  } catch {
    return null;
  }
}

/** Lichess picks puzzle difficulty relative to 1500 for anonymous requests. */
function lichessDifficulty(target: number) {
  const buckets: [string, number][] = [
    ["easiest", 900],
    ["easier", 1200],
    ["normal", 1500],
    ["harder", 1800],
    ["hardest", 2100],
  ];
  return buckets.reduce((a, b) => (Math.abs(b[1] - target) < Math.abs(a[1] - target) ? b : a))[0];
}

let inflight: Promise<number> | null = null;
let pausedUntil = 0;

async function getJson(url: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (process.env.LICHESS_TOKEN) headers.Authorization = `Bearer ${process.env.LICHESS_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  if (res.status === 429) {
    pausedUntil = Date.now() + 60_000; // Lichess asks clients to wait a minute after a 429
    throw new Error("lichess rate limit");
  }
  if (!res.ok) throw new Error(`lichess ${res.status}`);
  return res.json();
}

/** Fetch a few Lichess puzzles near `target` into the store. One request at a time. Returns how many were added. */
export function refillFromLichess(store: Store, target: number): Promise<number> {
  if (inflight) return inflight;
  if (Date.now() < pausedUntil) return Promise.resolve(0);
  const diff = lichessDifficulty(target);
  inflight = (async () => {
    let raw: LichessPuzzle[] = [];
    try {
      const b = (await getJson(`${LICHESS}/api/puzzle/batch/mix?nb=20&difficulty=${diff}`)) as { puzzles?: LichessPuzzle[] };
      raw = b.puzzles ?? [];
    } catch (e) {
      if (Date.now() < pausedUntil) throw e;
    }
    if (!raw.length) raw = [(await getJson(`${LICHESS}/api/puzzle/next?difficulty=${diff}`)) as LichessPuzzle];
    const list = raw.map(fromLichess).filter((p): p is Puzzle => !!p);
    await store.addPuzzles(list);
    return list.length;
  })()
    .catch((e) => {
      console.warn("Lichess puzzle fetch failed:", e instanceof Error ? e.message : e);
      return 0;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

// ---------------- puzzles from reviewed games ----------------

/** A missed winning shot from a reviewed game becomes a one-move puzzle. */
export function puzzlesFromGame(summary: GameSummaryRec, ownerId: string): Puzzle[] {
  const out: Puzzle[] = [];
  for (const m of summary.mistakes ?? []) {
    if (!isPuzzleMistake(m)) continue;
    try {
      const c = new Chess(m.fen);
      const mv = c.move(m.best!);
      const base = summary.myElo ?? DEFAULT_RATING;
      out.push({
        id: `g-${sha(`${ownerId}|${m.fen}|${mv.lan}`)}`,
        fen: m.fen,
        last_move: null,
        moves: mv.lan,
        rating: clampRating(base + (m.kind === "missed-mate" ? 0 : 100) + Math.min(150, m.loss * 3)),
        themes: m.kind === "missed-mate" ? "mate fromGame" : "missedTactic fromGame",
        source: "games",
        owner: ownerId,
        game_url: null,
      });
    } catch {
      /* skip positions chess.js rejects */
    }
  }
  return out;
}
function isPuzzleMistake(m: KeyMistake) {
  return !!m.best && (m.kind === "missed-tactic" || m.kind === "missed-mate") && m.loss >= 10;
}

// ---------------- routes ----------------

type CurrentUser = (req: Request) => Promise<User | null>;

const POOLS = new Set(["mixed", "lichess", "games", "mine"]);
const isDifficulty = (d: string): d is Difficulty => DIFFICULTIES.some((x) => x.id === d);

async function statsFor(store: Store, user: User): Promise<PuzzleStats & { seededFrom: number | null }> {
  const s = await store.puzzleStats(user.id);
  if (s) return { ...s, seededFrom: null };
  const elo = await store.userElo(user.id);
  return { user_id: user.id, rating: startingRating(elo), games: 0, wins: 0, streak: 0, best_streak: 0, seededFrom: elo };
}

function publicPuzzle(p: Puzzle) {
  return {
    id: p.id,
    fen: p.fen,
    lastMove: p.last_move,
    moves: p.moves.split(" "),
    rating: p.rating,
    themes: p.themes ? p.themes.split(" ") : [],
    source: p.source,
    url: p.game_url,
  };
}

export function registerPuzzleRoutes(app: Express, { store, ready, refillPuzzles, background }: Deps, currentUser: CurrentUser) {
  const fail = (res: Response, e: unknown) => {
    console.error(e);
    if (!res.headersSent) res.status(500).json({ error: "Server error. Please try again." });
  };

  // Next puzzle. Guests send their rating and recent results; signed-in users' come from the database.
  app.get("/api/puzzles/next", async (req, res) => {
    try {
      await ready();
      const user = await currentUser(req);
      const q = req.query as Record<string, string | undefined>;
      const difficulty = isDifficulty(q.difficulty ?? "") ? (q.difficulty as Difficulty) : "normal";
      const poolReq = POOLS.has(q.pool ?? "") ? q.pool! : "mixed";
      if (poolReq === "mine" && !user) return void res.status(401).json({ error: "Sign in to train on positions from your own games." });
      const exclude = String(q.exclude ?? "").split(",").filter((x) => /^[\w-]{1,40}$/.test(x)).slice(0, 50);
      let rating: number;
      let recent: boolean[];
      if (user) {
        rating = (await statsFor(store, user)).rating;
        recent = (await store.attempts(user.id, 5)).map((a) => a.solved);
      } else {
        rating = clampRating(Number(q.rating) || DEFAULT_RATING);
        recent = String(q.recent ?? "").slice(0, 5).split("").map((c) => c === "1");
      }
      const target = targetRating(rating, difficulty, recent, Number(q.fixed) || undefined);

      // Mixed: mostly Lichess, sometimes a position from real Rookwise games (yours first when signed in).
      let pools: PuzzlePool[];
      if (poolReq === "mixed") {
        const roll = Math.random();
        pools = roll < 0.15 && user ? ["mine", "lichess", "games"] : roll < 0.3 ? ["games", "lichess"] : ["lichess", "games"];
      } else pools = [poolReq as PuzzlePool];

      const base = { userId: user?.id ?? null, exclude };
      const tryPick = async (width: number) => {
        for (const pool of pools) {
          const p = await store.pickPuzzle({ ...base, pool, min: target - width, max: target + width });
          if (p) return p;
        }
        return null;
      };
      let p = await tryPick(100);
      if (!p && pools.includes("lichess")) {
        await refillPuzzles(target);
        p = await tryPick(150);
      }
      p ??= (await tryPick(300)) ?? (await tryPick(700)) ?? (await tryPick(2000));
      if (!p && !pools.includes("lichess") && poolReq === "mixed") p = await store.pickPuzzle({ ...base, pool: "any", min: 0, max: 4000 });
      // A small pool: rather repeat a puzzle skipped earlier in this session than show nothing.
      if (!p && exclude.length) {
        for (const pool of pools) {
          p = await store.pickPuzzle({ ...base, exclude: [], pool, min: 0, max: 4000 });
          if (p) break;
        }
      }
      if (!p) {
        const msg =
          poolReq === "mine"
            ? "No puzzles from your games yet. Review some of your games: every missed winning shot becomes a puzzle here."
            : poolReq === "games"
              ? "No puzzles from reviewed games near this rating yet. Try Mixed or Lichess."
              : "Couldn't load a puzzle right now (Lichess may be busy). Try again in a moment.";
        return void res.status(404).json({ error: msg });
      }
      // Keep a little stock near this rating for the next request.
      if (pools.includes("lichess")) {
        background(
          store.countPuzzles({ userId: base.userId, pool: "lichess", min: target - 150, max: target + 150 }).then((n) => {
            if (n < 5) return refillPuzzles(target);
          }),
        );
      }
      res.json({ puzzle: publicPuzzle(p), target, rating: Math.round(rating) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/puzzles/stats", async (req, res) => {
    try {
      await ready();
      const user = await currentUser(req);
      if (!user) return void res.status(401).json({ error: "Please sign in." });
      const s = await statsFor(store, user);
      const history = await store.attempts(user.id, 30);
      res.json({ stats: { ...s, rating: Math.round(s.rating) }, history });
    } catch (e) {
      fail(res, e);
    }
  });

  // Set your puzzle rating by hand (or back to your game Elo with { rating: null }).
  app.put("/api/puzzles/stats", async (req, res) => {
    try {
      await ready();
      const user = await currentUser(req);
      if (!user) return void res.status(401).json({ error: "Please sign in." });
      const s = await statsFor(store, user);
      const want = req.body?.rating;
      const rating = want === null ? startingRating(await store.userElo(user.id)) : clampRating(Number(want));
      if (!Number.isFinite(rating)) return void res.status(400).json({ error: "Enter a rating between 400 and 3000." });
      const { seededFrom: _s, ...rest } = s;
      await store.setPuzzleStats({ ...rest, rating });
      res.json({ stats: { ...rest, rating } });
    } catch (e) {
      fail(res, e);
    }
  });

  // Report a result. Only the first try at each puzzle changes the rating.
  app.post("/api/puzzles/:id/result", async (req, res) => {
    try {
      await ready();
      const user = await currentUser(req);
      if (!user) return void res.status(401).json({ error: "Please sign in." });
      const p = await store.puzzle(String(req.params.id));
      if (!p) return void res.status(404).json({ error: "Puzzle not found." });
      const solved = req.body?.solved === true;
      const { seededFrom: _s, ...s } = await statsFor(store, user);
      const before = s.rating;
      const after = updateRating(before, p.rating, solved, s.games);
      const fresh = await store.addAttempt(user.id, { puzzle_id: p.id, solved, rating_after: after, puzzle_rating: p.rating });
      if (!fresh) return void res.json({ rated: false, stats: { ...s, rating: Math.round(before) }, delta: 0 });
      const streak = solved ? s.streak + 1 : 0;
      const next: PuzzleStats = {
        ...s,
        rating: after,
        games: s.games + 1,
        wins: s.wins + (solved ? 1 : 0),
        streak,
        best_streak: Math.max(s.best_streak, streak),
      };
      await store.setPuzzleStats(next);
      res.json({ rated: true, stats: { ...next, rating: Math.round(after) }, delta: Math.round(after) - Math.round(before) });
    } catch (e) {
      fail(res, e);
    }
  });
}
