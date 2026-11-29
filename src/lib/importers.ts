// Game import through the official public APIs of Chess.com and Lichess.
// Chess.com: https://www.chess.com/news/view/published-data-api
// Lichess:   https://lichess.org/api#tag/Games/operation/apiGamesUser

export interface GameSummary {
  id: string;
  source: "chesscom" | "lichess";
  white: string;
  black: string;
  whiteRating?: number;
  blackRating?: number;
  result: string; // "1-0", "0-1", "1/2-1/2"
  timeClass: string;
  date: number; // ms
  url?: string;
  pgn: string;
}

export async function chessComArchives(username: string): Promise<string[]> {
  const res = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games/archives`);
  if (res.status === 404) throw new Error(`No Chess.com player named "${username}".`);
  if (!res.ok) throw new Error(`Chess.com returned ${res.status}.`);
  const data = (await res.json()) as { archives: string[] };
  return data.archives ?? [];
}

export async function chessComMonth(archiveUrl: string): Promise<GameSummary[]> {
  const res = await fetch(archiveUrl);
  if (!res.ok) throw new Error(`Chess.com returned ${res.status}.`);
  const data = (await res.json()) as { games: any[] };
  return (data.games ?? [])
    .filter((g) => g.pgn && (g.rules ?? "chess") === "chess")
    .map((g) => {
      const wr = g.white?.result;
      const br = g.black?.result;
      const result = wr === "win" ? "1-0" : br === "win" ? "0-1" : "1/2-1/2";
      return {
        id: g.uuid ?? g.url,
        source: "chesscom" as const,
        white: g.white?.username ?? "White",
        black: g.black?.username ?? "Black",
        whiteRating: g.white?.rating,
        blackRating: g.black?.rating,
        result,
        timeClass: g.time_class ?? "",
        date: (g.end_time ?? 0) * 1000,
        url: g.url,
        pgn: g.pgn,
      };
    })
    .reverse();
}

export async function lichessGames(username: string, max = 30): Promise<GameSummary[]> {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${max}&pgnInJson=true&opening=true`;
  const res = await fetch(url, { headers: { Accept: "application/x-ndjson" } });
  if (res.status === 404) throw new Error(`No Lichess player named "${username}".`);
  if (res.status === 429) throw new Error("Lichess is rate-limiting requests. Wait a minute and try again.");
  if (!res.ok) throw new Error(`Lichess returned ${res.status}.`);
  const text = await res.text();
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((g) => g.variant === "standard" && g.pgn)
    .map((g) => ({
      id: g.id,
      source: "lichess" as const,
      white: g.players?.white?.user?.name ?? (g.players?.white?.aiLevel ? `Stockfish ${g.players.white.aiLevel}` : "White"),
      black: g.players?.black?.user?.name ?? (g.players?.black?.aiLevel ? `Stockfish ${g.players.black.aiLevel}` : "Black"),
      whiteRating: g.players?.white?.rating,
      blackRating: g.players?.black?.rating,
      result: g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : "1/2-1/2",
      timeClass: g.speed ?? "",
      date: g.createdAt ?? 0,
      url: `https://lichess.org/${g.id}`,
      pgn: g.pgn,
    }));
}
