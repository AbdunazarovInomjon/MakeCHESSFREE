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
  move() {
    const c = ac();
    if (c) knock(c, c.currentTime, 900, 0.9);
  },
  capture() {
    const c = ac();
    if (!c) return;
    knock(c, c.currentTime, 700, 1);
    knock(c, c.currentTime + 0.045, 1300, 0.6);
  },
  check() {
    const c = ac();
    if (!c) return;
    knock(c, c.currentTime, 900, 0.8);
    tone(c, c.currentTime + 0.02, 740, 0.18, "triangle", 0.12);
    tone(c, c.currentTime + 0.1, 988, 0.22, "triangle", 0.1);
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
