import { useEffect, useMemo, useState } from "react";
import { api, SOURCE_LABEL, type AccountSource, type AppUser, type SavedAccount, type SavedReport } from "../lib/api";
import { buildProfile, quickAdvice, type GameSummaryRec, type Phase } from "../lib/profile";
import { ImportPanel, type LoadMeta } from "./Panels";
import { renderRich } from "./Teacher";

export type AnalyzeFn = (pgn: string, username: string | undefined, meta: LoadMeta & { accountId?: string; color?: "w" | "b" }) => void;

// ---------------------------------------------------------------- sign in / sign up
export function AuthView({ onDone, initial = "login" }: { onDone: (u: AppUser) => void; initial?: "login" | "signup" }) {
  const [mode, setMode] = useState(initial);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = mode === "login" ? await api.login(email, password) : await api.signup(email, password, name);
      onDone(r.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <h2>{mode === "login" ? "Sign in to Rookwise" : "Create your Rookwise account"}</h2>
        <p className="muted">Save your Chess.com and Lichess usernames and get a personal report from the games you review.</p>
        {mode === "signup" && (
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="What should the coach call you?" autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minLength={mode === "signup" ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            placeholder={mode === "signup" ? "At least 8 characters" : ""}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary" disabled={busy}>
          {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
        <p className="muted small">
          {mode === "login" ? "New here? " : "Already have an account? "}
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setMode(mode === "login" ? "signup" : "login");
              setError("");
            }}
          >
            {mode === "login" ? "Create an account" : "Sign in"}
          </a>
        </p>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------- home page
export function HomeView({
  user,
  accounts,
  reloadAccounts,
  onAnalyze,
  onReport,
}: {
  user: AppUser;
  accounts: SavedAccount[];
  reloadAccounts: () => Promise<void>;
  onAnalyze: AnalyzeFn;
  onReport: (id: string) => void;
}) {
  const [source, setSource] = useState<AccountSource>("chesscom");
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [pgn, setPgn] = useState("");
  const [pgnColor, setPgnColor] = useState<"auto" | "w" | "b">("auto");

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const { account } = await api.addAccount(source, username.trim());
      setUsername("");
      await reloadAccounts();
      setOpen(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function remove(a: SavedAccount) {
    if (!window.confirm(`Remove ${a.username} and its saved review stats?`)) return;
    await api.deleteAccount(a.id).catch(() => undefined);
    if (open === a.id) setOpen(null);
    await reloadAccounts();
  }

  return (
    <div className="page home-page">
      <h2>Welcome, {user.name}</h2>
      <p className="muted">
        Add the chess accounts you play on. Rookwise only saves the username: your games are fetched from Chess.com or Lichess when you pick one to analyse.
        Each game you review adds to that account's report.
      </p>

      <form className="card add-account" onSubmit={add}>
        <div className="seg">
          {(["chesscom", "lichess", "pgn"] as const).map((s) => (
            <button type="button" key={s} className={source === s ? "on" : ""} onClick={() => setSource(s)}>
              {s === "pgn" ? "PGN" : SOURCE_LABEL[s]}
            </button>
          ))}
        </div>
        <div className="user-form">
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={source === "pgn" ? "Your name as it appears in your PGN files" : `${SOURCE_LABEL[source]} username`}
          />
          <button className="primary" disabled={username.trim().length < 2}>
            Save account
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </form>

      {accounts.length === 0 && <p className="muted">No accounts yet. Add one above to get started.</p>}
      <div className="accounts">
        {accounts.map((a) => (
          <div className={`card account ${open === a.id ? "open" : ""}`} key={a.id}>
            <div className="account-head">
              <span className={`src-tag ${a.source}`}>{SOURCE_LABEL[a.source]}</span>
              <strong className="acc-name">{a.username}</strong>
              <span className="muted">
                {a.games} game{a.games === 1 ? "" : "s"} analysed
              </span>
              <span className="grow" />
              <button onClick={() => setOpen(open === a.id ? null : a.id)}>{open === a.id ? "Hide games" : a.source === "pgn" ? "Add a PGN" : "Games"}</button>
              <button className="primary" onClick={() => onReport(a.id)}>
                Report
              </button>
              <button className="icon-btn" title="Remove account" onClick={() => void remove(a)}>
                ✕
              </button>
            </div>
            {open === a.id &&
              (a.source === "pgn" ? (
                <div className="pgn-box">
                  <textarea value={pgn} onChange={(e) => setPgn(e.target.value)} placeholder={`Paste a game ${a.username} played…`} rows={7} />
                  <div className="row">
                    <select value={pgnColor} onChange={(e) => setPgnColor(e.target.value as "auto")}>
                      <option value="auto">Find my color from the names</option>
                      <option value="w">I played White</option>
                      <option value="b">I played Black</option>
                    </select>
                    <button
                      className="primary"
                      disabled={!pgn.trim()}
                      onClick={() => onAnalyze(pgn, a.username, { source: "pgn", accountId: a.id, color: pgnColor === "auto" ? undefined : pgnColor })}
                    >
                      Analyse
                    </button>
                  </div>
                </div>
              ) : (
                <ImportPanel
                  fixed={{ source: a.source, username: a.username }}
                  onLoad={(p, u, meta) => onAnalyze(p, u ?? a.username, { ...(meta ?? { source: a.source }), accountId: a.id })}
                />
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- report page
const PHASE_LABEL: Record<Phase, string> = { opening: "Opening", middlegame: "Middlegame", endgame: "Endgame" };
const KIND_LABEL = {
  "missed-tactic": "Missed tactic",
  "allowed-tactic": "Allowed a tactic",
  "missed-mate": "Missed mate",
  positional: "Positional",
} as const;

function Meter({ value, label, sub }: { value: number; label: string; sub?: string }) {
  const v = Math.max(0, Math.min(100, value));
  const tone = v >= 80 ? "good" : v >= 65 ? "ok" : "bad";
  return (
    <div className="meter">
      <div className="meter-top">
        <span>{label}</span>
        <b>{value ? `${v.toFixed(0)}%` : "–"}</b>
      </div>
      <div className="meter-track">
        <div className={`meter-fill ${tone}`} style={{ width: `${v}%` }} />
      </div>
      {sub && <div className="muted small">{sub}</div>}
    </div>
  );
}

export function ReportView({ accountId, onBack, onOpenFen }: { accountId: string; onBack: () => void; onOpenFen: (fen: string) => void }) {
  const [data, setData] = useState<{ account: SavedAccount; analyses: GameSummaryRec[]; report: SavedReport | null } | null>(null);
  const [error, setError] = useState("");
  const [coach, setCoach] = useState("");
  const [writing, setWriting] = useState(false);
  const [coachErr, setCoachErr] = useState("");

  useEffect(() => {
    setData(null);
    api
      .analyses(accountId)
      .then((d) => {
        setData(d);
        setCoach(d.report?.text ?? "");
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [accountId]);

  const profile = useMemo(() => (data ? buildProfile(data.analyses) : null), [data]);
  const tips = useMemo(() => (profile ? quickAdvice(profile) : []), [profile]);

  async function writeReport() {
    setWriting(true);
    setCoachErr("");
    setCoach("");
    try {
      await api.report(accountId, setCoach);
    } catch (e) {
      setCoachErr(e instanceof Error ? e.message : String(e));
      setCoach(data?.report?.text ?? "");
    } finally {
      setWriting(false);
    }
  }

  if (error) return <div className="page"><p className="error">{error}</p><button onClick={onBack}>‹ Back</button></div>;
  if (!data || !profile) return <div className="page"><p className="muted">Loading report…</p></div>;
  const { account } = data;
  const p = profile;
  const t = p.tactics;
  const tTotal = t.missedTactics + t.allowedTactics + t.missedMates + t.positional;

  return (
    <div className="page report-page">
      <div className="report-head">
        <button onClick={onBack}>‹ Home</button>
        <h2>
          {account.username} <span className={`src-tag ${account.source}`}>{SOURCE_LABEL[account.source]}</span>
        </h2>
      </div>
      {p.games === 0 ? (
        <div className="card">
          <p>No reviewed games for this account yet.</p>
          <p className="muted">Open the account's games on your home page, pick one, and let Stockfish review it. Every finished review is added here.</p>
        </div>
      ) : (
        <>
          <div className="tiles">
            <div className="tile">
              <span className="muted">Games reviewed</span>
              <b>{p.games}</b>
            </div>
            <div className="tile">
              <span className="muted">Record</span>
              <b>
                {p.record.wins}W · {p.record.draws}D · {p.record.losses}L
              </b>
            </div>
            <div className="tile">
              <span className="muted">Average accuracy</span>
              <b>{p.accuracy.toFixed(1)}%</b>
            </div>
            {p.elo && (
              <div className="tile">
                <span className="muted">Average rating</span>
                <b>{p.elo}</b>
              </div>
            )}
            <div className="tile">
              <span className="muted">Blunders per 100 moves</span>
              <b>{p.per100.blunders}</b>
            </div>
          </div>

          <div className="report-grid">
            <section className="card">
              <h3>Tactics</h3>
              <Meter label="Accuracy in sharp positions" value={p.sharpAcc} sub="captures, checks and positions with a winning shot" />
              <table className="mini">
                <tbody>
                  <tr><td>Missed a winning tactic</td><td>{t.missedTactics}</td></tr>
                  <tr><td>Walked into a tactic</td><td>{t.allowedTactics}</td></tr>
                  <tr><td>Missed a forced mate</td><td>{t.missedMates}</td></tr>
                  <tr><td>Brilliant + great moves</td><td>{(p.per100.brilliant + p.per100.great).toFixed(1)} per 100</td></tr>
                  <tr><td>Mistakes per 100 moves</td><td>{p.per100.mistakes}</td></tr>
                </tbody>
              </table>
              {tTotal > 0 && (
                <div className="split-bar" title="What your biggest errors were">
                  {(["missedTactics", "allowedTactics", "missedMates", "positional"] as const).map((k) =>
                    t[k] ? <span key={k} className={`sb-${k}`} style={{ flex: t[k] }} title={`${k}: ${t[k]}`} /> : null,
                  )}
                </div>
              )}
            </section>

            <section className="card">
              <h3>Strategy</h3>
              {(["opening", "middlegame", "endgame"] as Phase[]).map((ph) => (
                <Meter key={ph} label={PHASE_LABEL[ph]} value={p.phases[ph].acc} sub={`${p.phases[ph].moves} moves`} />
              ))}
              <Meter label="Quiet positions (planning)" value={p.quietAcc} />
              <table className="mini">
                <tbody>
                  <tr>
                    <td>Converted winning positions</td>
                    <td>{p.conversion.winningGames ? `${p.conversion.converted} of ${p.conversion.winningGames}` : "–"}</td>
                  </tr>
                  <tr>
                    <td>Saved worse positions</td>
                    <td>{p.defense.losingGames ? `${p.defense.saved} of ${p.defense.losingGames}` : "–"}</td>
                  </tr>
                  <tr>
                    <td>As White / Black</td>
                    <td>
                      {p.byColor.w.games ? `${p.byColor.w.acc.toFixed(0)}%` : "–"} / {p.byColor.b.games ? `${p.byColor.b.acc.toFixed(0)}%` : "–"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>
          </div>

          <section className="card">
            <h3>Openings</h3>
            <table className="openings">
              <thead>
                <tr>
                  <th>Opening</th>
                  <th>As</th>
                  <th>Games</th>
                  <th>W / D / L</th>
                  <th>Accuracy</th>
                  <th>Opening phase</th>
                </tr>
              </thead>
              <tbody>
                {p.openings.slice(0, 12).map((o) => (
                  <tr key={`${o.color}${o.name}`}>
                    <td>{o.name}</td>
                    <td>
                      <i className={`dot ${o.color}`} />
                    </td>
                    <td>{o.games}</td>
                    <td>
                      <span className="won">{o.wins}</span> / {o.draws} / <span className="lost">{o.losses}</span>
                    </td>
                    <td>{o.acc.toFixed(0)}%</td>
                    <td>{o.openingAcc.toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card">
            <h3>How to improve</h3>
            <ul className="tips">
              {tips.map((x, i) => (
                <li key={i}>{x}</li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h3>Your biggest mistakes</h3>
            <div className="mistakes">
              {p.worstMistakes.map((m, i) => (
                <button key={i} className="mistake" onClick={() => onOpenFen(m.fen)} title="Open this position on the board">
                  <span className={`mk ${m.kind}`}>{KIND_LABEL[m.kind]}</span>
                  <span>
                    <b>
                      {m.moveNo} {m.san}
                    </b>
                    {m.best ? <> · best was <b>{m.best}</b></> : null}
                  </span>
                  <span className="muted small">
                    {m.game} · {m.opening} · {PHASE_LABEL[m.phase]} · −{m.loss}%
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="card coach-report">
            <div className="row">
              <h3>Coach Rook's report</h3>
              <span className="grow" />
              <button className="primary" disabled={writing} onClick={() => void writeReport()}>
                {writing ? "Writing…" : coach ? "Rewrite report" : "Write my report"}
              </button>
            </div>
            {data.report && !writing && coach === data.report.text && (
              <p className="muted small">
                Written {new Date(data.report.created_at).toLocaleDateString()} from {data.report.games} game{data.report.games === 1 ? "" : "s"}.
                {p.games > data.report.games ? ` ${p.games - data.report.games} new game(s) since then.` : ""}
              </p>
            )}
            {coachErr && <p className="error">{coachErr}</p>}
            {coach ? <div className="rich">{renderRich(coach)}</div> : !writing && <p className="muted">The AI coach reads the statistics above and writes a personal plan.</p>}
          </section>
        </>
      )}
    </div>
  );
}
