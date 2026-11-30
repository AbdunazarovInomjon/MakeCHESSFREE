import { Engine, negate, winPercent, type EngineResult, type Score } from "./engine";
import { gameStatus, legalCount, material, playUci, pvToSan, type GameData } from "./game";

export type Classification =
  | "brilliant"
  | "book"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder"
  | "forced";

export const CLASS_INFO: Record<Classification, { label: string; symbol: string; color: string }> = {
  brilliant: { label: "Brilliant", symbol: "!!", color: "#2ec4b6" },
  book: { label: "Book", symbol: "📖", color: "#c8b48a" },
  great: { label: "Great", symbol: "!", color: "#4a8fe0" },
  best: { label: "Best", symbol: "★", color: "#48b26b" },
  excellent: { label: "Excellent", symbol: "✓", color: "#86c79a" },
  good: { label: "Good", symbol: "•", color: "#a3b8a0" },
  forced: { label: "Forced", symbol: "□", color: "#a39680" },
  inaccuracy: { label: "Inaccuracy", symbol: "?!", color: "#e6c04a" },
  mistake: { label: "Mistake", symbol: "?", color: "#e8893a" },
  miss: { label: "Miss", symbol: "✕", color: "#cf6a86" },
  blunder: { label: "Blunder", symbol: "??", color: "#cf2f3e" },
};

