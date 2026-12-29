import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import Board, { type Arrow } from "./Board";
import { api, type AppUser, type PuzzleData } from "../lib/api";
import { Engine, negate, winPercent } from "../lib/engine";
import { sounds } from "../lib/sounds";
import {
  DIFFICULTIES,
  DEFAULT_RATING,
  MAX_RATING,
  MIN_RATING,
  clampRating,
  updateRating,
  type Difficulty,
} from "../lib/puzzleRating";
import type { Classification } from "../lib/review";

type Pool = "mixed" | "lichess" | "games" | "mine";
const POOLS: { id: Pool; label: string; hint: string; needsUser?: boolean }[] = [
  { id: "mixed", label: "Mixed", hint: "Mostly Lichess puzzles, sometimes positions from real games reviewed here." },
  { id: "lichess", label: "Lichess", hint: "Puzzles from the free Lichess puzzle database." },
  { id: "games", label: "Real games", hint: "Winning shots that players missed in games reviewed on Rookwise." },
  { id: "mine", label: "My mistakes", hint: "Winning shots you missed in your own reviewed games.", needsUser: true },
];

interface Settings {
  difficulty: Difficulty;
  fixed: number;
  pool: Pool;
}
interface Attempt {
  id: string;
  solved: boolean;
  rating: number; // your rating after
  puzzle: number;
}
interface GuestStats {
  rating: number;
  games: number;
  wins: number;
  streak: number;
  best: number;
  history: Attempt[]; // newest first
}
type Status = "loading" | "error" | "solving" | "checking" | "wrong" | "solved" | "shown";

const SETTINGS_KEY = "rookwise.puzzleSettings";
const GUEST_KEY = "rookwise.puzzleGuest";
function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? { ...d, ...(JSON.parse(v) as T) } : d;
  } catch {
    return d;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

const THEME_NAMES: Record<string, string> = {
  mateIn1: "Mate in 1",
  mateIn2: "Mate in 2",
  mateIn3: "Mate in 3",
  mateIn4: "Mate in 4",
  mateIn5: "Mate in 5",
  oneMove: "One move",
  fromGame: "From a real game",
  missedTactic: "Missed tactic",
  crushing: "Crushing",
  advantage: "Advantage",
};
const themeName = (t: string) => THEME_NAMES[t] ?? t.replace(/([a-z])([A-Z0-9])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
const HIDDEN_THEMES = new Set(["short", "long", "veryLong", "master", "masterVsMaster", "superGM"]);
const PIECE_NAMES: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

const sq = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4) });

function playSound(c: Chess, m: { captured?: string; san: string; promotion?: string; flags: string }) {
  if (c.isCheckmate()) sounds.mate();
  else if (c.inCheck()) sounds.check();
  else if (m.promotion) sounds.promote();
  else if (m.flags.includes("k") || m.flags.includes("q")) sounds.castle();
  else if (m.captured) sounds.capture();
  else sounds.move();
}

