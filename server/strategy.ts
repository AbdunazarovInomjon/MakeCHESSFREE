// Chess strategy principles for Coach Rook, summarised in our own words from classic
// public-domain chess books (all published before 1929 and freely available, e.g. on
// Project Gutenberg / Internet Archive). Nothing here is quoted; each entry is a short
// paraphrase with a credit so the coach can say where an idea comes from.
//
// Sources:
//  - François-André Danican Philidor, "Analysis of the Game of Chess" (1749)
//  - Wilhelm Steinitz, "The Modern Chess Instructor" (1889)
//  - James Mason, "The Principles of Chess in Theory and Practice" (1894)
//  - Emanuel Lasker, "Common Sense in Chess" (1896)
//  - Edward Lasker, "Chess Strategy" (1915)
//  - José Raúl Capablanca, "Chess Fundamentals" (1921)
import { Chess, type Move } from "chess.js";

export type Phase = "opening" | "middlegame" | "endgame";

export interface Principle {
  id: string;
  text: string;
  source: string;
  phases: Phase[];
  /** Move features this idea is relevant to (see moveFeatures). Empty = general. */
  tags: string[];
}

const ALL: Phase[] = ["opening", "middlegame", "endgame"];

export const PRINCIPLES: Principle[] = [
  // ---- opening ----
  { id: "develop-fast", text: "In the opening, bring out knights and bishops quickly so every piece joins the fight; a lead in development is a real advantage.", source: "Lasker, Common Sense in Chess", phases: ["opening"], tags: ["develop", "pawn", "queen-early", "repeat-piece"] },
  { id: "knights-before-bishops", text: "Develop knights before bishops in most openings: you usually know the knight's best square sooner.", source: "Lasker, Common Sense in Chess", phases: ["opening"], tags: ["develop"] },
  { id: "one-move-each", text: "Avoid moving the same piece twice in the opening unless it wins something or must escape; each tempo spent twice is a tempo the opponent gets for free.", source: "Lasker, Common Sense in Chess", phases: ["opening"], tags: ["repeat-piece"] },
  { id: "few-pawn-moves", text: "Make only the pawn moves needed to free your pieces and claim the centre; extra pawn moves in the opening waste time and leave weaknesses.", source: "Lasker, Common Sense in Chess", phases: ["opening"], tags: ["pawn", "flank-pawn"] },
  { id: "queen-late", text: "Do not bring the queen out early: she can be chased by minor pieces, and each chase gains the opponent a developing tempo.", source: "Edward Lasker, Chess Strategy", phases: ["opening"], tags: ["queen-early"] },
  { id: "centre-pawns", text: "Occupy or control the centre with pawns (e4, d4 / e5, d5); central pawns give your pieces room and cramp the enemy.", source: "Capablanca, Chess Fundamentals", phases: ["opening", "middlegame"], tags: ["centre-pawn", "pawn"] },
  { id: "castle-early", text: "Castle early to bring the king to safety and connect the rooks.", source: "Edward Lasker, Chess Strategy", phases: ["opening", "middlegame"], tags: ["castle", "king-move", "uncastled"] },
  { id: "gambit-tempo", text: "Giving up a pawn in the opening is only worth it if you get rapid development or a strong attack in return.", source: "Lasker, Common Sense in Chess", phases: ["opening"], tags: ["sacrifice", "gambit"] },

  // ---- middlegame ----
  { id: "plan-from-position", text: "Form a plan from the features of the position (weak squares, open files, pawn structure) rather than making aimless moves.", source: "Steinitz, The Modern Chess Instructor", phases: ["middlegame"], tags: [] },
  { id: "accumulate-small", text: "Advantages are built from small pieces: better development, a weak enemy pawn, a strong square. Collect them before attacking.", source: "Steinitz, The Modern Chess Instructor", phases: ["middlegame"], tags: ["quiet"] },
  { id: "attack-when-ahead", text: "Only the side with an advantage has the right to attack; the side that is worse should defend and look for counterplay.", source: "Steinitz, The Modern Chess Instructor", phases: ["middlegame"], tags: ["check", "sacrifice", "attack"] },
  { id: "defend-economically", text: "When defending, use as few pieces as needed and make every defensive move also improve your position.", source: "Steinitz, The Modern Chess Instructor", phases: ["middlegame", "endgame"], tags: ["defend"] },
  { id: "rooks-open-files", text: "Put rooks on open files, and look to reach the seventh rank, where they attack pawns and hem in the king.", source: "Capablanca, Chess Fundamentals", phases: ["middlegame", "endgame"], tags: ["rook-move"] },
  { id: "knight-outpost", text: "A knight planted on a protected square deep in enemy territory, where no pawn can chase it, is often worth more than a rook.", source: "Edward Lasker, Chess Strategy", phases: ["middlegame"], tags: ["knight-move"] },
  { id: "bishop-pair", text: "Two bishops work well together in open positions; give one up for a knight only when you get something concrete.", source: "Edward Lasker, Chess Strategy", phases: ["middlegame", "endgame"], tags: ["bishop-trade"] },
  { id: "pawn-weaknesses", text: "Isolated, doubled and backward pawns are long-term targets; avoid creating them without reason and aim your pieces at the opponent's.", source: "Steinitz, The Modern Chess Instructor", phases: ["middlegame", "endgame"], tags: ["pawn", "pawn-capture"] },
  { id: "king-shelter", text: "Pawns in front of your castled king are its shield; moving them weakens squares that enemy pieces can use.", source: "Mason, The Principles of Chess", phases: ["middlegame"], tags: ["king-pawn"] },
  { id: "pawns-soul", text: "Pawns are the soul of chess: the pawn structure decides where pieces belong and which plans work.", source: "Philidor, Analysis of the Game of Chess", phases: ALL, tags: ["pawn", "pawn-capture"] },
  { id: "check-threats", text: "Before every move look at the opponent's checks, captures and threats, and at your own; most games are lost to a missed tactic.", source: "Capablanca, Chess Fundamentals", phases: ALL, tags: ["mistake", "hanging"] },
  { id: "loose-pieces", text: "Unprotected pieces are targets for forks and double attacks; keep your pieces guarding each other.", source: "Capablanca, Chess Fundamentals", phases: ALL, tags: ["mistake", "hanging", "capture"] },
  { id: "sac-needs-calc", text: "A sacrifice must be backed by concrete calculation or a clear, lasting gain (exposed king, decisive initiative).", source: "Mason, The Principles of Chess", phases: ["middlegame"], tags: ["sacrifice"] },
  { id: "recapture-toward-centre", text: "When recapturing with a pawn, usually capture toward the centre: it strengthens your middle and keeps your pawns together.", source: "Capablanca, Chess Fundamentals", phases: ["opening", "middlegame"], tags: ["pawn-capture"] },

  // ---- trades / material ----
  { id: "trade-when-ahead", text: "When ahead in material, trade pieces (not pawns): the fewer pieces left, the more an extra pawn or piece decides.", source: "Capablanca, Chess Fundamentals", phases: ["middlegame", "endgame"], tags: ["capture", "ahead"] },
  { id: "avoid-trades-behind", text: "When behind in material, avoid trades and keep pieces on to create complications.", source: "Capablanca, Chess Fundamentals", phases: ["middlegame", "endgame"], tags: ["capture", "behind"] },
  { id: "count-material", text: "Basic values: pawn 1, knight 3, bishop 3, rook 5, queen 9. Count before every exchange.", source: "Capablanca, Chess Fundamentals", phases: ALL, tags: ["capture", "sacrifice"] },

  // ---- endgame ----
  { id: "king-active", text: "In the endgame the king is a strong piece: bring it toward the centre and into the fight.", source: "Capablanca, Chess Fundamentals", phases: ["endgame"], tags: ["king-move"] },
  { id: "passed-pawn-push", text: "Passed pawns must be pushed; a passed pawn supported by its king or rook is often decisive.", source: "Capablanca, Chess Fundamentals", phases: ["endgame"], tags: ["pawn", "passed-pawn", "promotion"] },
  { id: "rook-behind-passer", text: "Rooks belong behind passed pawns, your own or the opponent's.", source: "Capablanca, Chess Fundamentals", phases: ["endgame"], tags: ["rook-move", "passed-pawn"] },
  { id: "opposition", text: "In king and pawn endings the opposition (kings facing with one square between) often decides who gets through.", source: "Capablanca, Chess Fundamentals", phases: ["endgame"], tags: ["king-move"] },
  { id: "philidor-defence", text: "With rook against rook and pawn, keep your rook on your third rank until the pawn advances, then check from behind (Philidor's method).", source: "Philidor, Analysis of the Game of Chess", phases: ["endgame"], tags: ["rook-move", "defend"] },
];

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Material balance from White's point of view. */
export function materialOf(fen: string): number {
  let sum = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = VALUES[ch.toLowerCase()];
    if (v === undefined) continue;
    sum += ch === ch.toUpperCase() ? v : -v;
  }
  return sum;
}

