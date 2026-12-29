// Durable Object for the work that doesn't fit in a normal Worker request: limits that must be counted
// in one place, and CPU-heavy jobs (scrypt, replaying Lichess games) that are over the Worker CPU limit
// on Cloudflare's free plan. There is one object per visitor IP, plus one named "lichess".
import { DurableObject } from "cloudflare:workers";
import { countHit, limitFor, type Bucket } from "../server/limits";
import { checkPassword, hashPassword } from "../server/passwords";
import { refillFromLichess } from "../server/puzzles";
import { D1Store } from "./d1-store";

export class Guard extends DurableObject<Env> {
  async allow(bucket: Bucket): Promise<boolean> {
    const r = countHit((await this.ctx.storage.get<number[]>(bucket)) ?? [], bucket);
    if (r.ok) {
      await this.ctx.storage.put(bucket, r.hits);
      // Forget this visitor once every window has passed.
      const windows = (["teacher", "note", "auth"] as const).map((b) => limitFor(b).windowMs);
      await this.ctx.storage.setAlarm(Date.now() + Math.max(...windows));
    }
    return r.ok;
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
  hash(pw: string) {
    return hashPassword(pw);
  }
  check(pw: string, stored: string) {
    return checkPassword(pw, stored);
  }
  refill(target: number) {
    return refillFromLichess(new D1Store(this.env.DB), target);
  }
}