export default function Puzzles({
  user,
  theme,
  pieceSet,
  onAnalyze,
}: {
  user: AppUser | null | undefined;
  theme: string;
  pieceSet: string;
  onAnalyze: (fen: string, orientation: "w" | "b") => void;
}) {
  const [settings, setSettings] = useState<Settings>(() => load(SETTINGS_KEY, { difficulty: "normal", fixed: 1500, pool: "mixed" }));
  const [guest, setGuest] = useState<GuestStats>(() => load(GUEST_KEY, { rating: DEFAULT_RATING, games: 0, wins: 0, streak: 0, best: 0, history: [] }));
  const [server, setServer] = useState<{ rating: number; games: number; wins: number; streak: number; best: number; history: Attempt[]; seededFrom: number | null } | null>(null);
  const [puzzle, setPuzzle] = useState<PuzzleData | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [fen, setFen] = useState("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1");
  const [step, setStep] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState("");
  const [lastMove, setLastMove] = useState<{ from: string; to: string } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [badge, setBadge] = useState<{ square: string; classification: Classification } | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const [editRating, setEditRating] = useState<string | null>(null);
  const failed = useRef(false);
  const reported = useRef(false);
  const seen = useRef<string[]>([]);
  const timers = useRef<number[]>([]);
  const engine = useRef<Engine | null>(null);
  const puzzleRef = useRef<PuzzleData | null>(null);
  puzzleRef.current = puzzle;
  const guestRef = useRef(guest);
  guestRef.current = guest;
  const [fixedDraft, setFixedDraft] = useState(settings.fixed);

  const signedIn = !!user;
  useEffect(() => save(SETTINGS_KEY, settings), [settings]);
  useEffect(() => save(GUEST_KEY, guest), [guest]);
  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      engine.current?.destroy();
    },
    [],
  );
  const later = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  const stats = signedIn ? server : { ...guest, seededFrom: null };
  const history = stats?.history ?? [];

  const loadStats = useCallback(async () => {
    if (!user) return;
    try {
      const r = await api.puzzleStats();
      setServer({
        rating: r.stats.rating,
        games: r.stats.games,
        wins: r.stats.wins,
        streak: r.stats.streak,
        best: r.stats.best_streak,
        seededFrom: r.stats.seededFrom ?? null,
        history: r.history.map((a) => ({ id: a.puzzle_id, solved: a.solved, rating: Math.round(a.rating_after), puzzle: a.puzzle_rating })),
      });
    } catch {
      setServer(null);
    }
  }, [user]);
  useEffect(() => void loadStats(), [loadStats]);

  const next = useCallback(async () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    engine.current?.stop();
    setStatus("loading");
    setError("");
    setHint(null);
    setBadge(null);
    setDelta(null);
    failed.current = false;
    reported.current = false;
    try {
      const q: Record<string, string> = { difficulty: settings.difficulty, pool: settings.pool, exclude: seen.current.slice(-50).join(",") };
      if (settings.difficulty === "custom") q.fixed = String(settings.fixed);
      if (!user) {
        const g = guestRef.current;
        q.rating = String(Math.round(g.rating));
        q.recent = g.history.slice(0, 5).map((a) => (a.solved ? "1" : "0")).join("");
      }
      const r = await api.nextPuzzle(q);
      const p = r.puzzle;
      seen.current.push(p.id);
      setPuzzle(p);
      setTarget(r.target);
      setFen(p.fen);
      setStep(0);
      setLastMove(p.lastMove ? sq(p.lastMove) : null);
      setStatus("solving");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, [settings, user]);

  // First puzzle, and a fresh one whenever the settings or the signed-in user change.
  useEffect(() => {
    if (user === undefined) return;
    void next();
  }, [next, user]);

  async function report(solved: boolean) {
    const p = puzzleRef.current;
    if (!p || reported.current) return;
    reported.current = true;
    if (user) {
      try {
        const r = await api.puzzleResult(p.id, solved);
        if (r.rated) setDelta(r.delta);
        void loadStats();
      } catch {
        /* rating will catch up next time */
      }
      return;
    }
    const g = guestRef.current;
    if (g.history.some((a) => a.id === p.id)) return; // only the first try is rated
    const after = updateRating(g.rating, p.rating, solved, g.games);
    const streak = solved ? g.streak + 1 : 0;
    setDelta(Math.round(after) - Math.round(g.rating));
    setGuest({
      rating: after,
      games: g.games + 1,
      wins: g.wins + (solved ? 1 : 0),
      streak,
      best: Math.max(g.best, streak),
      history: [{ id: p.id, solved, rating: Math.round(after), puzzle: p.rating }, ...g.history].slice(0, 30),
    });
  }

  function fail() {
    if (!failed.current) {
      failed.current = true;
      void report(false);
    }
  }

  /** Play solution move `i` (the opponent's reply or a shown move) on `from`. */
  function playAt(from: string, i: number, p: PuzzleData) {
    const c = new Chess(from);
    const m = c.move({ ...sq(p.moves[i]), promotion: p.moves[i][4] });
    playSound(c, m);
    setFen(c.fen());
    setLastMove({ from: m.from, to: m.to });
    setStep(i + 1);
    return c.fen();
  }

  function accept(c: Chess, m: ReturnType<Chess["move"]>, p: PuzzleData) {
    playSound(c, m);
    setFen(c.fen());
    setLastMove({ from: m.from, to: m.to });
    setBadge({ square: m.to, classification: "best" });
    setHint(null);
    const done = step + 1 >= p.moves.length || c.isCheckmate();
    setStep(step + 1);
    if (done) {
      setStatus("solved");
      if (!failed.current) void report(true);
      return;
    }
    setStatus("solving");
    const after = c.fen();
    later(() => {
      if (puzzleRef.current !== p) return;
      setBadge(null);
      playAt(after, step + 1, p);
    }, 450);
  }

  function reject(c: Chess, m: ReturnType<Chess["move"]>, before: string) {
    playSound(c, m);
    setFen(c.fen());
    setLastMove({ from: m.from, to: m.to });
    setBadge({ square: m.to, classification: "mistake" });
    setStatus("wrong");
    fail();
    later(() => {
      setFen(before);
      setBadge(null);
      setLastMove(null);
    }, 700);
  }

  function onMove(from: string, to: string, promotion?: string) {
    const p = puzzle;
    if (!p || !(status === "solving" || status === "wrong")) return false;
    const want = p.moves[step];
    if (!want) return false;
    const before = fen;
    const c = new Chess(before);
    let m: ReturnType<Chess["move"]>;
    try {
      m = c.move({ from, to, promotion: promotion ?? "q" });
    } catch {
      return false;
    }
    const uci = m.from + m.to + (m.promotion ?? "");
    if (uci === want || (want.length === 4 && m.from + m.to === want) || c.isCheckmate()) {
      accept(c, m, p);
      return true;
    }
    // One-move puzzles from real games: another move that wins just as well also counts.
    if (p.source === "games" && p.moves.length === 1) {
      setFen(c.fen());
      setLastMove({ from: m.from, to: m.to });
      setStatus("checking");
      void (async () => {
        engine.current ??= new Engine("lite");
        const best = new Chess(before);
        best.move({ ...sq(want), promotion: want[4] });
        const [mine, ref] = [await engine.current.analyze(c.fen(), { depth: 14 }), await engine.current.analyze(best.fen(), { depth: 14 })];
        if (puzzleRef.current !== p) return;
        const w = (r: typeof mine) => (r.lines[0] ? winPercent(negate(r.lines[0].score)) : 50);
        if (w(mine) >= 70 && w(mine) >= w(ref) - 6) accept(c, m, p);
        else reject(c, m, before);
      })();
      return true;
    }
    reject(c, m, before);
    return true;
  }

  function showHint() {
    if (!puzzle || !(status === "solving" || status === "wrong")) return;
    fail();
    const from = puzzle.moves[step].slice(0, 2);
    setHint(from);
  }

  function showSolution() {
    const p = puzzle;
    if (!p || status === "solved" || status === "shown" || status === "loading") return;
    fail();
    setStatus("shown");
    setHint(null);
    setBadge(null);
    let f = fen;
    // Undo a wrong move still on the board.
    if (status === "wrong" || status === "checking") f = replayTo(p, step);
    setFen(f);
    for (let i = step, n = 0; i < p.moves.length; i++, n++) {
      const idx = i;
      later(() => {
        if (puzzleRef.current !== p) return;
        f = playAt(f, idx, p);
      }, 500 + n * 650);
    }
  }

  function retry() {
    const p = puzzle;
    if (!p) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setFen(p.fen);
    setStep(0);
    setLastMove(p.lastMove ? sq(p.lastMove) : null);
    setHint(null);
    setBadge(null);
    setStatus("solving");
  }

  const orientation: "w" | "b" = puzzle?.fen.split(" ")[1] === "b" ? "b" : "w";
  const toMove = orientation === "w" ? "White" : "Black";
  const arrows: Arrow[] = [];
  const hintPiece = useMemo(() => {
    if (!hint) return null;
    const piece = new Chess(fen).get(hint as never);
    return piece ? PIECE_NAMES[piece.type] : null;
  }, [hint, fen]);

  const rating = stats ? Math.round(stats.rating) : null;
  const solvedPct = stats && stats.games ? Math.round((stats.wins / stats.games) * 100) : null;

  async function saveRating(v: number | null) {
    setEditRating(null);
    if (user) {
      try {
        await api.setPuzzleRating(v);
        await loadStats();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } else {
      setGuest((g) => ({ ...g, rating: clampRating(v ?? DEFAULT_RATING) }));
    }
  }

  const message = (() => {
    switch (status) {
      case "loading":
        return { cls: "", text: "Finding a puzzle for you…" };
      case "error":
        return { cls: "bad", text: error };
      case "checking":
        return { cls: "", text: "Checking your move with Stockfish…" };
      case "wrong":
        return { cls: "bad", text: "That's not it. Try again, or ask for a hint." };
      case "solved":
        return { cls: "good", text: failed.current ? "Solved, with some help. Next one?" : "Correct! Puzzle solved." };
      case "shown":
        return { cls: "", text: "Here is the solution." };
      default:
        return {
          cls: "",
          text: step === 0 ? `${toMove} to move. Find the best move.` : "Good. Keep going: find the next move.",
        };
    }
  })();

  return (
    <div className="page puzzles-page">
      <div className="puzzles-layout">
        <section className="puzzle-board">
          <div className="board-row">
            <Board
              fen={fen}
              orientation={orientation}
              lastMove={hint ? { from: hint, to: hint } : lastMove}
              arrows={arrows}
              badge={badge}
              onMove={status === "solving" || status === "wrong" ? onMove : undefined}
              theme={theme}
              pieceSet={pieceSet}
            />
          </div>
        </section>

        <aside className="card puzzle-panel">
          <div className="puzzle-head">
            <div>
              <span className="muted small">Your puzzle rating</span>
              <div className="puzzle-rating">
                {rating ?? "…"}
                {delta !== null && delta !== 0 && <span className={`delta ${delta > 0 ? "up" : "down"}`}>{delta > 0 ? `+${delta}` : delta}</span>}
              </div>
            </div>
            {puzzle && (
              <div className="puzzle-meta">
                <span className="muted small">Puzzle</span>
                <b>{status === "solved" || status === "shown" || failed.current ? puzzle.rating : "?"}</b>
              </div>
            )}
          </div>

          <p className={`puzzle-msg ${message.cls}`} role="status" aria-live="polite">
            <span className={`turn-dot ${orientation}`} aria-hidden="true" />
            {message.text}
          </p>
          {hintPiece && status !== "solved" && <p className="muted small">Hint: move your {hintPiece} (highlighted).</p>}

          <div className="puzzle-actions">
            {status === "solved" || status === "shown" || status === "error" ? (
              <button className="primary" onClick={() => void next()}>
                Next puzzle
              </button>
            ) : (
              <>
                <button onClick={showHint} disabled={status !== "solving" && status !== "wrong"}>
                  Hint
                </button>
                <button onClick={showSolution} disabled={status === "loading"}>
                  Solution
                </button>
                <button className="ghost" onClick={() => void next()} disabled={status === "loading"}>
                  Skip
                </button>
              </>
            )}
            {(status === "solved" || status === "shown") && (
              <button onClick={retry} title="Play it again (unrated)">
                Retry
              </button>
            )}
            {puzzle && (status === "solved" || status === "shown") && (
              <button className="ghost" onClick={() => onAnalyze(puzzle.fen, orientation)}>
                Analyze
              </button>
            )}
          </div>

          {puzzle && (status === "solved" || status === "shown") && (
            <div className="puzzle-themes">
              {puzzle.themes
                .filter((t) => !HIDDEN_THEMES.has(t))
                .map((t) => (
                  <span key={t} className="chip">
                    {themeName(t)}
                  </span>
                ))}
              {puzzle.url && (
                <a href={puzzle.url} target="_blank" rel="noreferrer" className="muted small">
                  View on Lichess
                </a>
              )}
            </div>
          )}

          {history.length > 0 && (
            <div className="puzzle-history" aria-label="Recent puzzles">
              {history
                .slice(0, 20)
                .reverse()
                .map((a, i) => (
                  <span key={`${a.id}-${i}`} className={`hdot ${a.solved ? "ok" : "no"}`} title={`${a.solved ? "Solved" : "Missed"} · puzzle ${a.puzzle} · you ${a.rating}`} />
                ))}
            </div>
          )}
          {stats && stats.games > 0 && (
            <div className="puzzle-stats muted small">
              <span>{stats.games} played</span>
              <span>{solvedPct}% solved</span>
              <span>Streak {stats.streak}</span>
              <span>Best {stats.best}</span>
            </div>
          )}

          <div className="puzzle-settings">
            <label>
              <span>Difficulty</span>
              <select value={settings.difficulty} onChange={(e) => setSettings((s) => ({ ...s, difficulty: e.target.value as Difficulty }))}>
                {DIFFICULTIES.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id === "normal" ? "Normal (adaptive)" : d.label}
                  </option>
                ))}
              </select>
            </label>
            {settings.difficulty === "custom" && (
              <label>
                <span>Puzzle rating: {fixedDraft}</span>
                <input
                  type="range"
                  min={600}
                  max={2800}
                  step={50}
                  value={fixedDraft}
                  onChange={(e) => setFixedDraft(Number(e.target.value))}
                  onPointerUp={() => setSettings((s) => ({ ...s, fixed: fixedDraft }))}
                  onKeyUp={() => setSettings((s) => ({ ...s, fixed: fixedDraft }))}
                  onBlur={() => setSettings((s) => (s.fixed === fixedDraft ? s : { ...s, fixed: fixedDraft }))}
                />
              </label>
            )}
            <label>
              <span>Puzzles from</span>
              <select value={settings.pool} onChange={(e) => setSettings((s) => ({ ...s, pool: e.target.value as Pool }))}>
                {POOLS.filter((p) => !p.needsUser || signedIn).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted small">
              {POOLS.find((p) => p.id === settings.pool)?.hint}{" "}
              {settings.difficulty !== "custom" && target !== null && `Now serving puzzles around ${target}.`}
            </p>

            {editRating === null ? (
              <p className="muted small">
                {signedIn
                  ? stats?.seededFrom
                    ? `Your rating starts from your game Elo (${stats.seededFrom}).`
                    : stats && stats.games === 0
                      ? "Review some of your games and your rating will start from your Elo."
                      : ""
                  : "Playing as a guest: your rating is kept in this browser. Sign in to save it and train on your own mistakes."}{" "}
                <button className="link-btn" onClick={() => setEditRating(String(rating ?? DEFAULT_RATING))}>
                  Set my rating
                </button>
              </p>
            ) : (
              <form
                className="rating-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = Number(editRating);
                  if (v >= MIN_RATING && v <= MAX_RATING) void saveRating(v);
                }}
              >
                <input type="number" min={MIN_RATING} max={MAX_RATING} value={editRating} onChange={(e) => setEditRating(e.target.value)} aria-label="Puzzle rating" />
                <button type="submit" className="primary">
                  Save
                </button>
                {signedIn && (
                  <button type="button" onClick={() => void saveRating(null)}>
                    Use my Elo
                  </button>
                )}
                <button type="button" className="ghost" onClick={() => setEditRating(null)}>
                  Cancel
                </button>
              </form>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Position after the first `n` solution moves. */
function replayTo(p: PuzzleData, n: number) {
  const c = new Chess(p.fen);
  for (let i = 0; i < n; i++) c.move({ ...sq(p.moves[i]), promotion: p.moves[i][4] });
  return c.fen();
}
