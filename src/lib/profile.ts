// Per-game summaries of a Stockfish review, and an aggregated player profile
// (tactics, strategy, openings) built from many of them. Shared by the browser
// (which computes summaries) and the server (which writes the coach report).
import { negate, winPercent, type Score } from "./engine";
import type { Classification, GameReview } from "./review";

export type Phase = "opening" | "middlegame" | "endgame";
export type Outcome = "win" | "loss" | "draw";

export interface KeyMistake {
  ply: number;
  moveNo: string; // e.g. "14." or "14..."
  san: string;
  best: string | null;
  cls: Classification;
  phase: Phase;
  /** missed-tactic: a winning shot/only move was available; allowed-tactic: walked into material loss; positional otherwise. */
  kind: "missed-tactic" | "allowed-tactic" | "missed-mate" | "positional";
  loss: number;
  fen: string;
}

export interface GameSummaryRec {
  v: 1;
  key: string;
  url?: string;
  date: number;
  white: string;
  black: string;
  color: "w" | "b";
  myElo?: number;
  oppElo?: number;
  opponent: string;
  outcome: Outcome;
  timeClass?: string;
  opening: string;
  eco?: string;
  plies: number;
  accuracy: number;
  oppAccuracy: number;
  counts: Partial<Record<Classification, number>>;
  phases: Record<Phase, { moves: number; acc: number }>;
  quiet: { moves: number; acc: number }; // non-capture, non-check moves
  sharp: { moves: number; acc: number }; // captures, checks and positions with a tactic available
  hadWinning: boolean; // reached >= 85% win chance
  hadLosing: boolean; // fell to <= 15% win chance
  mistakes: KeyMistake[];
}

interface MoveLite {
  san: string;
  uci: string;
  color: "w" | "b";
  before: string;
  after: string;
  captured?: string;
}

const NON_PAWN: Record<string, number> = { q: 9, r: 5, b: 3, n: 3 };
function nonPawnMaterial(fen: string) {
  let s = 0;
  for (const ch of fen.split(" ")[0]) s += NON_PAWN[ch.toLowerCase()] ?? 0;
  return s;
}
export function phaseOf(ply: number, fen: string): Phase {
  if (nonPawnMaterial(fen) <= 26) return "endgame"; // roughly: each side has a rook and a minor or less
  if (ply < 20) return "opening";
  return "middlegame";
}

/** Opening name from PGN headers (Lichess "Opening", Chess.com "ECOUrl"). */
export function openingFromHeaders(h: Record<string, string>): string {
  if (h.Opening && h.Opening !== "?") return h.Opening.split(":")[0].trim() || h.Opening;
  const url = h.ECOUrl || h.EcoUrl;
  if (url) {
    const slug = url.split("/openings/")[1];
    if (slug) {
      const words = decodeURIComponent(slug).split("-");
      // Stop before move lists such as "...-3.Nf3" so similar games group together.
      const out: string[] = [];
      for (const w of words) {
        if (/^\d/.test(w)) break;
        out.push(w);
      }
      const name = out.join(" ").replace(/\s+/g, " ").trim();
      const base = name.split(/ (?:Variation|Attack|Defense|Gambit|Line|System)\b/)[0];
      return (name.length > 40 ? base : name) || "Unknown opening";
    }
  }
  return h.ECO && h.ECO !== "?" ? `ECO ${h.ECO}` : "Unknown opening";
}

