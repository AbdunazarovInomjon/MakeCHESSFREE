// Client for the Rookwise server's account endpoints.
import type { GameSummaryRec } from "./profile";

export interface AppUser {
  id: string;
  email: string;
  name: string;
}
export type AccountSource = "chesscom" | "lichess" | "pgn";
export interface SavedAccount {
  id: string;
  source: AccountSource;
  username: string;
  games: number;
}
export interface SavedReport {
  text: string;
  games: number;
  created_at: string;
}

export interface PuzzleData {
  id: string;
  fen: string;
  lastMove: string | null;
  moves: string[];
  rating: number;
  themes: string[];
  source: "lichess" | "games";
  url: string | null;
}
export interface PuzzleStatsData {
  rating: number;
  games: number;
  wins: number;
  streak: number;
  best_streak: number;
  seededFrom?: number | null;
}
export interface PuzzleAttemptData {
  puzzle_id: string;
  solved: boolean;
  rating_after: number;
  puzzle_rating: number;
  created_at: string;
}

const base = `${import.meta.env.BASE_URL}api`;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${base}${path}`, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const ct = res.headers.get("content-type") ?? "";
  const body = ct.includes("json") ? await res.json() : { error: await res.text() };
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status}).`);
  return body as T;
}

export const api = {
  me: () => call<{ user: AppUser | null; storage?: string }>("/me"),
  signup: (email: string, password: string, name: string) =>
    call<{ user: AppUser }>("/auth/signup", { method: "POST", body: JSON.stringify({ email, password, name }) }),
  login: (email: string, password: string) => call<{ user: AppUser }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  logout: () => call<{ ok: true }>("/auth/logout", { method: "POST" }),
  accounts: () => call<{ accounts: SavedAccount[] }>("/accounts"),
  addAccount: (source: AccountSource, username: string) =>
    call<{ account: SavedAccount }>("/accounts", { method: "POST", body: JSON.stringify({ source, username }) }),
  deleteAccount: (id: string) => call<{ ok: true }>(`/accounts/${id}`, { method: "DELETE" }),
  analyses: (id: string) => call<{ account: SavedAccount; analyses: GameSummaryRec[]; report: SavedReport | null }>(`/accounts/${id}/analyses`),
  saveAnalysis: (id: string, summary: GameSummaryRec) =>
    call<{ ok: true }>(`/accounts/${id}/analyses`, { method: "POST", body: JSON.stringify({ summary }) }),
  nextPuzzle: (q: Record<string, string>) =>
    call<{ puzzle: PuzzleData; target: number; rating: number }>(`/puzzles/next?${new URLSearchParams(q)}`),
  puzzleStats: () => call<{ stats: PuzzleStatsData; history: PuzzleAttemptData[] }>("/puzzles/stats"),
  setPuzzleRating: (rating: number | null) =>
    call<{ stats: PuzzleStatsData }>("/puzzles/stats", { method: "PUT", body: JSON.stringify({ rating }) }),
  puzzleResult: (id: string, solved: boolean) =>
    call<{ rated: boolean; delta: number; stats: PuzzleStatsData }>(`/puzzles/${encodeURIComponent(id)}/result`, {
      method: "POST",
      body: JSON.stringify({ solved }),
    }),
  /** Stream the AI coach report; calls onText with the text so far. */
  async report(id: string, onText: (t: string) => void): Promise<string> {
    const res = await fetch(`${base}/accounts/${id}/report`, { method: "POST", credentials: "same-origin" });
    if (!res.ok || !res.body) throw new Error((await res.text()) || `Request failed (${res.status}).`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += dec.decode(value, { stream: true });
      onText(text);
    }
    return text;
  },
};

export const SOURCE_LABEL: Record<AccountSource, string> = { chesscom: "Chess.com", lichess: "Lichess", pgn: "PGN player" };
