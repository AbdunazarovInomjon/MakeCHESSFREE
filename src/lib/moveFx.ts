// Move classification animations for Brilliant and Great moves, built on anime.js.
//
// One call plays one effect and returns a stop function. The stop function cancels every
// tween, restores the inline styles anime.js wrote (moved piece, other pieces, board,
// banner) and removes the nodes it added, so a new move, a drag, a flip or an unmount can
// interrupt it at any frame. Effects live in their own layers and never touch the position.
//
// Each effect lasts at most one second from the moment the move is shown. Only transform
// and opacity are animated (plus the stroke offset of the energy spirals). Reduced motion
// swaps the effect for a short glow.
import { createDrawable, createScope, createTimeline, stagger, utils, type Scope, type Timeline } from "animejs";

export type MoveFxKind = "brilliant" | "great";
const KINDS = new Set<string>(["brilliant", "great"]);
export const isMoveFx = (k: string | null | undefined): k is MoveFxKind => !!k && KINDS.has(k);

/** How long each effect runs (ms), so autoplay can wait for it. */
export const FX_DURATION: Record<MoveFxKind, number> = {
  brilliant: 1000,
  great: 1000,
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
  /** Square position on screen, 0-7 from the top left (already flipped for orientation). */
  col: number;
  row: number;
  /** Allow the brilliant impact to shake the board (off while a piece is selected or held). */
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
function canvas(parent: Element, span: number, cls = "fx-canvas", dy = 0) {
  const s = svgEl("svg", { viewBox: `${-span / 2} ${-span / 2} ${span} ${span}`, class: cls }, parent);
  s.style.cssText = `left:${50 - (span * 100) / 2}%;top:${50 + dy * 100 - (span * 100) / 2}%;width:${span * 100}%;height:${span * 100}%`;
  return s;
}

let gid = 0;
/** A radial gradient for a canvas, fading from `color` at the centre to transparent. */
function radial(c: SVGElement, color: string, r: number, peak = 0.75) {
  const id = `fxg${++gid}`;
  const defs = svgEl("defs", {}, c);
  const g = svgEl("radialGradient", { id, cx: 0, cy: 0, r, gradientUnits: "userSpaceOnUse" }, defs);
  svgEl("stop", { offset: 0, "stop-color": color, "stop-opacity": peak }, g);
  svgEl("stop", { offset: 0.55, "stop-color": color, "stop-opacity": peak * 0.35 }, g);
  svgEl("stop", { offset: 1, "stop-color": color, "stop-opacity": 0 }, g);
  return `url(#${id})`;
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A glow in the shape of the piece, sitting behind it inside the piece wrapper. */
function aura(piece: HTMLElement, img: HTMLElement, cls: string) {
  // The blur sits on the wrapper and the piece-shaped mask on the child, so the mask does
  // not cut the blur off at the silhouette.
  const a = document.createElement("div");
  a.className = `fx-aura ${cls}`;
  const shape = el("div", "fx-aura-shape", a);
  const src = (img as HTMLImageElement).currentSrc || (img as HTMLImageElement).src;
  if (src) shape.style.setProperty("--piece", `url("${src}")`);
  piece.insertBefore(a, img);
  return a;
}

/** The classification banner on the board, hidden until the effect unfurls it. */
function banner(board: HTMLElement) {
  return board.querySelector<HTMLElement>(".move-flag .flag-unfurl") ?? board.querySelector<HTMLElement>(".move-flag > svg") ?? board.querySelector<HTMLElement>(".move-badge > *");
}

export function playMoveFx(o: MoveFxOptions): () => void {
  const { kind, board, piece, img, stage, under, col, row } = o;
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

  const extra: Element[] = [];
  const flag = banner(board);
  const scope: Scope = createScope({ root: board }).add(() => {
    // Lift the moved piece above the effect layer while it plays. Reverted with the scope.
    utils.set(piece, { zIndex: 14 });
    const tl = createTimeline({ autoplay: true });
    const ctx: Ctx = { board, piece, img, top, low, S, row, col, knock: o.knock !== false, extra, flag };
    if (reduced) buildReduced(tl, kind, low);
    else if (kind === "brilliant") buildBrilliant(tl, ctx);
    else buildGreat(tl, ctx);
    tl.then(() => {
      stage.dataset.fxState = "done";
    });
    if (import.meta.env.DEV) {
      (window as unknown as { __fx?: Timeline }).__fx = tl;
      console.assert(tl.duration <= FX_DURATION[kind] + 5, `moveFx ${kind} runs ${tl.duration}ms`);
    }
  });

  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    scope.revert();
    // The banner had no inline style of its own; make sure it is left fully visible.
    if (flag && flag.isConnected) {
      flag.style.removeProperty("opacity");
      flag.style.removeProperty("transform");
      flag.style.removeProperty("transform-origin");
    }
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
  board: HTMLElement;
  piece: HTMLElement;
  img: HTMLElement;
  top: HTMLElement;
  low: HTMLElement;
  S: number;
  row: number;
  col: number;
  knock: boolean;
  extra: Element[];
  flag: HTMLElement | null;
}

function edgeX(col: number, scale: number) {
  const d = ((scale - 1) / 2) * 100;
  return col === 0 ? `${d}%` : col === 7 ? `${-d}%` : "0%";
}

/** On the top row there is no room to jump without leaving the board, so the piece rises
 *  toward the viewer instead: it grows with its top edge pinned (origin is 50% 92%). */
function pinTop(scale: number) {
  return `${0.92 * (scale - 1) * 100}%`;
}


/** Unfurl the banner from its top edge. */
function unfurl(tl: Timeline, flag: HTMLElement | null, at: number) {
  if (!flag) return;
  utils.set(flag, { opacity: 0, scaleY: 0.05, rotate: -8, transformOrigin: "50% 0%" });
  tl.add(flag, { opacity: [{ to: 1, duration: 60 }], scaleY: { to: 1, duration: 170, ease: "outCubic" }, rotate: { to: 0, duration: 200, ease: "outSine" } }, at);
}

/** Magic circle seen in perspective at the piece's base: rune bands, ticks and a star,
 *  with the outer and inner parts turning opposite ways. */
function magicCircle(parent: HTMLElement, tone: string, span: number) {
  const c = canvas(parent, span, `fx-canvas fx-circle ${tone}`, 0.28);
  const flat = svgEl("g", { transform: "scale(1 0.5)" }, c);
  const R = span / 2 - 0.05;
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.98, fill: radial(c, tone === "teal" ? "#5ff2e2" : "#5aa2ff", R, 0.45) }, flat);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.97, class: "mc-halo" }, flat);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.7, class: "mc-halo" }, flat);
  const outer = svgEl("g", { class: "fx-spin" }, flat);
  svgEl("circle", { cx: 0, cy: 0, r: R, class: "mc-line" }, outer);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.9, class: "mc-line thin" }, outer);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.95, class: "mc-runes" }, outer);
  const glyphs = ["M-1 -1 L0 1 L1 -1", "M-1 0 H1 M0 -1 V1", "M-0.8 -1 V1 M0.8 -1 V1", "M-1 1 L0 -1 L1 1 M-0.5 0 H0.5", "M0 -1 V1 M-1 -0.3 L0 -1 L1 -0.3"];
  const n = 24;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const g = svgEl("g", { transform: `translate(${(Math.cos(a) * R * 0.95).toFixed(3)} ${(Math.sin(a) * R * 0.95).toFixed(3)}) rotate(${((a * 180) / Math.PI + 90).toFixed(1)}) scale(${(R * 0.035).toFixed(3)})` }, outer);
    svgEl("path", { d: glyphs[i % glyphs.length], class: "mc-glyph" }, g);
  }
  const inner = svgEl("g", { class: "fx-spin" }, flat);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.72, class: "mc-line" }, inner);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.66, class: "mc-ticks" }, inner);
  const star = (k: number) =>
    Array.from({ length: 4 }, (_, i) => {
      const a = ((i * 90 + k) * Math.PI) / 180;
      return `${(Math.cos(a) * R * 0.62).toFixed(3)} ${(Math.sin(a) * R * 0.62).toFixed(3)}`;
    }).join(" L");
  svgEl("path", { d: `M${star(0)} Z M${star(45)} Z`, class: "mc-line thin" }, inner);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.36, class: "mc-line thin" }, inner);
  svgEl("circle", { cx: 0, cy: 0, r: R * 0.3, class: "mc-runes" }, inner);
  return { c, outer, inner };
}

