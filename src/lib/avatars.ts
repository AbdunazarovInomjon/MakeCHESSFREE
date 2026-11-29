// Player profile pictures. Chess.com's public API returns an avatar URL per player
// (https://api.chess.com/pub/player/{username}); Lichess has no profile pictures,
// so those players (and anyone without an avatar) get a placeholder.
const cache = new Map<string, Promise<string | null>>();

export type AvatarSource = "chesscom" | "lichess" | "other";

/** Guess where a game was played from its PGN headers. */
export function sourceFromHeaders(h: Record<string, string>): AvatarSource {
  const site = `${h.Site ?? ""} ${h.Link ?? ""}`.toLowerCase();
  if (site.includes("chess.com")) return "chesscom";
  if (site.includes("lichess")) return "lichess";
  return "other";
}

export function fetchAvatar(source: AvatarSource, username: string): Promise<string | null> {
  const name = username.trim().toLowerCase();
  if (source !== "chesscom" || !/^[\w-]{2,40}$/.test(name)) return Promise.resolve(null);
  const key = `${source}:${name}`;
  let p = cache.get(key);
  if (!p) {
    p = fetch(`https://api.chess.com/pub/player/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d.avatar === "string" && d.avatar.startsWith("https://") ? d.avatar : null))
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}
