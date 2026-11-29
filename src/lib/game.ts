import { Chess, type Move, type Square } from "chess.js";

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export interface MoveRec {
  san: string;
  uci: string;
  from: Square;
  to: Square;
  color: "w" | "b";
  piece: string;
  captured?: string;
  promotion?: string;
  before: string;
  after: string;
}

export interface GameData {
  headers: Record<string, string>;
  startFen: string;
  moves: MoveRec[];
}

export function toRec(m: Move): MoveRec {
  return {
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ""),
    from: m.from,
    to: m.to,
    color: m.color,
    piece: m.piece,
    captured: m.captured,
    promotion: m.promotion,
    before: m.before,
    after: m.after,
  };
}

export function parsePgn(pgn: string): GameData {
  const chess = new Chess();
  chess.loadPgn(pgn.trim());
  const headers = chess.getHeaders() as Record<string, string>;
  const startFen = headers.FEN && headers.SetUp === "1" ? headers.FEN : START_FEN;
  const moves = chess.history({ verbose: true }).map(toRec);
  return { headers, startFen, moves };
}

export function emptyGame(fen = START_FEN): GameData {
  return { headers: {}, startFen: fen, moves: [] };
}

/** Try a move from a position. Returns null if illegal. */
export function tryMove(fen: string, from: string, to: string, promotion?: string): MoveRec | null {
  const chess = new Chess(fen);
  try {
    return toRec(chess.move({ from, to, promotion: promotion ?? "q" }));
  } catch {
    return null;
  }
}

export function uciToSan(fen: string, uci: string): string | null {
  const chess = new Chess(fen);
  try {
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

/** Convert a UCI PV to SAN, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], max = 10): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      out.push(chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
    } catch {
      break;
    }
  }
  return out;
}

const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Material balance from White's point of view. */
export function material(fen: string): number {
  let sum = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = VALUES[ch.toLowerCase()];
    if (v === undefined) continue;
    sum += ch === ch.toUpperCase() ? v : -v;
  }
  return sum;
}

/** Play a UCI sequence from a FEN and return the resulting FEN (stops early on illegal). */
export function playUci(fen: string, pv: string[]): string {
  const chess = new Chess(fen);
  for (const uci of pv) {
    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      break;
    }
  }
  return chess.fen();
}

export function gameStatus(fen: string): { over: boolean; mate: boolean; draw: boolean; check: boolean; turn: "w" | "b" } {
  const chess = new Chess(fen);
  return {
    over: chess.isGameOver(),
    mate: chess.isCheckmate(),
    draw: chess.isDraw() || chess.isStalemate(),
    check: chess.inCheck(),
    turn: chess.turn(),
  };
}

export function kingSquare(fen: string, color: "w" | "b"): Square | null {
  const chess = new Chess(fen);
  for (const row of chess.board()) for (const p of row) if (p && p.type === "k" && p.color === color) return p.square;
  return null;
}

export function legalCount(fen: string): number {
  return new Chess(fen).moves().length;
}

export function legalTargets(fen: string, from: string): Square[] {
  const chess = new Chess(fen);
  return chess.moves({ square: from as Square, verbose: true }).map((m) => m.to);
}