export const CLASS_ORDER: Classification[] = [
  "brilliant",
  "book",
  "great",
  "best",
  "excellent",
  "good",
  "forced",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

export interface PositionEval {
  /** Score from White's point of view. */
  score: Score;
  bestMove: string | null;
  bestSan: string | null;
  pvSan: string[];
  /** Second-best line score, side-to-move perspective (used for "only move" detection). */
  second: Score | null;
  pv: string[];
}

export interface MoveReview {
  classification: Classification;
  /** Win-% lost by this move, 0-100, from the mover's perspective. */
  loss: number;
  accuracy: number;
  /** White-perspective win % after the move. */
  whiteWinAfter: number;
  bestSan: string | null;
  bestUci: string | null;
  bestPvSan: string[];
  sacrifice: boolean;
}

export interface GameReview {
  positions: PositionEval[]; // length = moves + 1
  moves: MoveReview[];
  accuracy: { w: number; b: number };
  counts: { w: Record<Classification, number>; b: Record<Classification, number> };
  depth: number;
}

function whiteScore(fen: string, r: EngineResult): Score {
  const st = gameStatus(fen);
  if (st.mate) return st.turn === "w" ? { type: "mate", value: -0.5 } : { type: "mate", value: 0.5 };
  if (st.draw) return { type: "cp", value: 0 };
  const s = r.lines[0]?.score ?? { type: "cp", value: 0 };
  return st.turn === "w" ? s : negate(s);
}

export async function reviewGame(
  engine: Engine,
  game: GameData,
  opts: { depth: number; onProgress?: (done: number, total: number) => void; signal?: { cancelled: boolean } },
): Promise<GameReview | null> {
  const fens = [game.startFen, ...game.moves.map((m) => m.after)];
  const positions: PositionEval[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (opts.signal?.cancelled) return null;
    const fen = fens[i];
    const st = gameStatus(fen);
    let res: EngineResult = { fen, depth: 0, lines: [], bestMove: null };
    if (!st.over) res = await engine.analyze(fen, { depth: opts.depth, multipv: 2 });
    const best = res.lines[0];
    positions.push({
      score: whiteScore(fen, res),
      bestMove: best?.pv[0] ?? res.bestMove,
      bestSan: best ? (pvToSan(fen, best.pv, 1)[0] ?? null) : null,
      pvSan: best ? pvToSan(fen, best.pv, 8) : [],
      pv: best?.pv ?? [],
      second: res.lines[1]?.score ?? null,
    });
    opts.onProgress?.(i + 1, fens.length);
  }

  const moves: MoveReview[] = [];
  for (let i = 0; i < game.moves.length; i++) {
    moves.push(
      classifyMove(game.moves[i], positions[i], positions[i + 1], {
        prev: moves[i - 1]?.classification,
        bookAllowed: i < 10 && moves.every((x) => x.classification === "book"),
      }),
    );
  }

  const empty = () => Object.fromEntries(CLASS_ORDER.map((c) => [c, 0])) as Record<Classification, number>;
  const counts = { w: empty(), b: empty() };
  const accs: { w: number[]; b: number[] } = { w: [], b: [] };
  moves.forEach((r, i) => {
    const c = game.moves[i].color;
    counts[c][r.classification]++;
    accs[c].push(r.accuracy);
  });
  const avg = (xs: number[]) => {
    if (!xs.length) return 0;
    // Blend arithmetic and harmonic means so a few big errors weigh more.
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const harm = xs.length / xs.reduce((a, b) => a + 1 / Math.max(b, 5), 0);
    return (mean + harm) / 2;
  };
  return { positions, moves, accuracy: { w: avg(accs.w), b: avg(accs.b) }, counts, depth: opts.depth };
}

type PosLite = Pick<PositionEval, "score" | "bestMove" | "bestSan" | "pvSan" | "second" | "pv">;

/** Classify one move from the engine evaluations of the positions before and after it. */
export function classifyMove(
  m: { color: "w" | "b"; uci: string; before: string; after: string },
  before: PosLite,
  after: PosLite,
  opts: { prev?: Classification; bookAllowed?: boolean } = {},
): MoveReview {
  const sign = m.color === "w" ? 1 : -1;
  const toMover = (s: Score) => (sign === 1 ? s : negate(s));
  const wBefore = winPercent(toMover(before.score));
  const wAfter = winPercent(toMover(after.score));
  const isBest = before.bestMove === m.uci;
  const loss = isBest ? 0 : Math.max(0, wBefore - wAfter);
  const accuracy = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));

  // Sacrifice: after the opponent's best replies, the mover is down material compared to before.
  const matBefore = material(m.before) * sign;
  const followFen = playUci(m.after, after.pv.slice(0, 3));
  const matFollow = material(followFen) * sign;
  const matNow = material(m.after) * sign;
  const sacrifice = matFollow <= matBefore - 2 && matNow <= matBefore && !gameStatus(m.after).mate;

  const secondW = before.second ? winPercent(before.second) : null;
  let cls: Classification;
  if (legalCount(m.before) === 1) cls = "forced";
  // Opening theory: early moves that keep the balance (a heuristic; there is no opening database).
  else if (opts.bookAllowed && loss < 1.5 && Math.abs(wBefore - 50) < 15) cls = "book";
  else if (loss <= 2 && sacrifice && wAfter >= 50 && (wBefore < 97 || toMover(after.score).type === "mate")) cls = "brilliant";
  else if (isBest && secondW !== null && wBefore - secondW >= 15 && secondW < 80 && wAfter >= 40) cls = "great";
  else if (isBest) cls = "best";
  else if (loss < 2) cls = "excellent";
  else if (loss < 5) cls = "good";
  else if (loss < 10) cls = "inaccuracy";
  else {
    const opponentErred = opts.prev === "mistake" || opts.prev === "blunder";
    if (opponentErred && wBefore >= 60 && wAfter >= 35) cls = "miss";
    else if (loss < 20) cls = "mistake";
    else cls = "blunder";
  }
  return {
    classification: cls,
    loss,
    accuracy,
    whiteWinAfter: winPercent(after.score),
    bestSan: before.bestSan,
    bestUci: before.bestMove,
    bestPvSan: before.pvSan,
    sacrifice,
  };
}

/** Turn a raw engine result into a position evaluation (White's point of view). */
export function positionFromResult(fen: string, res: EngineResult): PositionEval {
  const best = res.lines[0];
  return {
    score: whiteScore(fen, res),
    bestMove: best?.pv[0] ?? res.bestMove,
    bestSan: best ? (pvToSan(fen, best.pv, 1)[0] ?? null) : null,
    pvSan: best ? pvToSan(fen, best.pv, 8) : [],
    pv: best?.pv ?? [],
    second: res.lines[1]?.score ?? null,
  };
}