function nonPawnMaterial(fen: string): number {
  let sum = 0;
  for (const ch of fen.split(" ")[0]) if ("nbrqNBRQ".includes(ch)) sum += VALUES[ch.toLowerCase()];
  return sum;
}

export function phaseOf(fen: string): Phase {
  const fullmove = Number(fen.split(" ")[5] ?? 1);
  const npm = nonPawnMaterial(fen);
  if (npm <= 26) return "endgame"; // e.g. both sides have a rook and a minor or less
  if (fullmove <= 12 && npm >= 54) return "opening";
  return "middlegame";
}

function isPassed(fen: string, sq: string, color: "w" | "b"): boolean {
  const board = new Chess(fen).board();
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]);
  for (let r = 0; r < 8; r++)
    for (let f = Math.max(0, file - 1); f <= Math.min(7, file + 1); f++) {
      const p = board[r][f];
      if (!p || p.type !== "p" || p.color === color) continue;
      const pr = 8 - r;
      if (color === "w" ? pr > rank : pr < rank) return false;
    }
  return true;
}

export interface MoveFacts {
  san: string;
  color: "w" | "b";
  phase: Phase;
  tags: string[];
  /** Material swing for the mover from this move alone (captures and promotions). */
  materialNow: number;
  /** Mover's material balance after the move. */
  balanceAfter: number;
  /** Mover's material balance after the engine's expected continuation (if given). */
  balanceAfterLine: number | null;
}

