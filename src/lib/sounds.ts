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
  brilliant() {
    const c = ac();
    if (!c) return;
    [784, 988, 1175, 1568].forEach((f, i) => tone(c, c.currentTime + i * 0.07, f, 0.5, "sine", 0.12));
    tone(c, c.currentTime + 0.3, 2349, 0.6, "sine", 0.05);
  },
  great() {
    const c = ac();
    if (!c) return;
    [659, 880].forEach((f, i) => tone(c, c.currentTime + i * 0.08, f, 0.35, "triangle", 0.12));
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
