import { useState } from "react";
import type { MoveRec } from "../lib/game";
import { phaseOf, type Phase } from "../lib/profile";
import { CLASS_INFO, type Classification, type GameReview } from "../lib/review";
import { ClassIcon } from "./Badge";

export interface PlayerInfo {
  name: string;
  elo?: string;
  avatar: string | null;
}

/** Profile picture, or a pawn placeholder in the player's colour. */
export function Avatar({ p, color, size = 56, highlight = false }: { p: PlayerInfo; color: "w" | "b"; size?: number; highlight?: boolean }) {
  const [broken, setBroken] = useState(false);
  const showImg = p.avatar && !broken;
  return (
    <span className={`avatar ${highlight ? "hl" : ""} ${showImg ? "" : `ph ph-${color}`}`} style={{ width: size, height: size }}>
      {showImg ? (
        <img src={p.avatar!} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <img src={`${import.meta.env.BASE_URL}pieces/carved/${color}P.png`} alt="" className="ph-pawn" />
      )}
    </span>
  );
}

/** Rough playing-strength estimate from accuracy (Rookwise's own scale, not an official rating). */
export function estimateRating(acc: number): number {
  const pts: [number, number][] = [
    [0, 100],
    [40, 250],
    [55, 500],
    [65, 800],
    [72, 1050],
    [78, 1300],
    [83, 1600],
    [88, 1950],
    [92, 2250],
    [95, 2550],
    [98, 2850],
    [100, 3000],
  ];
  const a = Math.max(0, Math.min(100, acc));
  for (let i = 1; i < pts.length; i++) {
    if (a <= pts[i][0]) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      return Math.round((y0 + ((a - x0) / (x1 - x0)) * (y1 - y0)) / 50) * 50;
    }
  }
  return 3000;
}

function phaseClass(acc: number): Classification {
  if (acc >= 92) return "best";
  if (acc >= 82) return "excellent";
  if (acc >= 68) return "good";
  if (acc >= 55) return "inaccuracy";
  if (acc >= 40) return "mistake";
  return "blunder";
}

export function phaseAccuracy(moves: MoveRec[], review: GameReview) {
  const acc: Record<"w" | "b", Record<Phase, number[]>> = {
    w: { opening: [], middlegame: [], endgame: [] },
    b: { opening: [], middlegame: [], endgame: [] },
  };
  moves.forEach((m, i) => {
    const r = review.moves[i];
    if (r) acc[m.color][phaseOf(i, m.before)].push(r.accuracy);
  });
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  return {
    w: { opening: avg(acc.w.opening), middlegame: avg(acc.w.middlegame), endgame: avg(acc.w.endgame) },
    b: { opening: avg(acc.b.opening), middlegame: avg(acc.b.middlegame), endgame: avg(acc.b.endgame) },
  };
}

const MAIN_ROWS: Classification[] = ["brilliant", "great", "best", "mistake", "miss", "blunder"];
const MORE_ROWS: Classification[] = ["excellent", "good", "book", "inaccuracy", "forced"];

export function GameSummaryCard({
  players,
  me,
  review,
  progress,
  moves,
  engineLabel,
  onStart,
  onReviewMoves,
}: {
  players: { w: PlayerInfo; b: PlayerInfo };
  me: "w" | "b" | null;
  review: GameReview | null;
  progress: number | null;
  moves: MoveRec[];
  engineLabel: string;
  onStart: () => void;
  onReviewMoves: () => void;
}) {
  const [more, setMore] = useState(false);
  const phases = review ? phaseAccuracy(moves, review) : null;
  const rows = more ? [...MAIN_ROWS, ...MORE_ROWS] : MAIN_ROWS;
  return (
    <div className="gr-card">
      <table className="gr-table">
        <thead>
          <tr>
            <th />
            <th className="gr-name">{players.w.name}</th>
            <th />
            <th className="gr-name">{players.b.name}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="gr-label">Players</td>
            <td>
              <Avatar p={players.w} color="w" highlight={me === "w"} />
            </td>
            <td />
            <td>
              <Avatar p={players.b} color="b" highlight={me === "b"} />
            </td>
          </tr>
          <tr>
            <td className="gr-label">Accuracy</td>
            <td>
              <span className="gr-box light">{review ? review.accuracy.w.toFixed(1) : "–"}</span>
            </td>
            <td />
            <td>
              <span className="gr-box dark">{review ? review.accuracy.b.toFixed(1) : "–"}</span>
            </td>
          </tr>
        </tbody>
      </table>

      {!review && (
        <div className="gr-start">
          {progress === null ? (
            <>
              <button className="primary big" disabled={!moves.length} onClick={onStart}>
                Start review
              </button>
              <span className="muted small">{moves.length ? `Stockfish will check all ${moves.length} moves · ${engineLabel}` : "Load a game first (Games tab)."}</span>
            </>
          ) : (
            <div className="progress">
              <div className="progress-label" id="review-progress-label">Analysing with Stockfish… {Math.round(progress * 100)}%</div>
              <div className="progress-track" role="progressbar" aria-labelledby="review-progress-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
                <div className="progress-fill" style={{ width: `${progress * 100}%` }} />
              </div>
            </div>
          )}
        </div>
      )}

      {review && phases && (
        <>
          <div className="gr-sep" />
          <table className="gr-table counts">
            <tbody>
              {rows.map((c) => (
                <tr key={c}>
                  <td className="gr-label">{CLASS_INFO[c].label}</td>
                  <td className={`gr-count${review.counts.w[c] ? "" : " zero"}`}>{review.counts.w[c]}</td>
                  <td className="gr-icon">
                    <ClassIcon c={c} />
                  </td>
                  <td className={`gr-count${review.counts.b[c] ? "" : " zero"}`}>{review.counts.b[c]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="gr-more" onClick={() => setMore(!more)} title={more ? "Show less" : "Show all move types"} aria-label={more ? "Show fewer move types" : "Show all move types"} aria-expanded={more}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" style={{ transform: more ? "rotate(180deg)" : undefined }}>
              <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <div className="gr-sep" />
          <table className="gr-table">
            <tbody>
              <tr>
                <td className="gr-label">Game Rating</td>
                <td>
                  <span className="gr-box light" title="Estimated from accuracy">
                    {estimateRating(review.accuracy.w)}
                  </span>
                </td>
                <td />
                <td>
                  <span className="gr-box dark" title="Estimated from accuracy">
                    {estimateRating(review.accuracy.b)}
                  </span>
                </td>
              </tr>
              {(["opening", "middlegame", "endgame"] as Phase[]).map((ph) => (
                <tr key={ph} className="gr-phase">
                  <td className="gr-label">{ph[0].toUpperCase() + ph.slice(1)}</td>
                  {(["w", "b"] as const).map((col, k) => {
                    const a = phases[col][ph];
                    const cell = (
                      <td key={col} className="gr-icon" title={a === null ? "Not reached" : `${a.toFixed(0)}% accuracy`}>
                        {a === null ? <span className="muted">-</span> : <ClassIcon c={phaseClass(a)} />}
                      </td>
                    );
                    return k === 0 ? [cell, <td key="gap" />] : cell;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <button className="primary big gr-go" onClick={onReviewMoves}>
            Start review
          </button>
        </>
      )}
    </div>
  );
}