/** Light rays fanning out across the board from the piece, under the pieces. */
function rays(parent: HTMLElement, span: number) {
  const c = canvas(parent, span, "fx-canvas fx-rays", 0.28);
  const fill = radial(c, "#8ff7ec", span / 2, 0.55);
  svgEl("ellipse", { cx: 0, cy: 0, rx: span * 0.36, ry: span * 0.29, fill: radial(c, "#3fd8c6", span * 0.36, 0.32) }, c);
  const g = svgEl("g", {}, c);
  const L = span / 2;
  const N = 44;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + Math.sin(i * 7.3) * 0.05;
    const w = i % 5 === 0 ? 0.045 : i % 2 ? 0.012 : 0.022;
    const len = L * (0.55 + 0.45 * Math.abs(Math.sin(i * 2.17)));
    const p = (d: number) => `${(Math.cos(a + d) * len).toFixed(3)} ${(Math.sin(a + d) * len * 0.8).toFixed(3)}`;
    svgEl("path", { d: `M0 0 L${p(-w)} L${p(w)} Z`, fill }, g);
  }
  return { c, g };
}

/** A wide glowing ring with sparks, flattened like the circle. */
function wideRing(parent: HTMLElement, span: number) {
  const c = canvas(parent, span, "fx-canvas fx-wide", 0.28);
  const flat = svgEl("g", { transform: "scale(1 0.82)" }, c);
  const g = svgEl("g", { class: "fx-spin" }, flat);
  const r = span / 2 - 0.3;
  svgEl("circle", { cx: 0, cy: 0, r, class: "wr-glow" }, g);
  svgEl("circle", { cx: 0, cy: 0, r, class: "wr-core" }, g);
  svgEl("circle", { cx: 0, cy: 0, r: r * 1.02, class: "wr-sparks" }, g);
  svgEl("circle", { cx: 0, cy: 0, r: r * 0.97, class: "wr-sparks b" }, g);
  return { c, g };
}