/** Work out simple, reliable facts about a move so the coach doesn't have to guess. */
export function moveFacts(fenBefore: string, uci: string, opts: { classification?: string; sacrifice?: boolean; pvAfter?: string[] } = {}): MoveFacts | null {
  const chess = new Chess(fenBefore);
  let mv: Move;
  try {
    mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return null;
  }
  const color = mv.color;
  const sign = color === "w" ? 1 : -1;
  const before = materialOf(fenBefore) * sign;
  const after = materialOf(mv.after) * sign;
  let afterLine: number | null = null;
  if (opts.pvAfter?.length) {
    const c2 = new Chess(mv.after);
    for (const u of opts.pvAfter.slice(0, 6)) {
      try {
        c2.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
      } catch {
        break;
      }
    }
    afterLine = materialOf(c2.fen()) * sign;
  }
  const phase = phaseOf(fenBefore);
  const tags = new Set<string>();
  const fullmove = Number(fenBefore.split(" ")[5] ?? 1);
  const backRank = color === "w" ? "1" : "8";
  if (mv.isKingsideCastle() || mv.isQueensideCastle()) tags.add("castle");
  else if (mv.piece === "k") tags.add("king-move");
  if (mv.captured) tags.add("capture");
  if (mv.san.includes("+") || mv.san.includes("#")) tags.add("check");
  if (mv.promotion) tags.add("promotion");
  if (mv.piece === "p") {
    tags.add("pawn");
    if (mv.captured) tags.add("pawn-capture");
    if (["d", "e"].includes(mv.to[0]) && !mv.captured) tags.add("centre-pawn");
    if (["a", "b", "g", "h"].includes(mv.from[0]) && phase === "opening") tags.add("flank-pawn");
    const castledShort = chess.board().flat().some((p) => p?.type === "k" && p.color === color && ["g", "h"].includes(p.square[0]));
    if (castledShort && ["f", "g", "h"].includes(mv.from[0])) tags.add("king-pawn");
    if (isPassed(mv.after, mv.to, color)) tags.add("passed-pawn");
  }
  if ((mv.piece === "n" || mv.piece === "b") && mv.from[1] === backRank) tags.add("develop");
  if ((mv.piece === "n" || mv.piece === "b") && mv.from[1] !== backRank && phase === "opening" && !mv.captured) tags.add("repeat-piece");
  if (mv.piece === "q" && fullmove <= 8) tags.add("queen-early");
  if (mv.piece === "r") tags.add("rook-move");
  if (mv.piece === "n") tags.add("knight-move");
  if (mv.piece === "b" && mv.captured === "n") tags.add("bishop-trade");
  const rights = fenBefore.split(" ")[2] ?? "-";
  if (phase !== "endgame" && (color === "w" ? /[KQ]/.test(rights) : /[kq]/.test(rights)) && !tags.has("castle") && fullmove >= 8) tags.add("uncastled");
  if (!mv.captured && !tags.has("check")) tags.add("quiet");
  if (opts.sacrifice) tags.add("sacrifice");
  if (opts.sacrifice && phase === "opening" && mv.piece === "p") tags.add("gambit");
  if (["mistake", "blunder", "miss"].includes(opts.classification ?? "")) tags.add("mistake");
  if (afterLine !== null && afterLine < after - 1) tags.add("hanging");
  if (before >= 2) tags.add("ahead");
  if (before <= -2) tags.add("behind");
  return { san: mv.san, color, phase, tags: [...tags], materialNow: after - before, balanceAfter: after, balanceAfterLine: afterLine };
}

/** Pick the few principles that fit this move best. */
export function pickPrinciples(facts: MoveFacts, max = 3): Principle[] {
  const scored = PRINCIPLES.filter((p) => p.phases.includes(facts.phase))
    .map((p) => ({ p, s: p.tags.filter((t) => facts.tags.includes(t)).length * 2 + (p.tags.length === 0 ? 0.5 : 0) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, max).map((x) => x.p);
}