export function summarizeGame(
  moves: MoveLite[],
  review: GameReview,
  headers: Record<string, string>,
  color: "w" | "b",
  meta: { key: string; url?: string; date?: number; timeClass?: string },
): GameSummaryRec {
  const sign = color === "w" ? 1 : -1;
  const toMe = (s: Score) => (sign === 1 ? s : negate(s));
  const counts: Partial<Record<Classification, number>> = {};
  const phaseAcc: Record<Phase, number[]> = { opening: [], middlegame: [], endgame: [] };
  const quiet: number[] = [];
  const sharp: number[] = [];
  const mistakes: KeyMistake[] = [];
  let hadWinning = false;
  let hadLosing = false;

  review.positions.forEach((p) => {
    const w = winPercent(toMe(p.score));
    if (w >= 85) hadWinning = true;
    if (w <= 15) hadLosing = true;
  });

  moves.forEach((m, i) => {
    if (m.color !== color) return;
    const r = review.moves[i];
    if (!r) return;
    counts[r.classification] = (counts[r.classification] ?? 0) + 1;
    const phase = phaseOf(i, m.before);
    phaseAcc[phase].push(r.accuracy);
    const before = review.positions[i];
    const wBest = winPercent(toMe(before.score));
    const wSecond = before.second ? winPercent(before.second) : null;
    const tacticAvailable = wSecond !== null && wBest - wSecond >= 15;
    const isSharp = !!m.captured || m.san.includes("+") || tacticAvailable;
    (isSharp ? sharp : quiet).push(r.accuracy);

    if (["inaccuracy", "mistake", "miss", "blunder"].includes(r.classification) && r.loss >= 8) {
      const after = review.positions[i + 1];
      let kind: KeyMistake["kind"] = "positional";
      const beforeMe = toMe(before.score);
      if (beforeMe.type === "mate" && beforeMe.value > 0 && !(toMe(after.score).type === "mate" && toMe(after.score).value > 0)) kind = "missed-mate";
      else if (tacticAvailable && r.bestUci !== m.uci) kind = "missed-tactic";
      else {
        // Did the opponent's best reply win material?
        const reply = after.pvSan[0] ?? "";
        const afterMe = toMe(after.score);
        if (reply.includes("x") || reply.includes("+") || (afterMe.type === "mate" && afterMe.value < 0)) kind = "allowed-tactic";
      }
      const n = m.before.split(" ")[5] ?? "1";
      mistakes.push({
        ply: i + 1,
        moveNo: color === "w" ? `${n}.` : `${n}...`,
        san: m.san,
        best: r.bestSan,
        cls: r.classification,
        phase,
        kind,
        loss: Math.round(r.loss),
        fen: m.before,
      });
    }
  });

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const res = headers.Result;
  const outcome: Outcome = res === "1/2-1/2" ? "draw" : (res === "1-0") === (color === "w") ? "win" : res === "1-0" || res === "0-1" ? "loss" : "draw";
  const myElo = parseInt(headers[color === "w" ? "WhiteElo" : "BlackElo"] ?? "", 10);
  const oppElo = parseInt(headers[color === "w" ? "BlackElo" : "WhiteElo"] ?? "", 10);
  const dateStr = (headers.UTCDate || headers.Date || "").replace(/\./g, "-");
  const date = meta.date || (Date.parse(dateStr) || Date.now());
  return {
    v: 1,
    key: meta.key,
    url: meta.url ?? headers.Link ?? (headers.Site?.startsWith("http") ? headers.Site : undefined),
    date,
    white: headers.White ?? "White",
    black: headers.Black ?? "Black",
    color,
    myElo: myElo > 0 ? myElo : undefined,
    oppElo: oppElo > 0 ? oppElo : undefined,
    opponent: (color === "w" ? headers.Black : headers.White) ?? "?",
    outcome,
    timeClass: meta.timeClass,
    opening: openingFromHeaders(headers),
    eco: headers.ECO && headers.ECO !== "?" ? headers.ECO : undefined,
    plies: moves.length,
    accuracy: color === "w" ? review.accuracy.w : review.accuracy.b,
    oppAccuracy: color === "w" ? review.accuracy.b : review.accuracy.w,
    counts,
    phases: {
      opening: { moves: phaseAcc.opening.length, acc: avg(phaseAcc.opening) },
      middlegame: { moves: phaseAcc.middlegame.length, acc: avg(phaseAcc.middlegame) },
      endgame: { moves: phaseAcc.endgame.length, acc: avg(phaseAcc.endgame) },
    },
    quiet: { moves: quiet.length, acc: avg(quiet) },
    sharp: { moves: sharp.length, acc: avg(sharp) },
    hadWinning,
    hadLosing,
    mistakes: mistakes.sort((a, b) => b.loss - a.loss).slice(0, 6),
  };
}

export interface OpeningStat {
  name: string;
  color: "w" | "b";
  games: number;
  wins: number;
  draws: number;
  losses: number;
  acc: number;
  openingAcc: number;
}

export interface Profile {
  games: number;
  record: { wins: number; draws: number; losses: number };
  byColor: Record<"w" | "b", { games: number; wins: number; draws: number; losses: number; acc: number }>;
  accuracy: number;
  elo?: number;
  phases: Record<Phase, { moves: number; acc: number }>;
  quietAcc: number;
  sharpAcc: number;
  per100: { blunders: number; mistakes: number; inaccuracies: number; brilliant: number; great: number };
  tactics: { missedTactics: number; allowedTactics: number; missedMates: number; positional: number };
  conversion: { winningGames: number; converted: number };
  defense: { losingGames: number; saved: number };
  openings: OpeningStat[];
  worstMistakes: (KeyMistake & { game: string; opening: string })[];
}

