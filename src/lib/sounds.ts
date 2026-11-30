// All sounds are synthesized at runtime with the Web Audio API (no audio files).

let ctx: AudioContext | null = null;
let muted = false;
try {
  muted = localStorage.getItem("rookwise.muted") === "1";
} catch {
  /* storage unavailable */
}

export function isMuted() {
  return muted;
}
export function setMuted(v: boolean) {
  muted = v;
  try {
    localStorage.setItem("rookwise.muted", v ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function ac(): AudioContext | null {
  if (muted) return null;
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      return null;
    }
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function knock(c: AudioContext, t: number, freq: number, gain = 0.5, dur = 0.07) {
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = c.createBufferSource();
  src.buffer = buf;
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq;
  bp.Q.value = 2.5;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(bp).connect(g).connect(c.destination);
  src.start(t);
}

let limit: { c: AudioContext; node: AudioNode } | null = null;
/** One shared limiter so overlapping knocks never clip. */
function limiter(c: AudioContext) {
  if (limit?.c === c) return limit.node;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -9;
  comp.knee.value = 4;
  comp.ratio.value = 12;
  comp.attack.value = 0.001;
  comp.release.value = 0.08;
  comp.connect(c.destination);
  limit = { c, node: comp };
  return comp;
}

/** A wooden piece set down on a wooden board: a short noise strike rung through a few
 *  resonant modes, plus a soft low thud from the board. `pitch` scales every mode, and
 *  `bright` adds the hard click on top for captures. Original synthesis. */
function wood(c: AudioContext, t: number, { pitch = 1, gain = 0.8, bright = 0 }: { pitch?: number; gain?: number; bright?: number } = {}) {
  const out = c.createGain();
  out.gain.value = gain * 4;
  out.connect(limiter(c));
  // The strike: a few milliseconds of noise.
  const len = Math.floor(c.sampleRate * 0.012);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  const modes: [number, number, number][] = [
    // frequency, Q, level
    [420, 9, 1],
    [1180, 14, 0.7],
    [2350, 18, 0.35],
    [3700, 20, 0.18],
  ];
  for (const [f, q, lv] of modes) {
    const src = c.createBufferSource();
    src.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = f * pitch;
    bp.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(lv * 6, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09 + 18 / f);
    src.connect(bp).connect(g).connect(out);
    src.start(t);
  }
  // The board's thud.
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(150 * pitch, t);
  o.frequency.exponentialRampToValueAtTime(70 * pitch, t + 0.06);
  const og = c.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.12, t + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
  o.connect(og).connect(out);
  o.start(t);
  o.stop(t + 0.1);
  if (bright > 0) {
    const src = c.createBufferSource();
    src.buffer = buf;
    const hp = c.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 2500;
    const g = c.createGain();
    g.gain.setValueAtTime(bright * 1.4, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    src.connect(hp).connect(g).connect(out);
    src.start(t);
  }
}

function tone(c: AudioContext, t: number, freq: number, dur: number, type: OscillatorType = "sine", gain = 0.15) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sounds = {
  /** A piece set down. */
  move() {
    const c = ac();
    if (c) wood(c, c.currentTime, { gain: 1 });
  },
  /** A harder, brighter knock: the taken piece is struck off. */
  capture() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    wood(c, t, { pitch: 1.12, gain: 0.95, bright: 0.8 });
    wood(c, t + 0.028, { pitch: 1.35, gain: 0.35, bright: 0.3 });
  },
  /** King and rook: two quick placements. */
  castle() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    wood(c, t, { gain: 0.7 });
    wood(c, t + 0.11, { pitch: 0.92, gain: 0.65 });
  },
  /** A placement with a short, clear two-note alert. */
  check() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    wood(c, t, { gain: 0.75 });
    tone(c, t + 0.03, 880, 0.14, "triangle", 0.09);
    tone(c, t + 0.1, 1175, 0.2, "triangle", 0.08);
  },
  /** A placement and a rising sparkle. */
  promote() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    wood(c, t, { gain: 0.75 });
    [784, 1047, 1319].forEach((f, k) => tone(c, t + 0.05 + k * 0.05, f, 0.25, "sine", 0.06));
  },
  /** Royal Awakening: a magical charge, a deep impact at 0.37s, a rolling wave, then a chime. */
  brilliant() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    // Charge: a rising, filtered shimmer.
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(1400, t + 0.34);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(600, t);
    lp.frequency.exponentialRampToValueAtTime(4000, t + 0.34);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.05, t + 0.28);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.37);
    o.connect(lp).connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.4);
    // Impact: a deep thump with a crack on top.
    const i = t + 0.37;
    const b = c.createOscillator();
    b.type = "sine";
    b.frequency.setValueAtTime(120, i);
    b.frequency.exponentialRampToValueAtTime(38, i + 0.35);
    const bg = c.createGain();
    bg.gain.setValueAtTime(0.5, i);
    bg.gain.exponentialRampToValueAtTime(0.0001, i + 0.45);
    b.connect(bg).connect(c.destination);
    b.start(i);
    b.stop(i + 0.5);
    knock(c, i, 260, 1, 0.12);
    // Wave: noise swept down through a bandpass as it rolls outward.
    const len = Math.floor(c.sampleRate * 0.45);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let k = 0; k < len; k++) d[k] = (Math.random() * 2 - 1) * Math.pow(1 - k / len, 2);
    const n = c.createBufferSource();
    n.buffer = buf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(2400, i + 0.03);
    bp.frequency.exponentialRampToValueAtTime(300, i + 0.45);
    const ng = c.createGain();
    ng.gain.value = 0.22;
    n.connect(bp).connect(ng).connect(c.destination);
    n.start(i + 0.03);
    // Chime as the banner unfurls.
    [1568, 2093, 2637].forEach((f, k) => tone(c, t + 0.8 + k * 0.05, f, 0.6, "sine", 0.06));
  },
  /** Rising Power: a soft rising tone, a clean landing, then a short crystalline chime. */
  great() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(440, t + 0.05);
    o.frequency.exponentialRampToValueAtTime(990, t + 0.45);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.09, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.55);
    knock(c, t + 0.62, 900, 0.8, 0.06);
    [1760, 2637].forEach((f, k) => tone(c, t + 0.66 + k * 0.06, f, 0.4, "sine", 0.06));
  },
  blunder() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(70, t + 0.45);
    const g = c.createGain();
    g.gain.setValueAtTime(0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    const lp = c.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    o.connect(lp).connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.55);
    knock(c, t, 180, 1, 0.15);
  },
  mate() {
    const c = ac();
    if (!c) return;
    const t = c.currentTime;
    knock(c, t, 500, 1, 0.12);
    [523, 659, 784].forEach((f) => tone(c, t + 0.12, f, 1.2, "triangle", 0.09));
    [1047].forEach((f) => tone(c, t + 0.35, f, 1.0, "sine", 0.07));
  },
};
