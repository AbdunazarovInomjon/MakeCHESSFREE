// Board celebrations and warnings for classified moves, built on anime.js.
//
// One call plays one effect and returns a stop function. The stop function cancels every
// tween, restores the inline styles anime.js wrote on the piece and the board, and removes
// the nodes it added, so a new move, a drag or an unmount can interrupt it at any frame.
//
// Rules from the design roundtable:
//  - only transform and opacity are animated (plus two SVG ring attributes and the crack
//    stroke offset), blur and glow are fixed on their own nodes, never animated filters
//  - the board's text layer (banner, move card, live region) is not touched here, so it
//    still appears instantly
//  - reduced motion swaps every flourish for a short glow fade, read live on each play
import { createDrawable, createScope, createTimeline, stagger, utils, type Scope, type Timeline } from "animejs";

export type MoveFxKind = "brilliant" | "great" | "best" | "blunder" | "mistake" | "miss";
const KINDS = new Set<string>(["brilliant", "great", "best", "blunder", "mistake", "miss"]);
export const isMoveFx = (k: string | null | undefined): k is MoveFxKind => !!k && KINDS.has(k);

/** How long each effect runs (ms, after the slide), so autoplay can wait for it. */
export const FX_DURATION: Record<MoveFxKind, number> = {
  brilliant: 1460,
  great: 1000,
  best: 650,
  blunder: 1300,
  mistake: 600,
  miss: 600,
};

export interface MoveFxOptions {
  kind: MoveFxKind;
  board: HTMLElement;
  /** The moved piece wrapper (.piece) and its image. */
  piece: HTMLElement;
  img: HTMLElement;
  /** Empty layers rendered by the board: above the pieces and under them. */
  stage: HTMLElement;
  under: HTMLElement;
  /** Square position on screen, 0-7 from the top left. */
  col: number;
  row: number;
  /** Delay before the effect starts, for the piece's slide to finish. */
  wait: number;
  /** Allow the brilliant landing to knock the board (off while a piece is selected or held). */
  knock?: boolean;
}

const SVGNS = "http://www.w3.org/2000/svg";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: Element) {
  const n = document.createElement(tag);
  n.className = cls;
  parent.appendChild(n);
  return n;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element) {
  const n = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  parent.appendChild(n);
  return n;
}

/** An SVG canvas centred on the square, `span` squares wide, in square units (origin = centre). */
function ringCanvas(parent: Element, span: number) {
  const s = svgEl("svg", { viewBox: `${-span / 2} ${-span / 2} ${span} ${span}`, class: "fx-canvas" }, parent);
  s.style.cssText = `left:${50 - (span * 100) / 2}%;top:${50 - (span * 100) / 2}%;width:${span * 100}%;height:${span * 100}%`;
  return s;
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function playMoveFx(o: MoveFxOptions): () => void {
  const { kind, board, piece, img, stage, under, col, row, wait } = o;
  const S = board.clientWidth / 8 || 60;
  const reduced = prefersReducedMotion();

  // Square-anchored holders, one above the pieces and one under them.
  const top = el("div", `fxq fxq-${kind}`, stage);
  const low = el("div", `fxq fxq-${kind}`, under);
  for (const q of [top, low]) {
    q.style.left = `${col * 12.5}%`;
    q.style.top = `${row * 12.5}%`;
  }
  stage.dataset.fx = kind;
  stage.dataset.fxState = "playing";

  let tl: Timeline | null = null;
  const extra: Element[] = [];
  const scope: Scope = createScope({ root: board }).add(() => {
    // Lift the moved piece above the effect layer while it plays. Reverted with the scope.
    utils.set(piece, { zIndex: 14 });
    utils.set(img, { transformOrigin: "50% 92%" });
    tl = createTimeline({ delay: wait, autoplay: true });
    if (reduced) buildReduced(tl, kind, top, low);
    else if (kind === "brilliant") buildBrilliant(tl, { board, img, top, low, S, row, col, knock: o.knock !== false });
    else if (kind === "great") buildGreat(tl, { img, top, low, S, row, col });
    else if (kind === "blunder") buildBlunder(tl, { img, piece, top, low, S, row, col, extra });
    else if (kind === "best") buildBest(tl, top);
    else buildFlash(tl, low, kind);
    tl.then(() => {
      stage.dataset.fxState = "done";
    });
    if (import.meta.env.DEV) {
      (window as unknown as { __fx?: Timeline }).__fx = tl;
      console.assert(tl.duration - wait <= FX_DURATION[kind] + 20, `moveFx ${kind} runs ${tl.duration - wait}ms`);
    }
  });

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    scope.revert();
    top.remove();
    low.remove();
    extra.forEach((n) => n.remove());
    if (stage.dataset.fx === kind) {
      delete stage.dataset.fx;
      delete stage.dataset.fxState;
    }
  };
}