/** Royal Awakening: a rune circle opens under the piece, the piece rises and lands hard,
 *  the board shakes, light rays and a wide ring burst across the board and every piece hops
 *  as the wave reaches it, then the banner unfurls. One second. */
function buildBrilliant(tl: Timeline, { board, piece, img, top, low, S, row, col, knock, extra, flag }: Ctx) {
  const topRow = row === 0;
  const peak = topRow ? 1.1 : 1.05;
  const air = topRow ? pinTop(peak) : "-34%";
  const glow = aura(piece, img, "teal");
  const halo = aura(piece, img, "teal halo");
  extra.push(glow, halo);
  const body = [img, glow, halo];
  const shadow = el("div", "fx-shadow", low);
  const ray = rays(low, 9);
  const wide = wideRing(low, 7.6);
  const circle = magicCircle(low, "teal", 2.6);
  const flash = el("div", "fx-floor fx-flash-teal", low);
  const rise = Array.from({ length: 10 }, () => el("span", "fx-mote teal", top));
  // A thin front that crosses the whole board from any square, in step with the hops.
  const wave = canvas(low, 21);
  const front = svgEl("circle", { cx: 0, cy: 0, r: 1, "stroke-width": 2, class: "fx-ring-c white" }, wave);
  const trails = Array.from({ length: 18 }, (_, i) => el("span", `fx-mote ${i % 4 === 3 ? "white" : "teal"}`, top));
  utils.set([flash, glow, halo, ...rise, ...trails, front, circle.c, ray.c, wide.c], { opacity: 0 });
  utils.set(front, { scale: 0.4 });
  utils.set(circle.c, { scale: 0.3 });
  utils.set(wide.c, { scale: 0.15 });
  utils.set(ray.c, { scale: 0.5 });
  utils.set(shadow, { opacity: 0.5 });
  utils.set(body, { willChange: "transform", transformOrigin: "50% 92%" });
  unfurl(tl, flag, 640);

  const IMPACT = 370;
  const MS_PER_SQ = 42;
  tl
    // Phase 1, magical formation (0-150): the rune circle opens and particles rise from it.
    .add(circle.c, { scale: { to: 1, duration: 160, ease: "outBack(1.4)" }, opacity: [{ to: 1, duration: 120 }, { to: 1, duration: 660 }, { to: 0, duration: 200, ease: "inQuad" }] }, 0)
    .add(circle.outer, { rotate: 90, duration: 980, ease: "linear" }, 0)
    .add(circle.inner, { rotate: -120, duration: 980, ease: "linear" }, 0)
    .add(
      rise,
      {
        x: (_: unknown, i = 0) => Math.cos((i / 10) * Math.PI * 2) * S * 0.9,
        y: [{ from: S * 0.3 + Math.random() * 2, to: -S * 0.8, duration: 420, ease: "outSine" }],
        scale: [{ from: 0.5, to: 1, duration: 100 }, { to: 0, duration: 320, ease: "inQuad" }],
        opacity: [{ to: 1, duration: 80 }, { to: 0, duration: 340, ease: "inQuad" }],
        duration: 420,
      },
      stagger(16, { start: 0 }),
    )
    // Phase 2, ascension (130-300): the piece rises in a turquoise aura; its shadow stays below.
    .add(body, { translateY: { to: air, duration: 170, ease: "outCubic" }, scale: { to: peak, duration: 170, ease: "outCubic" }, translateX: { to: edgeX(col, peak), duration: 170, ease: "outCubic" } }, 130)
    .add([glow, halo], { opacity: [{ to: 1, duration: 140 }, { to: 1, duration: 360 }, { to: 0, duration: 300, ease: "inQuad" }] }, 130)
    .add(shadow, { scale: { to: 0.6, duration: 170, ease: "outCubic" }, opacity: { to: 0.28, duration: 170 } }, 130)
    // Phase 3, impact (300-370): it slams into the circle.
    .add(body, { translateY: { to: "0%", duration: 70, ease: "inQuart" }, scale: { to: 1, duration: 70, ease: "inQuart" }, translateX: { to: "0%", duration: 70, ease: "inQuart" } }, 300)
    .add(shadow, { scale: { to: 1, duration: 70, ease: "inQuart" }, opacity: [{ to: 0.6, duration: 70 }, { to: 0, duration: 300 }] }, 300)
    .add(body, { scaleY: [{ to: 0.96, duration: 60, ease: "outQuad" }, { to: 1, duration: 90, ease: "outQuart" }], scaleX: [{ to: 1.03, duration: 60, ease: "outQuad" }, { to: 1, duration: 90, ease: "outQuart" }] }, IMPACT)
    .add(flash, { scale: [0.4, 2.2], opacity: [1, 0], duration: 320, ease: "outExpo" }, IMPACT)
    .add(circle.c, { scale: [{ to: 1.12, duration: 70, ease: "outQuad" }, { to: 1, duration: 160, ease: "outQuad" }] }, IMPACT)
    // Phase 4, shockwave (370-990): rays and the wide ring burst out, the front crosses the board.
    .add(ray.c, { scale: { to: 1, duration: 260, ease: "outCubic" }, rotate: { from: -6, to: 8, duration: 610, ease: "linear" }, opacity: [{ to: 1, duration: 90 }, { to: 1, duration: 300 }, { to: 0, duration: 220, ease: "inQuad" }] }, IMPACT)
    .add(wide.c, { scale: [{ to: 1, duration: 300, ease: "outCubic" }, { to: 1.06, duration: 310, ease: "linear" }], opacity: [{ to: 1, duration: 60 }, { to: 1, duration: 330 }, { to: 0, duration: 220, ease: "inQuad" }] }, IMPACT)
    .add(front, { scale: { from: 0.4, to: 10.5, ease: "linear" }, opacity: [{ to: 0.9, duration: 1 }, { to: 0, duration: 440, ease: "inQuad" }], duration: 441 }, IMPACT)
    .add(
      trails,
      {
        x: (_: unknown, i = 0) => Math.cos((i / 18) * Math.PI * 2 + 0.2) * S * utils.random(2.4, 3.8, 2),
        y: (_: unknown, i = 0) => Math.sin((i / 18) * Math.PI * 2 + 0.2) * S * utils.random(1.7, 2.8, 2) + S * 0.28,
        scale: [{ from: 0.6, to: 1.2, duration: 80 }, { to: 0, duration: 340, ease: "inQuad" }],
        opacity: [{ to: 1, duration: 40 }, { to: 1, duration: 220 }, { to: 0, duration: 180 }],
        duration: 440,
        ease: "outQuad",
      },
      stagger(6, { start: IMPACT + 20, from: "random" }),
    );
  if (knock) {
    tl.add(board, { translateX: [0, 3, -3, 2, -1, 0], translateY: [0, 2, -2, 1, 0], duration: 160, ease: "linear" }, IMPACT);
  }
  // Every other piece hops when the wave reaches it, lower the further away it is.
  const others = [...board.querySelectorAll<HTMLElement>(".piece img")].filter((x) => x !== img);
  for (const o of others) {
    const p = o.parentElement as HTMLElement;
    const c = Math.round(p.offsetLeft / S);
    const r = Math.round(p.offsetTop / S);
    const d = Math.hypot(c - col, r - row);
    if (!d) continue;
    const h = Math.max(4, 20 * (1 - (d - 1) / 9.5));
    utils.set(o, { willChange: "transform" });
    tl.add(o, { translateY: [{ to: `-${h.toFixed(1)}%`, duration: 85, ease: "outQuad" }, { to: "0%", duration: 115, ease: "inQuad" }] }, IMPACT + d * MS_PER_SQ);
  }
}