export function buildProfile(list: GameSummaryRec[]): Profile {
  const games = list.length;
  const record = { wins: 0, draws: 0, losses: 0 };
  const byColor = {
    w: { games: 0, wins: 0, draws: 0, losses: 0, acc: 0 },
    b: { games: 0, wins: 0, draws: 0, losses: 0, acc: 0 },
  };
  const phaseSum: Record<Phase, { moves: number; sum: number }> = {
    opening: { moves: 0, sum: 0 },
    middlegame: { moves: 0, sum: 0 },
    endgame: { moves: 0, sum: 0 },
  };
  let quietM = 0, quietS = 0, sharpM = 0, sharpS = 0, myMoves = 0, accSum = 0;
  const c = { blunder: 0, mistake: 0, inaccuracy: 0, brilliant: 0, great: 0, miss: 0 };
  const tactics = { missedTactics: 0, allowedTactics: 0, missedMates: 0, positional: 0 };
  const conversion = { winningGames: 0, converted: 0 };
  const defense = { losingGames: 0, saved: 0 };
  const op = new Map<string, OpeningStat & { accSum: number; opSum: number }>();
  const worst: Profile["worstMistakes"] = [];
  const elos: number[] = [];

  for (const g of list) {
    const k = g.outcome === "win" ? "wins" : g.outcome === "loss" ? "losses" : "draws";
    record[k]++;
    byColor[g.color].games++;
    byColor[g.color][k]++;
    byColor[g.color].acc += g.accuracy;
    accSum += g.accuracy;
    if (g.myElo) elos.push(g.myElo);
    for (const p of ["opening", "middlegame", "endgame"] as Phase[]) {
      phaseSum[p].moves += g.phases[p].moves;
      phaseSum[p].sum += g.phases[p].acc * g.phases[p].moves;
    }
    quietM += g.quiet.moves;
    quietS += g.quiet.acc * g.quiet.moves;
    sharpM += g.sharp.moves;
    sharpS += g.sharp.acc * g.sharp.moves;
    myMoves += Math.ceil(g.plies / 2);
    for (const key of Object.keys(c) as (keyof typeof c)[]) c[key] += g.counts[key] ?? 0;
    for (const m of g.mistakes) {
      if (m.kind === "missed-tactic") tactics.missedTactics++;
      else if (m.kind === "allowed-tactic") tactics.allowedTactics++;
      else if (m.kind === "missed-mate") tactics.missedMates++;
      else tactics.positional++;
      worst.push({ ...m, game: `${g.white} vs ${g.black}`, opening: g.opening });
    }
    if (g.hadWinning) {
      conversion.winningGames++;
      if (g.outcome === "win") conversion.converted++;
    }
    if (g.hadLosing) {
      defense.losingGames++;
      if (g.outcome !== "loss") defense.saved++;
    }
    const okey = `${g.color}|${g.opening}`;
    const s = op.get(okey) ?? { name: g.opening, color: g.color, games: 0, wins: 0, draws: 0, losses: 0, acc: 0, openingAcc: 0, accSum: 0, opSum: 0 };
    s.games++;
    s[k]++;
    s.accSum += g.accuracy;
    s.opSum += g.phases.opening.acc;
    op.set(okey, s);
  }

  const per = (n: number) => (myMoves ? Math.round((n / myMoves) * 1000) / 10 : 0);
  for (const col of ["w", "b"] as const) if (byColor[col].games) byColor[col].acc /= byColor[col].games;
  return {
    games,
    record,
    byColor,
    accuracy: games ? accSum / games : 0,
    elo: elos.length ? Math.round(elos.reduce((a, b) => a + b, 0) / elos.length) : undefined,
    phases: {
      opening: { moves: phaseSum.opening.moves, acc: phaseSum.opening.moves ? phaseSum.opening.sum / phaseSum.opening.moves : 0 },
      middlegame: { moves: phaseSum.middlegame.moves, acc: phaseSum.middlegame.moves ? phaseSum.middlegame.sum / phaseSum.middlegame.moves : 0 },
      endgame: { moves: phaseSum.endgame.moves, acc: phaseSum.endgame.moves ? phaseSum.endgame.sum / phaseSum.endgame.moves : 0 },
    },
    quietAcc: quietM ? quietS / quietM : 0,
    sharpAcc: sharpM ? sharpS / sharpM : 0,
    per100: { blunders: per(c.blunder), mistakes: per(c.mistake + c.miss), inaccuracies: per(c.inaccuracy), brilliant: per(c.brilliant), great: per(c.great) },
    tactics,
    conversion,
    defense,
    openings: [...op.values()]
      .map(({ accSum, opSum, ...s }) => ({ ...s, acc: accSum / s.games, openingAcc: opSum / s.games }))
      .sort((a, b) => b.games - a.games),
    worstMistakes: worst.sort((a, b) => b.loss - a.loss).slice(0, 12),
  };
}

