import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { type Classification } from "../lib/review";
import Badge from "./Badge";

export interface Arrow {
  from: string;
  to: string;
  color: string;
  opacity?: number;
}

export interface BoardFx {
  /** Increments every time a new effect should play. */
  key: number;
  kind: Classification | "mate" | null;
  square: string | null;
  /** For checkmate: the mated king's square and the winning king's square. */
  matedKing?: string | null;
  winnerKing?: string | null;
  winnerLabel?: string;
}

interface Props {
  fen: string;
  orientation: "w" | "b";
  lastMove?: { from: string; to: string } | null;
  arrows?: Arrow[];
  badge?: { square: string; classification: Classification } | null;
  fx?: BoardFx | null;
  onMove?: (from: string, to: string, promotion?: string) => boolean;
  theme?: string;
  pieceSet?: string;
}

const PIECE_EXT: Record<string, string> = { cburnett: "svg", carved: "png" };
export function pieceUrl(set: string, color: string, type: string) {
  const s = PIECE_EXT[set] ? set : "carved";
  return `${import.meta.env.BASE_URL}pieces/${s}/${color}${type.toUpperCase()}.${PIECE_EXT[s]}`;
}

interface Piece {
  id: number;
  type: string;
  color: "w" | "b";
  square: string;
}

const FILES = "abcdefgh";

function placements(fen: string): Omit<Piece, "id">[] {
  const out: Omit<Piece, "id">[] = [];
  const rows = fen.split(" ")[0].split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else {
        out.push({ type: ch.toLowerCase(), color: ch === ch.toUpperCase() ? "w" : "b", square: FILES[f] + (8 - r) });
        f++;
      }
    }
  });
  return out;
}

function dist(a: string, b: string) {
  return Math.abs(a.charCodeAt(0) - b.charCodeAt(0)) + Math.abs(+a[1] - +b[1]);
}

let nextId = 1;
/** Keep piece identities stable between positions so moves animate as slides. */
function reconcile(prev: Piece[], fen: string): Piece[] {
  const next = placements(fen);
  const used = new Set<number>();
  const result: (Piece | null)[] = next.map(() => null);
  next.forEach((p, i) => {
    const same = prev.find((q) => !used.has(q.id) && q.square === p.square && q.type === p.type && q.color === p.color);
    if (same) {
      used.add(same.id);
      result[i] = { ...p, id: same.id };
    }
  });
  next.forEach((p, i) => {
    if (result[i]) return;
    let best: Piece | null = null;
    for (const q of prev) {
      if (used.has(q.id) || q.color !== p.color) continue;
      const typeOk = q.type === p.type || (q.type === "p" && "qrbn".includes(p.type) && (p.square[1] === "8" || p.square[1] === "1"));
      if (!typeOk) continue;
      if (!best || dist(q.square, p.square) < dist(best.square, p.square)) best = q;
    }
    if (best) used.add(best.id);
    result[i] = { ...p, id: best ? best.id : nextId++ };
  });
  return result as Piece[];
}

export function squareXY(square: string, orientation: "w" | "b") {
  const f = square.charCodeAt(0) - 97;
  const r = +square[1] - 1;
  return orientation === "w" ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
}