interface Ctx {
  board?: HTMLElement;
  img: HTMLElement;
  top: HTMLElement;
  low: HTMLElement;
  S: number;
  row: number;
  col: number;
  knock?: boolean;
}

/** Keeps a scaled piece on the board at the a- and h-files: shift it in by half the growth. */
function edgeX(col: number, scale: number) {
  const d = ((scale - 1) / 2) * 100;
  return col === 0 ? `${d}%` : col === 7 ? `${-d}%` : "0%";
}

/** On the top row there is no room to jump without leaving the board, so the piece rises
 *  toward the viewer instead: it grows with its top edge pinned (origin is 50% 92%). */
function pinTop(scale: number) {
  return `${0.92 * (scale - 1) * 100}%`;
}

function ring(canvas: SVGElement, cls: string, width: number) {
  const c = svgEl("circle", { cx: 0, cy: 0, r: 1, "stroke-width": width, class: `fx-ring-c ${cls}` }, canvas);
  utils.set(c, { scale: 0.4, opacity: 0 });
  return c;
}

/** Royal Awakening: the piece jumps, lands hard, a turquoise shockwave with glowing
 *  particles rolls out, and a wisp of smoke rises just before it ends. */
function buildBrilliant(tl: Timeline, { board, img, top, low, S, row, col, knock }: Ctx) {
  const topRow = row === 0;
  const bottomRow = row === 7;
  const peak = topRow ? 1.14 : 1.08;
  const air = topRow ? pinTop(peak) : "-56%";
  const shadow = el("div", "fx-shadow", low);
  const floor = el("div", "fx-floor fx-teal", low);
  const rim = el("div", "fx-rim fx-teal", top);
  const canvas = ringCanvas(top, 5);
  const rings = [ring(canvas, "teal", 3), ring(canvas, "teal", 1.5)];
  const motes = Array.from({ length: 12 }, (_, i) => el("span", `fx-mote ${i % 4 === 3 ? "gold" : "teal"}`, top));
  const smoke = Array.from({ length: 4 }, () => el("span", "fx-smoke", top));
  utils.set([floor, rim, ...motes, ...smoke], { opacity: 0 });
  utils.set(shadow, { opacity: 0.5 });
  utils.set(img, { willChange: "transform" });

  const rise = { duration: 300, ease: "outCubic" };
  const slam = { duration: 110, ease: "inQuart" };
  tl.label("start", 0)
    // Crouch, rise with a slight tilt, hang, then slam down.
    .add(
      img,
      {
        scaleY: [{ to: 0.97, duration: 90, ease: "outQuart" }, { to: peak, ...rise }, { to: peak, duration: 40 }, { to: 1, ...slam }],
        scaleX: [{ to: 1.02, duration: 90, ease: "outQuart" }, { to: peak, ...rise }, { to: peak, duration: 40 }, { to: 1, ...slam }],
        translateY: [{ to: "0%", duration: 90 }, { to: air, ...rise }, { to: air, duration: 40 }, { to: "0%", ...slam }],
        translateX: [{ to: "0%", duration: 90 }, { to: edgeX(col, peak), ...rise }, { to: edgeX(col, peak), duration: 40 }, { to: "0%", ...slam }],
        rotate: topRow ? 0 : [{ to: 0, duration: 90 }, { to: -4, duration: 150, ease: "outSine" }, { to: 0, duration: 190, ease: "inOutSine" }, { to: 0, duration: 110 }],
      },
      "start",
    )
    // The contact shadow shrinks while the piece is in the air and snaps back on impact.
    .add(shadow, { scale: [{ to: 1, duration: 90 }, { to: 0.55, ...rise }, { to: 0.55, duration: 40 }, { to: 1, ...slam }], opacity: [{ to: 0.5, duration: 90 }, { to: 0.25, duration: 340 }, { to: 0.6, duration: 110 }, { to: 0, duration: 420 }] }, "start")
    .add(rim, { opacity: [{ to: 0.85, duration: 300, ease: "outQuad" }, { to: 0.85, duration: 650 }, { to: 0, duration: 400, ease: "inQuad" }], scale: [0.85, 1.05], duration: 1350 }, 90)
    .label("land", 540)
    // Impact: a small, quick compression and recoil (the pieces are metal, not rubber).
    .add(img, { scaleY: [{ to: 0.97, duration: 90, ease: "outQuart" }, { to: 1, duration: 90, ease: "outQuart" }], scaleX: [{ to: 1.02, duration: 90, ease: "outQuart" }, { to: 1, duration: 90, ease: "outQuart" }] }, "land")
    .add(floor, { scale: [0.4, 1.6], opacity: [0.95, 0], duration: 420, ease: "outExpo" }, "land")
    .add(rings, { scale: { from: 0.45, to: (_: unknown, i = 0) => (i ? 2.1 : 1.6) }, opacity: [{ to: 1, duration: 1 }, { to: 0, duration: 619, ease: "inQuad" }], duration: 620, ease: "outExpo" }, stagger(110, { start: "land" }))
    .add(
      motes,
      {
        x: (_: unknown, i = 0) => Math.cos((i / 12) * Math.PI * 2 + 0.3) * S * utils.random(1.0, 1.8, 2),
        y: (_: unknown, i = 0) => Math.sin((i / 12) * Math.PI * 2 + 0.3) * S * utils.random(1.0, 1.8, 2) - S * 0.25,
        scale: [{ from: 0.4, to: 1.2, duration: 120, ease: "outQuad" }, { to: 0, duration: 580, ease: "inQuad" }],
        opacity: [{ from: 0, to: 1, duration: 60 }, { to: 1, duration: 360 }, { to: 0, duration: 280 }],
        duration: 700,
        ease: "outCirc",
      },
      stagger(8, { start: "land+=10", from: "random" }),
    )
    // A wisp of pale smoke rises behind the piece just before the effect ends.
    .add(
      smoke,
      {
        x: (_: unknown, i = 0) => (i - 1.5) * S * 0.3,
        y: [S * 0.15, -S * 0.6],
        scale: [0.6, 1.5],
        opacity: [{ to: 0.6, duration: 220, ease: "outQuad" }, { to: 0, duration: 380, ease: "inQuad" }],
        duration: 600,
        ease: "outSine",
      },
      stagger(50, { start: "land+=240", from: "center" }),
    );
  if (!bottomRow) tl.add(img, { translateY: [{ to: "1.5%", duration: 70, ease: "outQuad" }, { to: "0%", duration: 110, ease: "inOutSine" }] }, "land");
  // A 2px knock through the board, no rebound. Skipped while a piece is held.
  if (knock && board) tl.add(board, { translateY: [{ to: 2, duration: 70, ease: "outQuad" }, { to: 0, duration: 90, ease: "inOutSine" }] }, "land");
}

