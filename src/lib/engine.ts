// Thin UCI wrapper around the Stockfish WASM build running in a Web Worker.

export type Score = { type: "cp" | "mate"; value: number };

export interface EngineLine {
  multipv: number;
  depth: number;
  /** Score from the side-to-move's point of view. */
  score: Score;
  /** Principal variation in UCI notation. */
  pv: string[];
}

export interface EngineResult {
  fen: string;
  depth: number;
  lines: EngineLine[];
  bestMove: string | null;
}

export interface AnalyzeOptions {
  depth?: number;
  multipv?: number;
  movetime?: number;
  onUpdate?: (partial: EngineResult) => void;
}

interface Job {
  fen: string;
  opts: AnalyzeOptions;
  resolve: (r: EngineResult) => void;
  reject: (e: unknown) => void;
  cancelled: boolean;
}

export type EngineFlavor = "lite" | "full";
export const ENGINE_FLAVORS: Record<EngineFlavor, { label: string; file: string }> = {
  lite: { label: "Stockfish 19 Lite (fast, 2 MB)", file: "stockfish-19-lite-single.js" },
  full: { label: "Stockfish 19 Full (strongest, ~95 MB download)", file: "stockfish-19-single.js" },
};

export class Engine {
  private worker: Worker;
  private ready: Promise<void>;
  private listeners = new Set<(line: string) => void>();
  private chain: Promise<unknown> = Promise.resolve();
  private running: Job | null = null;
  private pending: Job[] = [];
  private multipv = 1;

  constructor(flavor: EngineFlavor = "lite") {
    this.worker = new Worker(`${import.meta.env.BASE_URL}engine/${ENGINE_FLAVORS[flavor].file}`);
    this.worker.onmessage = (e: MessageEvent) => {
      const text = typeof e.data === "string" ? e.data : String(e.data);
      for (const line of text.split("\n")) {
        if (line) this.listeners.forEach((l) => l(line));
      }
    };
    this.ready = (async () => {
      this.send("uci");
      await this.waitFor((l) => l === "uciok");
      this.send("setoption name Hash value 32");
      this.send("isready");
      await this.waitFor((l) => l === "readyok");
    })();
  }

  private send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  private waitFor(pred: (line: string) => boolean): Promise<string> {
    return new Promise((resolve) => {
      const fn = (line: string) => {
        if (pred(line)) {
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  /**
   * Cancel the running search and anything still queued. Their promises resolve
   * with whatever was found so far (queued jobs resolve with no lines).
   */
  stop() {
    for (const j of this.pending) j.cancelled = true;
    if (this.running) {
      this.running.cancelled = true;
      this.send("stop");
    }
  }

  /** Queue an analysis. Calls are serialized; use `stop()` to cut the current one short. */
  analyze(fen: string, opts: AnalyzeOptions = {}): Promise<EngineResult> {
    return new Promise<EngineResult>((resolve, reject) => {
      const job: Job = { fen, opts, resolve, reject, cancelled: false };
      this.pending.push(job);
      this.chain = this.chain.then(() => this.run(job)).catch(() => undefined);
    });
  }

  private async run(job: Job) {
    await this.ready;
    this.pending = this.pending.filter((j) => j !== job);
    const { fen, opts } = job;
    if (job.cancelled) {
      job.resolve({ fen, depth: 0, lines: [], bestMove: null });
      return;
    }
    const multipv = opts.multipv ?? 1;
    if (multipv !== this.multipv) {
      this.send(`setoption name MultiPV value ${multipv}`);
      this.multipv = multipv;
    }
    this.running = job;
    const lines = new Map<number, EngineLine>();
    let depth = 0;
    const snapshot = (bestMove: string | null): EngineResult => ({
      fen,
      depth,
      bestMove,
      lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv),
    });

    let lastEmit = 0;
    const done = new Promise<EngineResult>((resolve) => {
      const fn = (line: string) => {
        if (line.startsWith("info ") && line.includes(" pv ") && !line.includes("bound")) {
          const parsed = parseInfo(line);
          if (parsed) {
            lines.set(parsed.multipv, parsed);
            depth = Math.max(depth, parsed.depth);
            const now = performance.now();
            if (opts.onUpdate && parsed.multipv === multipv && now - lastEmit > 60) {
              lastEmit = now;
              opts.onUpdate(snapshot(null));
            }
          }
        } else if (line.startsWith("info depth 0 score")) {
          // Terminal position (mate or stalemate).
          const m = line.match(/score (cp|mate) (-?\d+)/);
          if (m) lines.set(1, { multipv: 1, depth: 0, score: { type: m[1] as "cp" | "mate", value: +m[2] }, pv: [] });
        } else if (line.startsWith("bestmove")) {
          this.listeners.delete(fn);
          const bm = line.split(" ")[1];
          resolve(snapshot(bm && bm !== "(none)" ? bm : null));
        }
      };
      this.listeners.add(fn);
    });

    this.send("ucinewgame");
    this.send(`position fen ${fen}`);
    if (opts.movetime) this.send(`go movetime ${opts.movetime}`);
    else this.send(`go depth ${opts.depth ?? 16}`);

    const result = await done;
    this.running = null;
    opts.onUpdate?.(result);
    job.resolve(result);
  }

  destroy() {
    this.worker.terminate();
  }
}

function parseInfo(line: string): EngineLine | null {
  const tok = line.split(" ");
  let depth = 0;
  let multipv = 1;
  let score: Score | null = null;
  let pv: string[] = [];
  for (let i = 0; i < tok.length; i++) {
    switch (tok[i]) {
      case "depth":
        depth = +tok[++i];
        break;
      case "multipv":
        multipv = +tok[++i];
        break;
      case "score":
        score = { type: tok[i + 1] as "cp" | "mate", value: +tok[i + 2] };
        i += 2;
        break;
      case "pv":
        pv = tok.slice(i + 1);
        i = tok.length;
        break;
    }
  }
  if (!score || !pv.length) return null;
  return { depth, multipv, score, pv };
}

/** Win probability (0-100) for the side whose perspective `score` is in. */
export function winPercent(score: Score): number {
  if (score.type === "mate") return score.value > 0 ? 100 : 0;
  const cp = Math.max(-1500, Math.min(1500, score.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/**
 * Flip a score to the other side's point of view. "mate 0" means the side to
 * move is already checkmated; its mirror is stored as +0.5 ("has delivered mate").
 */
export function negate(s: Score): Score {
  if (s.type === "mate" && s.value === 0) return { type: "mate", value: 0.5 };
  return { type: s.type, value: -s.value };
}

/** Human-readable score, e.g. "+1.24" or "M3". Expects White's perspective. */
export function formatScore(s: Score | null | undefined): string {
  if (!s) return "…";
  if (s.type === "mate") {
    if (Math.abs(s.value) < 1) return "#";
    return `${s.value > 0 ? "" : "-"}M${Math.abs(s.value)}`;
  }
  const v = s.value / 100;
  return `${v > 0 ? "+" : ""}${v.toFixed(2)}`;
}
