import { useEffect, useMemo, useRef, useState } from "react";
import { formatScore, winPercent, type Score } from "../lib/engine";
import type { MoveRec } from "../lib/game";
import { CLASS_INFO, CLASS_ORDER, type Classification, type GameReview } from "../lib/review";
import { ClassIcon } from "./Badge";
import { chessComArchives, chessComMonth, lichessGames, type GameSummary } from "../lib/importers";

export function EvalBar({ score, orientation }: { score: Score | null; orientation: "w" | "b" }) {
  const white = score ? winPercent(score) : 50;
  const label = formatScore(score);
  const whiteAhead = white >= 50;
  return (
    <div className={`eval-bar ${orientation === "b" ? "flipped" : ""}`}>
      <div className="eval-white" style={{ height: `${white}%` }} />
      <span className={`eval-label ${whiteAhead ? "bottom" : "top"}`}>{label.replace("+", "")}</span>
    </div>
  );
}

export function EvalGraph({ review, ply, onSelect }: { review: GameReview; ply: number; onSelect: (ply: number) => void }) {
  const W = 600,
    H = 110;
  const pts = review.positions.map((p, i) => ({ x: (i / Math.max(1, review.positions.length - 1)) * W, y: H - (winPercent(p.score) / 100) * H }));
  const area = `M0,${H} ` + pts.map((p) => `L${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") + ` L${W},${H} Z`;
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const marks: Classification[] = ["brilliant", "great", "inaccuracy", "miss", "mistake", "blunder"];
  return (
    <svg
      className="eval-graph"
      aria-hidden="true"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      onClick={(e) => {
        const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
        const t = (e.clientX - r.left) / r.width;
        onSelect(Math.round(t * (review.positions.length - 1)));
      }}
    >
      <rect x="0" y="0" width={W} height={H} className="g-bg" />
      <path d={area} className="g-area" />
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="g-mid" />
      <path d={line} className="g-line" fill="none" />
      {pts[ply] && <line x1={pts[ply].x} x2={pts[ply].x} y1="0" y2={H} className="g-cursor" />}
      {review.moves.map((m, i) =>
        marks.includes(m.classification) ? (
          <circle key={i} cx={pts[i + 1].x} cy={pts[i + 1].y} r="4.5" fill={CLASS_INFO[m.classification].color} stroke="#111" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ) : null,
      )}
    </svg>
  );
}

// Only these get an icon in the move list; other moves stay plain.
const LIST_ICON = new Set<Classification>(["brilliant", "best", "mistake", "blunder"]);
const NOTABLE = new Set<Classification>(["brilliant", "mistake", "blunder"]);

/** SAN with a piece figurine in front of piece moves, e.g. [knight]f3. */
export function FigurineSan({ san, color }: { san: string; color: "w" | "b" }) {
  const p = san[0];
  if (!"KQRBN".includes(p)) return <>{san}</>;
  return (
    <>
      <img className={`figurine fig-${color}`} src={`${import.meta.env.BASE_URL}pieces/cburnett/${color}${p}.svg`} alt={p} draggable={false} />
      {san.slice(1)}
    </>
  );
}

/** One of your own tries, shown as a sub-line right below the main-line move it replaces. */
export interface SubLine {
  id: number;
  /** Index (in the main line) of the move this sub-line replaces. */
  at: number;
  moves: MoveRec[];
  /** Index into `moves` of the current move, or -1. */
  activeIdx: number;
  classify: (i: number) => GameReview["moves"][number] | undefined;
  onSelect: (i: number) => void;
  onRemove: () => void;
}

function SubLineRow({ sl }: { sl: SubLine }) {
  return (
    <div className="sub-line" role="group" aria-label="Your line">
      {sl.moves.map((m, i) => {
        const n = m.before.split(" ")[5] ?? "1";
        const num = m.color === "w" ? `${n}.` : i === 0 ? `${n}...` : "";
        const r = sl.classify(i);
        const info = r ? CLASS_INFO[r.classification] : null;
        return (
          <button
            key={i}
            className={`sl-mv${i === sl.activeIdx ? " active" : ""}`}
            aria-current={i === sl.activeIdx ? "step" : undefined}
            aria-label={`${n}${m.color === "w" ? "." : "..."} ${m.san}${info ? `, ${info.label}` : ""}`}
            onClick={() => sl.onSelect(i)}
          >
            {num && <span className="sl-num">{num}</span>}
            {info && LIST_ICON.has(r!.classification) && <ClassIcon c={r!.classification} className="mv-badge" />}
            <span className="mv-san" style={info && NOTABLE.has(r!.classification) ? { color: info.color } : undefined}>
              <FigurineSan san={m.san} color={m.color} />
            </span>
          </button>
        );
      })}
      <button className="sl-x" onClick={sl.onRemove} title="Delete this line" aria-label="Delete this line">
        ×
      </button>
    </div>
  );
}

export function MoveList({
  moves,
  ply,
  review,
  onSelect,
  divergeAt,
  extra,
  subLines = [],
}: {
  subLines?: SubLine[];
  /** Classification of moves outside the reviewed game (your own tries). */
  extra?: (idx: number) => GameReview["moves"][number] | undefined;
  moves: MoveRec[];
  ply: number;
  review: GameReview | null;
  onSelect: (ply: number) => void;
  divergeAt: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Keep the current move visible without scrolling the whole page.
  useEffect(() => {
    const el = box.current;
    const act = el?.querySelector<HTMLElement>(".mv.active, .sl-mv.active");
    if (!el || !act) return;
    const top = act.offsetTop;
    if (top < el.scrollTop + 4) el.scrollTop = Math.max(0, top - 30);
    else if (top + act.offsetHeight > el.scrollTop + el.clientHeight - 4) el.scrollTop = top + act.offsetHeight - el.clientHeight + 30;
  }, [ply, moves.length, subLines.map((s) => `${s.id}:${s.activeIdx}:${s.moves.length}`).join()]);
  const rows = [];
  const startBlack = moves[0]?.color === "b";
  const offset = startBlack ? 1 : 0;
  for (let i = 0; i < moves.length + offset; i += 2) {
    const n = i / 2 + 1;
    const cells = [i - offset, i + 1 - offset].map((idx) => {
      if (idx < 0 || idx >= moves.length) return <span key={idx} className="mv empty" />;
      const m = moves[idx];
      const r = idx < divergeAt ? review?.moves[idx] : extra?.(idx);
      const info = r ? CLASS_INFO[r.classification] : null;
      return (
        <button
          key={idx}
          className={`mv ${ply === idx + 1 ? "active" : ""} ${idx >= divergeAt ? "variation" : ""}`}
          aria-current={ply === idx + 1 ? "step" : undefined}
          aria-label={`${n}${m.color === "w" ? "." : "..."} ${m.san}${info ? `, ${info.label}` : ""}`}
          onClick={() => onSelect(idx + 1)}
        >
          {info && LIST_ICON.has(r!.classification) ? <ClassIcon c={r!.classification} className="mv-badge" /> : <span className="mv-badge-gap" />}
          <span className="mv-san" style={info && NOTABLE.has(r!.classification) ? { color: info.color } : undefined}>
            <FigurineSan san={m.san} color={m.color} />
          </span>
        </button>
      );
    });
    rows.push(
      <div className="mv-row" key={i}>
        <span className="mv-num">{n}.</span>
        {cells}
      </div>,
    );
    for (const sl of subLines) if (sl.at === i - offset || sl.at === i + 1 - offset) rows.push(<SubLineRow key={`sl${sl.id}`} sl={sl} />);
  }
  // A line that continues past the end of the game goes at the bottom.
  for (const sl of subLines) if (sl.at >= moves.length) rows.push(<SubLineRow key={`sl${sl.id}`} sl={sl} />);
  return <div className="move-list" ref={box}>{rows.length ? rows : <p className="muted">No moves yet. Import a game or make a move on the board.</p>}</div>;
}

export function ReviewSummary({ review, white, black }: { review: GameReview; white: string; black: string }) {
  const rows: Classification[] = CLASS_ORDER;
  return (
    <div className="summary">
      <div className="acc-row">
        <div className="acc white">
          <div className="acc-name">{white}</div>
          <div className="acc-num">{review.accuracy.w.toFixed(1)}</div>
          <div className="acc-cap">accuracy</div>
        </div>
        <div className="acc black">
          <div className="acc-name">{black}</div>
          <div className="acc-num">{review.accuracy.b.toFixed(1)}</div>
          <div className="acc-cap">accuracy</div>
        </div>
      </div>
      <table className="class-table">
        <tbody>
          {rows.map((c) => (
            <tr key={c}>
              <td className="ct-n">{review.counts.w[c]}</td>
              <td className="ct-label">
                <ClassIcon c={c} className="mv-badge" />
                {CLASS_INFO[c].label}
              </td>
              <td className="ct-n">{review.counts.b[c]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function remember(key: string, v?: string) {
  try {
    if (v === undefined) return localStorage.getItem(key) ?? "";
    localStorage.setItem(key, v);
  } catch {
    /* ignore */
  }
  return v ?? "";
}

export interface LoadMeta {
  source: "chesscom" | "lichess" | "pgn";
  key?: string;
  url?: string;
  date?: number;
  timeClass?: string;
}

export function ImportPanel({
  onLoad,
  fixed,
}: {
  onLoad: (pgn: string, meUser?: string, meta?: LoadMeta) => void;
  /** Show the games of one saved account (no source switch or username box). */
  fixed?: { source: "chesscom" | "lichess"; username: string };
}) {
  const [source, setSource] = useState<"chesscom" | "lichess" | "pgn">(() => fixed?.source ?? ((remember("rookwise.source") as any) || "chesscom"));
  const [user, setUser] = useState(() => fixed?.username ?? remember("rookwise.user"));
  const [games, setGames] = useState<GameSummary[]>([]);
  const [archives, setArchives] = useState<string[]>([]);
  const [archiveIdx, setArchiveIdx] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pgn, setPgn] = useState("");

  async function fetchGames(idx?: number) {
    setError("");
    setLoading(true);
    if (!fixed) {
      remember("rookwise.user", user);
      remember("rookwise.source", source);
    }
    try {
      if (source === "chesscom") {
        let list = archives;
        if (idx === undefined) {
          list = await chessComArchives(user.trim());
          setArchives(list);
          idx = list.length - 1;
        }
        if (idx < 0) throw new Error("This player has no games yet.");
        setArchiveIdx(idx);
        let g = await chessComMonth(list[idx]);
        // An empty current month: step back once automatically.
        if (!g.length && idx > 0 && archives.length === 0) {
          idx -= 1;
          setArchiveIdx(idx);
          g = await chessComMonth(list[idx]);
        }
        setGames(g);
      } else {
        setGames(await lichessGames(user.trim()));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGames([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (fixed) void fetchGames();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixed?.source, fixed?.username]);

  const monthLabel = useMemo(() => {
    const a = archives[archiveIdx];
    if (!a) return "";
    const [y, m] = a.split("/").slice(-2);
    return new Date(+y, +m - 1).toLocaleString(undefined, { month: "long", year: "numeric" });
  }, [archives, archiveIdx]);

  return (
    <div className="import">
      {!fixed && (
      <div className="seg" role="group" aria-label="Game source">
        {(["chesscom", "lichess", "pgn"] as const).map((s) => (
          <button
            key={s}
            className={source === s ? "on" : ""}
            onClick={() => {
              setSource(s);
              setGames([]);
              setArchives([]);
              setError("");
            }}
          >
            {s === "chesscom" ? "Chess.com" : s === "lichess" ? "Lichess" : "PGN"}
          </button>
        ))}
      </div>
      )}
      {source === "pgn" ? (
        <div className="pgn-box">
          <textarea aria-label="PGN" value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder="Paste a PGN here…" rows={8} />
          <button className="primary" disabled={!pgn.trim()} onClick={() => onLoad(pgn, undefined, { source: "pgn" })}>
            Load PGN
          </button>
        </div>
      ) : (
        <>
          {!fixed && (
          <form
            className="user-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (user.trim()) void fetchGames();
            }}
          >
            <input aria-label={`${source === "chesscom" ? "Chess.com" : "Lichess"} username`} value={user} onChange={(e) => setUser(e.target.value)} placeholder={`${source === "chesscom" ? "Chess.com" : "Lichess"} username`} />
            <button className="primary" disabled={loading || !user.trim()}>
              {loading ? "Loading…" : "Find games"}
            </button>
          </form>
          )}
          {fixed && loading && <p className="muted">Loading games from {fixed.source === "chesscom" ? "Chess.com" : "Lichess"}…</p>}
          {source === "chesscom" && archives.length > 0 && (
            <div className="month-nav">
              <button disabled={archiveIdx <= 0 || loading} onClick={() => void fetchGames(archiveIdx - 1)}>
                ‹ Older
              </button>
              <span>{monthLabel}</span>
              <button disabled={archiveIdx >= archives.length - 1 || loading} onClick={() => void fetchGames(archiveIdx + 1)}>
                Newer ›
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="game-list">
        {games.map((g) => {
          const me = user.trim().toLowerCase();
          const iAmWhite = g.white.toLowerCase() === me;
          const iAmBlack = g.black.toLowerCase() === me;
          const won = (iAmWhite && g.result === "1-0") || (iAmBlack && g.result === "0-1");
          const lost = (iAmWhite && g.result === "0-1") || (iAmBlack && g.result === "1-0");
          return (
            <button key={g.id} className="game-card" onClick={() => onLoad(g.pgn, user.trim(), { source: g.source, key: `${g.source}:${g.id}`, url: g.url, date: g.date, timeClass: g.timeClass })}>
              <span className={`result ${won ? "won" : lost ? "lost" : "drawn"}`}>{won ? "W" : lost ? "L" : "½"}</span>
              <span className="players">
                <span>
                  <i className="dot w" />
                  {g.white} {g.whiteRating ? <em>({g.whiteRating})</em> : null}
                </span>
                <span>
                  <i className="dot b" />
                  {g.black} {g.blackRating ? <em>({g.blackRating})</em> : null}
                </span>
              </span>
              <span className="meta">
                <span>{g.timeClass}</span>
                <span>{g.date ? new Date(g.date).toLocaleDateString() : ""}</span>
              </span>
            </button>
          );
        })}
        {!loading && !error && games.length === 0 && source !== "pgn" && archives.length > 0 && <p className="muted">No standard games this month.</p>}
      </div>
    </div>
  );
}