/** Rising Power: a blue rune circle forms, sparks orbit, the piece levitates in a blue aura
 *  with a wisp of energy curling up, then lands with a controlled pulse. One second. */
function buildGreat(tl: Timeline, { piece, img, top, low, S, row, col, extra, flag }: Ctx) {
  const topRow = row === 0;
  const lift = topRow ? 1.06 : 1;
  const up = topRow ? pinTop(lift) : "-18%";
  const glow = aura(piece, img, "blue");
  const halo = aura(piece, img, "blue halo");
  extra.push(glow, halo);
  const body = [img, glow, halo];
  const shadow = el("div", "fx-shadow", low);
  const circle = magicCircle(low, "blue", 2.2);
  const floor = el("div", "fx-floor fx-blue", low);
  const pulseCv = canvas(low, 3.6, "fx-canvas", 0.28);
  const pulse = svgEl("ellipse", { cx: 0, cy: 0, rx: 0.42, ry: 0.21, "stroke-width": 2.5, class: "fx-ring-c blue" }, pulseCv);
  const disc = el("div", "fx-floor fx-blue", low);
  // Sparks orbiting the piece: they sit on a ring that turns.
  const orbit = el("div", "fx-orbit", top);
  const sparks = Array.from({ length: 6 }, (_, i) => {
    const m = el("span", "fx-mote blue", orbit);
    const a = (i / 6) * Math.PI * 2;
    m.style.left = `${46 + Math.cos(a) * 44}%`;
    m.style.top = `${46 + Math.sin(a) * 44}%`;
    return m;
  });
  // The wisp: a ribbon of energy curling up out of the piece, with a soft glow under it.
  const wispCv = canvas(top, 3, "fx-canvas fx-wisp", -0.45);
  const W = "M-0.05 0.55 C-0.2 0.3 0.1 0.15 0.05 -0.05 C0 -0.3 -0.25 -0.35 -0.1 -0.62 C0 -0.8 0.3 -0.85 0.42 -1.05";
  const W2 = "M0.12 0.5 C0.3 0.25 -0.05 0.05 0.12 -0.15 C0.25 -0.3 0.35 -0.45 0.2 -0.7";
  const wisps = [
    svgEl("path", { d: W, class: "fx-spiral glow" }, wispCv),
    svgEl("path", { d: W, class: "fx-spiral core" }, wispCv),
    svgEl("path", { d: W2, class: "fx-spiral glow thin" }, wispCv),
    svgEl("path", { d: W2, class: "fx-spiral core thin" }, wispCv),
  ];
  const scatter = Array.from({ length: 10 }, () => el("span", "fx-mote blue", top));
  utils.set([pulse, disc, glow, halo, floor, orbit, ...scatter, circle.c], { opacity: 0 });
  utils.set(circle.c, { scale: 0.4 });
  utils.set(pulse, { scale: 0.8 });
  utils.set(shadow, { opacity: 0.5 });
  utils.set(body, { willChange: "transform", transformOrigin: "50% 92%" });
  const drawn = createDrawable(wisps);
  unfurl(tl, flag, 600);

  tl
    // Phase 1, energy formation (0-200): the rune circle opens and sparks start to orbit.
    .add(circle.c, { scale: { to: 1, duration: 200, ease: "outCubic" }, opacity: [{ to: 1, duration: 160 }, { to: 1, duration: 600 }, { to: 0, duration: 200, ease: "inQuad" }] }, 0)
    .add(circle.outer, { rotate: 80, duration: 960, ease: "linear" }, 0)
    .add(circle.inner, { rotate: -110, duration: 960, ease: "linear" }, 0)
    .add(orbit, { rotate: 300, duration: 900, ease: "linear" }, 0)
    .add(orbit, { opacity: [{ to: 1, duration: 160 }, { to: 1, duration: 340 }, { to: 0, duration: 200 }] }, 0)
    .add(sparks, { scale: [{ from: 0.4, to: 1, duration: 200 }] }, 0)
    // Phase 2, levitation (200-450): the piece rises in a blue aura and the wisp curls up from it.
    .add(body, { translateY: { to: up, duration: 250, ease: "outCubic" }, ...(topRow ? { scale: { to: lift, duration: 250, ease: "outCubic" }, translateX: { to: edgeX(col, lift), duration: 250, ease: "outCubic" } } : {}) }, 200)
    .add([glow, halo], { opacity: [{ to: 1, duration: 160 }, { to: 1, duration: 420 }, { to: 0, duration: 260, ease: "inQuad" }] }, 140)
    .add(floor, { opacity: [{ to: 0.75, duration: 200 }, { to: 0.75, duration: 300 }, { to: 0, duration: 300 }] }, 100)
    .add(shadow, { scale: { to: 0.7, duration: 250, ease: "outCubic" }, opacity: { to: 0.3, duration: 250 } }, 200)
    .add(circle.c, { scale: { to: 1.12, duration: 250, ease: "outSine" } }, 200)
    .add(drawn, { draw: [{ to: "0 1", duration: 260, ease: "outQuad" }, { to: "0 1", duration: 220 }, { to: "1 1", duration: 220, ease: "inQuad" }] }, stagger(30, { start: 200 }))
    // Phase 3, landing (450-650): a smooth descent, then a controlled pulse and sparks at the base.
    .add(body, { translateY: { to: "0%", duration: 180, ease: "inOutCubic" }, ...(topRow ? { scale: { to: 1, duration: 180, ease: "inOutCubic" }, translateX: { to: "0%", duration: 180, ease: "inOutCubic" } } : {}) }, 450)
    .add(shadow, { scale: { to: 1, duration: 180 }, opacity: [{ to: 0.55, duration: 180 }, { to: 0, duration: 250 }] }, 450)
    .add(circle.c, { scale: { to: 1, duration: 180, ease: "inOutCubic" } }, 450)
    .label("land", 630)
    .add(pulse, { scale: { from: 0.8, to: 3.6 }, opacity: [{ to: 1, duration: 1 }, { to: 0, duration: 329, ease: "inQuad" }], duration: 330, ease: "outExpo" }, "land")
    .add(disc, { scale: [0.5, 1.4], opacity: [0.7, 0], duration: 300, ease: "outCubic" }, "land")
    .add(
      scatter,
      {
        x: (_: unknown, i = 0) => Math.cos((i / 10) * Math.PI * 2) * S * utils.random(0.6, 0.95, 2),
        y: (_: unknown, i = 0) => Math.sin((i / 10) * Math.PI * 2) * S * utils.random(0.25, 0.45, 2) + S * 0.32,
        scale: [{ from: 0.5, to: 1, duration: 60 }, { to: 0, duration: 240, ease: "inQuad" }],
        opacity: [{ to: 1, duration: 40 }, { to: 0, duration: 260, ease: "inQuad" }],
        duration: 300,
        ease: "outCubic",
      },
      stagger(5, { start: "land" }),
    );
}

/** Reduced motion: no movement, only a short glow on the square. */
function buildReduced(tl: Timeline, kind: MoveFxKind, low: HTMLElement) {
  const glow = el("div", `fx-floor ${kind === "brilliant" ? "fx-teal" : "fx-blue"}`, low);
  utils.set(glow, { opacity: 0, scale: 1.1 });
  tl.add(glow, { opacity: [{ to: 0.75, duration: 180 }, { to: 0, duration: 420 }], ease: "linear" }, 0);
}