/** Plain, rule-based improvement tips; used directly and as input for the AI coach. */
export function quickAdvice(p: Profile): string[] {
  const tips: string[] = [];
  if (!p.games) return tips;
  const t = p.tactics;
  const totalT = t.missedTactics + t.allowedTactics + t.missedMates + t.positional || 1;
  if (p.per100.blunders >= 3) tips.push(`You blunder about ${p.per100.blunders} times per 100 moves. Before every move, check what your opponent's checks, captures and threats are ("blunder check").`);
  if (t.allowedTactics / totalT >= 0.35) tips.push("Most of your big errors let the opponent win material right away. Look at the squares your pieces leave undefended before you move.");
  if ((t.missedTactics + t.missedMates) / totalT >= 0.3) tips.push("You often miss winning shots when they appear. Daily tactics puzzles (forks, pins, discovered attacks, mating patterns) will pay off fastest.");
  if (t.missedMates > 0) tips.push(`You missed ${t.missedMates} forced mate${t.missedMates > 1 ? "s" : ""}. Practise mate-in-2 and mate-in-3 puzzles.`);
  const ph = p.phases;
  const phases = (["opening", "middlegame", "endgame"] as Phase[]).filter((x) => ph[x].moves >= 10);
  if (phases.length >= 2) {
    const worst = phases.reduce((a, b) => (ph[a].acc <= ph[b].acc ? a : b));
    const best = phases.reduce((a, b) => (ph[a].acc >= ph[b].acc ? a : b));
    if (ph[worst].acc < 88 && ph[best].acc - ph[worst].acc >= 4) {
    const advice: Record<Phase, string> = {
      opening: "Your opening is your weakest phase. Learn the main ideas (not just moves) of one opening for White and one defence against 1.e4 and 1.d4.",
      middlegame: "Your middlegame is your weakest phase. Before each move, find the worst-placed piece and the weakest enemy square, and make a short plan.",
      endgame: "Your endgame is your weakest phase. Study king activity, rook endgames (Lucena, Philidor) and basic pawn endings.",
    };
      tips.push(`${advice[worst]} (Accuracy ${ph[worst].acc.toFixed(0)}% there, against ${ph[best].acc.toFixed(0)}% in the ${best}.)`);
    }
  }
  if (p.conversion.winningGames >= 3 && p.conversion.converted / p.conversion.winningGames < 0.7)
    tips.push(`You converted only ${p.conversion.converted} of ${p.conversion.winningGames} winning positions. When ahead, trade pieces, remove counterplay and don't rush.`);
  if (p.defense.losingGames >= 3 && p.defense.saved / p.defense.losingGames < 0.15)
    tips.push("When you get a worse position you rarely save it. Keep pieces on, create threats and look for tricks instead of giving up.");
  if (p.sharpAcc && p.quietAcc && p.quietAcc + 4 < p.sharpAcc) tips.push("You play worse in quiet positions than in sharp ones. Work on planning: pawn breaks, weak squares and improving your pieces.");
  if (p.sharpAcc && p.quietAcc && p.sharpAcc + 4 < p.quietAcc) tips.push("You play worse in sharp, tactical positions. Slow down when captures and checks are on the board and calculate forcing moves first.");
  const badOp = p.openings.filter((o) => o.games >= 3 && o.losses / o.games >= 0.6);
  for (const o of badOp.slice(0, 2)) tips.push(`You lose a lot with the ${o.name} as ${o.color === "w" ? "White" : "Black"} (${o.wins}W ${o.draws}D ${o.losses}L). Review those games or try a different line.`);
  if (!tips.length) tips.push("No single weakness stands out yet. Keep reviewing games and focus on your biggest mistakes below.");
  return tips;
}
