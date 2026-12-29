// Per-visitor request limits, so a public site can't run up the AI bill or be used to guess passwords.
const HOUR = 60 * 60 * 1000;

export type Bucket = "teacher" | "note" | "auth";

export function limitFor(bucket: Bucket): { max: number; windowMs: number } {
  switch (bucket) {
    case "teacher":
      return { max: Number(process.env.TEACHER_RATE_LIMIT || 30), windowMs: HOUR };
    case "note":
      return { max: Number(process.env.COACH_NOTE_RATE_LIMIT || 150), windowMs: HOUR };
    case "auth":
      return { max: 20, windowMs: HOUR / 4 };
  }
}

/** Sliding window: the hits still inside it, plus this one when it is allowed. */
export function countHit(hits: number[], bucket: Bucket, now = Date.now()): { ok: boolean; hits: number[] } {
  const { max, windowMs } = limitFor(bucket);
  const recent = hits.filter((t) => now - t < windowMs);
  if (recent.length >= max) return { ok: false, hits: recent };
  return { ok: true, hits: [...recent, now] };
}