/** Rising Power: the piece levitates briefly and releases a blue energy pulse. */
function buildGreat(tl: Timeline, { img, top, low, S, row, col }: Ctx) {
  const topRow = row === 0;
  const lift = topRow ? 1.08 : 1;
  const hover = topRow ? 1.06 : 1;
  const up = topRow ? pinTop(lift) : "-18%";
  const bob = topRow ? pinTop(hover) : "-14%";
  const shadow = el("div", "fx-shadow", low);
  const disc = el("div", "fx-floor fx-blue", low);
  const rim = el("div", "fx-rim fx-blue", top);
  const canvas = ringCanvas(top, 4);
  const rings = [ring(canvas, "blue", 2.5), ring(canvas, "blue", 1.25)];
  const motes = Array.from({ length: 6 }, () => el("span", "fx-mote blue", top));
  utils.set([disc, rim, ...motes], { opacity: 0 });
  utils.set(shadow, { opacity: 0.5 });
  utils.set(img, { willChange: "transform" });

  const steps = (a: string | number, b: string | number, rest: string | number) => [
    { to: a, duration: 320, ease: "outCubic" },
    { to: b, duration: 160, ease: "inOutSine" },
    { to: a, duration: 160, ease: "inOutSine" },
    { to: rest, duration: 280, ease: "inOutCubic" },
  ];
  tl.add(img, { translateY: steps(up, bob, "0%"), ...(topRow ? { scale: steps(lift, hover, 1), translateX: steps(edgeX(col, lift), edgeX(col, hover), "0%") } : {}) }, 0)
    .add(shadow, { scale: [{ to: 0.7, duration: 320, ease: "outCubic" }, { to: 0.7, duration: 320 }, { to: 1, duration: 280 }], opacity: [{ to: 0.3, duration: 640 }, { to: 0, duration: 280 }] }, 0)
    .add(rim, { opacity: [{ to: 0.8, duration: 280 }, { to: 0.8, duration: 360 }, { to: 0, duration: 280 }], scale: [0.85, 1.05], duration: 920 }, 0)
    .label("pulse", 340)
    .add(disc, { scale: [0.5, 2.0], opacity: [0.8, 0], duration: 420, ease: "outCubic" }, "pulse")
    .add(rings, { scale: [0.42, 1.35], opacity: [{ to: 1, duration: 1 }, { to: 0, duration: 519, ease: "inQuad" }], duration: 520, ease: "outExpo" }, stagger(130, { start: "pulse" }))
    .add(
      motes,
      {
        x: (_: unknown, i = 0) => (i - 2.5) * S * 0.14,
        y: [S * 0.1, -S * 0.75],
        scale: [{ from: 0.5, to: 1, duration: 120 }, { to: 0, duration: 380, ease: "inQuad" }],
        opacity: [{ from: 0, to: 1, duration: 80 }, { to: 0, duration: 420, ease: "inQuad" }],
        duration: 500,
        ease: "outCubic",
      },
      stagger(35, { start: "pulse+=20", from: "center" }),
    );
}