export default function Board({ fen, orientation, lastMove, arrows = [], badge, fx, onMove, theme = "vintage", pieceSet = "carved" }: Props) {
  const [pieces, setPieces] = useState<Piece[]>(() => reconcile([], fen));
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: number; from: string; x: number; y: number } | null>(null);
  const [promo, setPromo] = useState<{ from: string; to: string; color: "w" | "b" } | null>(null);
  // The piece that was just dropped by drag: it is already under the cursor, so it must not slide.
  const [noSlide, setNoSlide] = useState<number | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    setPieces((prev) => reconcile(prev, fen));
    setSelected(null);
    setPromo(null);
  }, [fen]);


  const chess = useMemo(() => new Chess(fen), [fen]);
  const turn = chess.turn();
  const checkSq = useMemo(() => {
    if (!chess.inCheck()) return null;
    for (const row of chess.board()) for (const p of row) if (p && p.type === "k" && p.color === turn) return p.square;
    return null;
  }, [chess, turn]);

  const targets = useMemo(() => {
    const from = drag?.from ?? selected;
    if (!from || !onMove) return [] as { to: string; capture: boolean }[];
    return chess.moves({ square: from as Square, verbose: true }).map((m) => ({ to: m.to, capture: Boolean(m.captured) }));
  }, [chess, selected, drag?.from, onMove]);

  function squareFromPoint(clientX: number, clientY: number): string | null {
    const el = boardRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = orientation === "w" ? x : 7 - x;
    const r = orientation === "w" ? 7 - y : y;
    return FILES[f] + (r + 1);
  }

  function attempt(from: string, to: string) {
    if (!onMove || from === to) return false;
    const legal = chess.moves({ square: from as Square, verbose: true }).filter((m) => m.to === to);
    if (!legal.length) return false;
    if (legal.some((m) => m.promotion)) {
      setPromo({ from, to, color: turn });
      return true;
    }
    return onMove(from, to);
  }

  function onPointerDown(e: React.PointerEvent, p: Piece) {
    if (!onMove || promo) return;
    if (selected && selected !== p.square && p.color !== turn) {
      // Clicking an enemy piece while one of ours is selected = capture attempt.
      if (attempt(selected, p.square)) setSelected(null);
      return;
    }
    if (p.color !== turn) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const rect = boardRef.current!.getBoundingClientRect();
    setDrag({ id: p.id, from: p.square, x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  function onPointerMove(e: React.PointerEvent) {
    if (!drag) return;
    const rect = boardRef.current!.getBoundingClientRect();
    setDrag({ ...drag, x: e.clientX - rect.left, y: e.clientY - rect.top });
  }

  function onPointerUp(e: React.PointerEvent) {
    if (!drag) return;
    const to = squareFromPoint(e.clientX, e.clientY);
    const from = drag.from;
    setNoSlide(drag.id);
    requestAnimationFrame(() => requestAnimationFrame(() => setNoSlide(null)));
    setDrag(null);
    if (to && to !== from) {
      if (!attempt(from, to)) setSelected(null);
    } else {
      setSelected((s) => (s === from ? null : from));
    }
  }

  function onSquareClick(sq: string) {
    if (selected && sq !== selected) {
      if (!attempt(selected, sq)) setSelected(null);
      else setSelected(null);
    }
  }

  const squares = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const f = orientation === "w" ? x : 7 - x;
      const r = orientation === "w" ? 7 - y : y;
      const sq = FILES[f] + (r + 1);
      const light = (f + r) % 2 === 1;
      const classes = ["sq", light ? "light" : "dark"];
      if (lastMove && (lastMove.from === sq || lastMove.to === sq)) classes.push("last");
      if (selected === sq || drag?.from === sq) classes.push("selected");
      if (checkSq === sq) classes.push("check");
      const t = targets.find((t) => t.to === sq);
      squares.push(
        <div
          key={sq}
          className={classes.join(" ")}
          style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }}
          onClick={() => onSquareClick(sq)}
        >
          {t && <span className={t.capture ? "hint capture" : "hint"} />}
          {x === 0 && <span className={`coord rank ${light ? "on-light" : "on-dark"}`}>{r + 1}</span>}
          {y === 7 && <span className={`coord file ${light ? "on-light" : "on-dark"}`}>{FILES[f]}</span>}
        </div>,
      );
    }

  const fxSquare = fx?.square ? squareXY(fx.square, orientation) : null;
  const badgeXY = badge ? squareXY(badge.square, orientation) : null;

  return (
    <div className={`board-wrap theme-${theme} pieces-${pieceSet}`}>
      <div
        ref={boardRef}
        className={`board ${fx?.kind === "brilliant" ? `land-${fx.key % 2}` : ""}`}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        {squares}

        {pieces.map((p) => {
          const { x, y } = squareXY(p.square, orientation);
          const dragging = drag?.id === p.id;
          const mated = fx?.kind === "mate" && fx.matedKing === p.square && p.type === "k";
          const winner = fx?.kind === "mate" && fx.winnerKing === p.square && p.type === "k";
          const anim = fx && fx.square === p.square && (fx.kind === "brilliant" || fx.kind === "great" || fx.kind === "blunder") ? fx.kind : null;
          const style: React.CSSProperties = dragging
            ? { left: 0, top: 0, transform: `translate(calc(${drag!.x}px - 50%), calc(${drag!.y}px - 50%))`, transition: "none", zIndex: 30 }
            : { left: `${x * 12.5}%`, top: `${y * 12.5}%`, ...(noSlide === p.id ? { transition: "none" } : {}) };
          return (
            <div
              key={p.id}
              className={`piece ${dragging ? "dragging" : ""} ${mated ? "mated" : ""} ${winner ? "winner" : ""} ${anim && !dragging ? `anim-${anim}` : ""}`}
              style={style}
              onPointerDown={(e) => onPointerDown(e, p)}
              onClick={() => {
                if (selected && selected !== p.square) onSquareClick(p.square);
              }}
            >
              <img key={anim ? fx!.key : "still"} src={pieceUrl(pieceSet, p.color, p.type)} alt={`${p.color}${p.type}`} draggable={false} />
              {mated && <span key={fx!.key} className="mate-x">#</span>}
            </div>
          );
        })}

        <svg className="arrows" viewBox="0 0 8 8">
          <defs>
            {arrows.map((a, i) => (
              <marker key={i} id={`ah-${i}`} markerWidth="3" markerHeight="3" refX="1.6" refY="1.5" orient="auto" markerUnits="strokeWidth">
                <path d="M0,0 L3,1.5 L0,3 z" fill={a.color} />
              </marker>
            ))}
          </defs>
          {arrows.map((a, i) => {
            const s = squareXY(a.from, orientation);
            const t = squareXY(a.to, orientation);
            const sx = s.x + 0.5,
              sy = s.y + 0.5;
            let tx = t.x + 0.5,
              ty = t.y + 0.5;
            const dx = tx - sx,
              dy = ty - sy;
            const len = Math.hypot(dx, dy);
            tx -= (dx / len) * 0.35;
            ty -= (dy / len) * 0.35;
            const knight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
            const d = knight
              ? Math.abs(dx) > Math.abs(dy)
                ? `M${sx},${sy} L${t.x + 0.5},${sy} L${tx},${ty}`
                : `M${sx},${sy} L${sx},${t.y + 0.5} L${tx},${ty}`
              : `M${sx},${sy} L${tx},${ty}`;
            return (
              <path
                key={`${a.from}${a.to}${i}`}
                className="arrow"
                d={d}
                stroke={a.color}
                strokeWidth={0.17}
                strokeLinejoin="round"
                fill="none"
                opacity={a.opacity ?? 0.85}
                markerEnd={`url(#ah-${i})`}
              />
            );
          })}
        </svg>

        {badge && badgeXY && (
          <div
            key={`${badge.square}-${badge.classification}-${fen}`}
            className={`move-badge badge-${badge.classification}`}
            style={{ left: `${(badgeXY.x + 1) * 12.5}%`, top: `${badgeXY.y * 12.5}%` }}
          >
            <Badge c={badge.classification} />
          </div>
        )}

        {fx && fx.kind === "blunder" && fxSquare && <BlunderCracks key={`u${fx.key}`} x={fxSquare.x} y={fxSquare.y} />}
        {fx && fx.kind && fxSquare && <FxLayer key={fx.key} fx={fx} x={fxSquare.x} y={fxSquare.y} />}
        {fx && fx.kind === "mate" && <MateBanner key={`mate-${fx.key}`} label={fx.winnerLabel ?? "Checkmate"} />}

        {promo && (
          <div className="promo-overlay" onClick={() => setPromo(null)}>
            <div className="promo-picker" onClick={(e) => e.stopPropagation()}>
              {["q", "r", "b", "n"].map((t) => (
                <button
                  key={t}
                  onClick={() => {
                    const { from, to } = promo;
                    setPromo(null);
                    onMove?.(from, to, t);
                  }}
                >
                  <img src={pieceUrl(pieceSet, promo.color, t)} alt={t} />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Square-anchored celebration / warning effects. */
function FxLayer({ fx, x, y }: { fx: BoardFx; x: number; y: number }) {
  const kind = fx.kind!;
  const style = { left: `${x * 12.5}%`, top: `${y * 12.5}%` };
  const edge = `${y < 1 ? " near-top" : ""}${x < 1 ? " near-left" : x > 6 ? " near-right" : ""}`;
  if (kind === "brilliant") {
    // "Royal Awakening": the piece jumps and lands (see .anim-brilliant), then a turquoise
    // shockwave with glowing particles, and a wisp of smoke before it fades.
    return (
      <div className={"fx fx-brilliant" + edge} style={style}>
        <div className="land-flash" />
        <div className="shock" />
        <div className="shock s2" />
        {Array.from({ length: 16 }).map((_, i) => (
          <span key={i} className="mote" style={{ ["--a" as string]: `${22.5 * i + (i % 2) * 8}deg`, ["--d" as string]: `${0.75 + (i % 4) * 0.22}` }} />
        ))}
        {Array.from({ length: 7 }).map((_, i) => (
          <span key={`s${i}`} className="smoke" style={{ ["--a" as string]: `${(360 / 7) * i + 12}deg`, ["--s" as string]: `${0.8 + (i % 3) * 0.2}` }} />
        ))}
        <div className="fx-label">Brilliant!!</div>
      </div>
    );
  }
  if (kind === "great") {
    // "Rising Power": the piece levitates (see .anim-great) and releases a blue energy pulse.
    return (
      <div className={"fx fx-great" + edge} style={style}>
        <div className="aura" />
        <div className="pulse" />
        <div className="pulse p2" />
        <div className="pulse p3" />
        <div className="fx-label">Great move!</div>
      </div>
    );
  }
  if (kind === "blunder") {
    // "Fallen Pride": the piece trembles (see .anim-blunder); cracks are drawn under it by BlunderCracks.
    return (
      <div className={"fx fx-blunder" + edge} style={style}>
        <div className="fx-label">Blunder??</div>
      </div>
    );
  }
  if (kind === "best") {
    return (
      <div className={"fx fx-best" + edge} style={style}>
        <div className="fx-ring" />
      </div>
    );
  }
  if (kind === "mistake" || kind === "miss") {
    return (
      <div className={`fx fx-mistake${edge}`} style={style}>
        <div className="fx-flash" />
        <div className="fx-label">{kind === "miss" ? "Missed it" : "Mistake?"}</div>
      </div>
    );
  }
  if (kind === "mate") {
    return (
      <div className={"fx fx-mate" + edge} style={style}>
        <div className="fx-ring" />
        <div className="fx-ring r2" />
        <div className="fx-ring r3" />
      </div>
    );
  }
  return null;
}

/** Crimson cracks spreading over the square, drawn underneath the trembling piece. */
function BlunderCracks({ x, y }: { x: number; y: number }) {
  return (
    <div className="fx-under" style={{ left: `${x * 12.5}%`, top: `${y * 12.5}%` }}>
      <div className="blood-glow" />
      <svg className="cracks" viewBox="0 0 100 100">
        <path className="c1" d="M50 62 L38 44 L24 40 L10 22 M38 44 L34 26 L40 8" />
        <path className="c2" d="M50 62 L66 50 L80 52 L94 36 M66 50 L72 30 L88 16" />
        <path className="c3" d="M50 62 L44 80 L30 88 L18 98 M44 80 L52 96" />
        <path className="c4" d="M50 62 L68 74 L76 92 M68 74 L92 78 M24 40 L6 48 M80 52 L96 62" />
      </svg>
    </div>
  );
}

function MateBanner({ label }: { label: string }) {
  return (
    <div className="mate-overlay">
      <div className="confetti">
        {Array.from({ length: 36 }).map((_, i) => (
          <i
            key={i}
            style={{
              left: `${(i * 37) % 100}%`,
              animationDelay: `${(i % 9) * 0.07}s`,
              background: ["#fbbf24", "#22d3ee", "#a78bfa", "#f472b6", "#34d399"][i % 5],
              ["--r" as string]: `${(i * 53) % 360}deg`,
            }}
          />
        ))}
      </div>
      <div className="mate-banner">
        <div className="mate-title">Checkmate</div>
        <div className="mate-sub">{label}</div>
      </div>
    </div>
  );
}