/** Fallen Pride: the piece trembles and sags as crimson cracks spread beneath it. */
function buildBlunder(tl: Timeline, { img, piece, low, extra }: Ctx & { piece: HTMLElement; extra: Element[] }) {
  const glow = el("div", "fx-floor fx-crimson", low);
  const canvas = svgEl("svg", { viewBox: "0 0 100 100", class: "fx-cracks" }, low);
  // Jagged fractures spreading across the floor from the piece's base, mostly sideways.
  const D = [
    "M50 70 L40 67 L33 71 L22 66 L12 69 L-2 64",
    "M50 70 L60 66 L68 70 L78 64 L90 67 L102 62",
    "M50 70 L44 78 L37 84 L33 94 L25 103",
    "M50 70 L57 79 L64 83 L68 94 L77 102",
    "M50 70 L42 60 L34 55 L28 44 L18 38",
    "M50 70 L59 58 L67 54 L72 42 L84 35",
    "M33 71 L28 80 L18 84",
    "M68 70 L74 78 L86 82",
    "M34 55 L37 44",
    "M67 54 L63 44",
  ];
  const gap = D.map((d) => svgEl("path", { d, class: "crack-gap" }, canvas));
  const seam = D.map((d) => svgEl("path", { d, class: "crack-seam" }, canvas));
  // A masked tint over the piece only, so the art is darkened without animating a filter.
  // It sits inside the piece and moves with the image.
  const tint = el("div", "fx-tint", piece);
  const src = (img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src;
  if (src) tint.style.setProperty("--piece", `url("${src}")`);
  extra.push(tint);
  utils.set([glow, tint], { opacity: 0 });
  utils.set([img, tint], { willChange: "transform", transformOrigin: "50% 92%" });
  const body = [img, tint];
  const drawGap = createDrawable(gap);
  const drawSeam = createDrawable(seam);

  const k = (i: number) => (i % 2 ? 1 : -1) * (1 - i / 10);
  const shake = Array.from({ length: 10 }, (_, i) => i);
  tl.add(
    body,
    {
      x: [...shake.map((i) => ({ to: `${3 * k(i)}%`, duration: 50 })), { to: "0%", duration: 40 }],
      rotate: [...shake.map((i) => ({ to: 2.5 * k(i), duration: 50 })), { to: 0, duration: 40 }],
      ease: "inOutSine",
    },
    60,
  )
    // The slump: it sinks a little and leans, then rights itself as the cracks fade.
    .add(body, { translateY: [{ to: "3%", duration: 180, ease: "outQuad" }, { to: "3%", duration: 260 }, { to: "0%", duration: 260, ease: "inOutQuad" }], rotate: [{ to: -3, duration: 180, ease: "outQuad" }, { to: -3, duration: 260 }, { to: 0, duration: 260, ease: "inOutQuad" }] }, 600)
    .add(tint, { opacity: [{ to: 0.35, duration: 400, ease: "outQuad" }, { to: 0.35, duration: 500 }, { to: 0, duration: 300 }] }, 60)
    .add(glow, { scale: [0.7, 1.15], opacity: [{ to: 0.55, duration: 300 }, { to: 0.4, duration: 600 }, { to: 0, duration: 340 }], duration: 1240, ease: "outQuad" }, 60)
    .add(drawGap, { draw: ["0 0", "0 1"], duration: 420, ease: "outQuart" }, stagger(35, { start: 120 }))
    .add(drawSeam, { draw: ["0 0", "0 1"], duration: 420, ease: "outQuart" }, stagger(35, { start: 150 }))
    .add(canvas, { opacity: [1, 0], duration: 400, ease: "inQuad" }, 900);
}

/** Best: one green-gold ring. */
function buildBest(tl: Timeline, top: HTMLElement) {
  const canvas = ringCanvas(top, 3);
  const c = ring(canvas, "green", 2.5);
  tl.add(c, { scale: [0.4, 1.05], opacity: [{ to: 1, duration: 1 }, { to: 0, duration: 599, ease: "inQuad" }], duration: 600, ease: "outExpo" }, 0);
}

/** Mistake and miss: a short wash over the square. */
function buildFlash(tl: Timeline, low: HTMLElement, kind: MoveFxKind) {
  const wash = el("div", `fx-wash ${kind}`, low);
  utils.set(wash, { opacity: 0 });
  tl.add(wash, { opacity: [{ to: 0.55, duration: 120, ease: "outQuad" }, { to: 0, duration: 480, ease: "inQuad" }] }, 0);
}

/** Reduced motion: no movement, only a short glow (and static cracks for a blunder). */
function buildReduced(tl: Timeline, kind: MoveFxKind, top: HTMLElement, low: HTMLElement) {
  const tone = kind === "brilliant" ? "fx-teal" : kind === "great" ? "fx-blue" : kind === "blunder" ? "fx-crimson" : kind === "best" ? "fx-green" : "fx-orange";
  const glow = el("div", `fx-floor ${tone}`, low);
  utils.set(glow, { opacity: 0, scale: 1.1 });
  tl.add(glow, { opacity: [{ to: 0.75, duration: 180 }, { to: 0, duration: 420 }], ease: "linear" }, 0);
  if (kind === "blunder") {
    const canvas = svgEl("svg", { viewBox: "0 0 100 100", class: "fx-cracks" }, low);
    for (const d of ["M50 70 L40 67 L33 71 L22 66 L12 69 L-2 64", "M50 70 L60 66 L68 70 L78 64 L90 67 L102 62", "M50 70 L44 78 L37 84 L33 94 L25 103", "M50 70 L57 79 L64 83 L68 94 L77 102"]) {
      svgEl("path", { d, class: "crack-gap" }, canvas);
      svgEl("path", { d, class: "crack-seam" }, canvas);
    }
    tl.add(canvas, { opacity: [{ from: 0, to: 1, duration: 150 }, { to: 1, duration: 450 }, { to: 0, duration: 300 }], ease: "linear" }, 0);
  }
  void top;
}
