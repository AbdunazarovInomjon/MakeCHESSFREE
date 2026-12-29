import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Board, { type Arrow, type BoardFx } from "./components/Board";
import { EvalBar, EvalGraph, ImportPanel, MoveList, type LoadMeta } from "./components/Panels";
import { AuthView, HomeView, ReportView } from "./components/Home";
import { api, type AppUser, type SavedAccount } from "./lib/api";
import { summarizeGame } from "./lib/profile";
import Teacher from "./components/Teacher";
import CoachNote, { type CoachNoteRequest } from "./components/CoachNote";
import { ClassIcon } from "./components/Badge";
import { Avatar, GameSummaryCard, type PlayerInfo } from "./components/ReviewPanel";
import { fetchAvatar, sourceFromHeaders } from "./lib/avatars";
import { Engine, ENGINE_FLAVORS, formatScore, negate, type EngineFlavor, type EngineResult, type Score } from "./lib/engine";
import { emptyGame, gameStatus, kingSquare, legalCount, parsePgn, pvToSan, tryMove, playUci, type GameData, type MoveRec } from "./lib/game";
import { CLASS_INFO, classifyMove, positionFromResult, reviewGame, type GameReview, type MoveReview } from "./lib/review";
import { isMuted, setMuted, sounds } from "./lib/sounds";
import { FX_DURATION, isMoveFx } from "./lib/moveFx";
import Icon from "./components/Icons";
import SettingsMenu from "./components/SettingsMenu";
import Puzzles from "./components/Puzzles";

type Tab = "games" | "review" | "coach";
type BestTiming = "after" | "before";

/** How many leading moves of `l` follow the game's main line. */
function divergence(l: MoveRec[], main: MoveRec[]) {
  let i = 0;
  while (i < l.length && i < main.length && l[i].uci === main[i].uci) i++;
  return i;
}
type View = { name: "analyze" } | { name: "puzzles" } | { name: "home" } | { name: "login" } | { name: "signup" } | { name: "report"; id: string };

function parseHash(): View {
  const h = window.location.hash.replace(/^#\/?/, "");
  if (h === "home") return { name: "home" };
  if (h === "puzzles") return { name: "puzzles" };
  if (h === "login") return { name: "login" };
  if (h === "signup") return { name: "signup" };
  const m = h.match(/^report\/([a-f0-9]+)$/);
  if (m) return { name: "report", id: m[1] };
  return { name: "analyze" };
}
function go(v: View) {
  window.location.hash = v.name === "analyze" ? "/" : v.name === "report" ? `/report/${v.id}` : `/${v.name}`;
}
function hashStr(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
type SaveTarget = { game: GameData; accountId: string; color: "w" | "b"; meta: LoadMeta };

type EngineRef = { current: (Engine & { flavor?: EngineFlavor }) | null };
/** Return the engine in `ref`, replacing it if it runs a different flavor. */
function getEngine(ref: EngineRef, flavor: EngineFlavor): Engine {
  if (ref.current && ref.current.flavor !== flavor) {
    ref.current.destroy();
    ref.current = null;
  }
  if (!ref.current) {
    const e = new Engine(flavor) as Engine & { flavor?: EngineFlavor };
    e.flavor = flavor;
    ref.current = e;
  }
  return ref.current;
}

function moveLabel(m: MoveRec) {
  const n = m.before.split(" ")[5] ?? "1";
  return m.color === "w" ? `${n}. ${m.san}` : `${n}... ${m.san}`;
}

function movesText(moves: MoveRec[]) {
  return moves.map((m, i) => (m.color === "w" ? moveLabel(m) : i === 0 ? moveLabel(m) : m.san)).join(" ");
}

function liveWhiteScore(r: EngineResult | null): Score | null {
  const s = r?.lines[0]?.score;
  if (!r || !s) return null;
  return r.fen.split(" ")[1] === "w" ? s : negate(s);
}

function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
}
function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

const DEMO = import.meta.env.VITE_DEMO === "1";
const SAMPLE_PGN = `[Event "Paris"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

export default function App() {
  const [game, setGame] = useState<GameData>(() => emptyGame());
  const [gameKey, setGameKey] = useState("empty");
  const [line, setLine] = useState<MoveRec[]>([]);
  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState<"w" | "b">("w");
  const [me, setMe] = useState<"w" | "b" | null>(null);
  const [review, setReview] = useState<GameReview | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [live, setLive] = useState<EngineResult | null>(null);
  const [showBest, setShowBest] = useState(() => load("rookwise.showBest2", false));
  // Default depth is 18 (a new storage key so the old default of 14 doesn't stick).
  const [depth, setDepth] = useState(() => load("rookwise.depth18", 18));
  // When the engine's best move is revealed: only after you move (default), or before.
  const [bestTiming, setBestTiming] = useState<BestTiming>(() => load("rookwise.bestTiming", "after"));
  // Your own tries, kept as separate sub-lines under the game's main line. Each is a full path.
  const [vars, setVars] = useState<MoveRec[][]>([]);
  const [flavor, setFlavor] = useState<EngineFlavor>(() => load("rookwise.flavor", "lite"));
  const [engineNote, setEngineNote] = useState("");
  const [hintFen, setHintFen] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ fens: string[]; ucis: string[]; sans: string[]; idx: number; label: string } | null>(null);
  const [theme, setTheme] = useState(() => load("rookwise.theme2", "vintage"));
  const [pieceSet, setPieceSet] = useState(() => load("rookwise.pieces", "carved"));
  const [muted, setMutedState] = useState(isMuted());
  const [fx, setFx] = useState<BoardFx | null>(null);
  const [fxOn, setFxOn] = useState(() => load("rookwise.fx", true));
  // Moves whose animation already played, so stepping back and forth doesn't repeat it.
  const fxPlayed = useRef(new Set<string>());
  const [tab, setTab] = useState<Tab>("games");
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<View>(() => parseHash());
  const [stage, setStage] = useState<"summary" | "moves">("summary");
  const [avatars, setAvatars] = useState<{ w: string | null; b: string | null }>({ w: null, b: null });
  const [explainReq, setExplainReq] = useState(0);
  const [autoplay, setAutoplay] = useState(false);
  const [varClass, setVarClass] = useState<Record<string, MoveReview>>({});
  const liveCache = useRef(new Map<string, EngineResult>());
  useEffect(() => {
    fxPlayed.current.clear();
  }, [gameKey]);
  const classDepth = Math.min(depth, 16);
  const [engineOpen, setEngineOpen] = useState(() => load("rookwise.engineOpen", true));
  useEffect(() => save("rookwise.engineOpen", engineOpen), [engineOpen]);
  const [user, setUser] = useState<AppUser | null | undefined>(undefined);
  const [accounts, setAccounts] = useState<SavedAccount[]>([]);
  const [saveNote, setSaveNote] = useState("");
  const saveTarget = useRef<SaveTarget | null>(null);

  useEffect(() => {
    const on = () => setView(parseHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const reloadAccounts = useCallback(async () => {
    try {
      setAccounts((await api.accounts()).accounts);
    } catch {
      setAccounts([]);
    }
  }, []);
  useEffect(() => {
    if (DEMO) return void setUser(null);
    api
      .me()
      .then((r) => {
        setUser(r.user);
        if (r.user) void reloadAccounts();
      })
      .catch(() => setUser(null));
  }, [reloadAccounts]);
  // The home and report pages need an account.
  useEffect(() => {
    if (user === null && (view.name === "home" || view.name === "report")) go({ name: "login" });
  }, [user, view]);

  const liveEngine = useRef<Engine | null>(null);
  const reviewEngine = useRef<Engine | null>(null);
  const reviewSignal = useRef({ cancelled: false });
  const reviewDepthOverride = useRef<number | null>(null);
  const pendingFlavor = useRef<EngineFlavor | undefined>(undefined);
  const latestGame = useRef<GameData | null>(null);
  const fxKey = useRef(0);

  useEffect(() => save("rookwise.showBest2", showBest), [showBest]);
  useEffect(() => save("rookwise.flavor", flavor), [flavor]);
  useEffect(() => save("rookwise.depth18", depth), [depth]);
  useEffect(() => save("rookwise.bestTiming", bestTiming), [bestTiming]);
  useEffect(() => save("rookwise.theme2", theme), [theme]);
  useEffect(() => save("rookwise.pieces", pieceSet), [pieceSet]);

  const fen = ply === 0 ? game.startFen : line[ply - 1].after;
  const divergeAt = useMemo(() => divergence(line, game.moves), [line, game]);
  const inVariation = divergeAt < line.length;

  // Live engine analysis of the current position.
  useEffect(() => {
    const eng = getEngine(liveEngine, flavor);
    setLive(null);
    eng.stop();
    // A move you tried yourself is classified from the positions before and after it,
    // so make sure the position before it has been searched deep enough.
    const m = ply > 0 ? line[ply - 1] : null;
    if (m && ply - 1 >= divergeAt && !varClass[`${m.before}|${m.uci}`] && (liveCache.current.get(m.before)?.depth ?? 0) < classDepth) {
      void eng.analyze(m.before, { depth: classDepth, multipv: 3 }).then((r) => {
        if (r.lines.length) liveCache.current.set(m.before, r);
      });
    }
    if (gameStatus(fen).over) return;
    let current = true;
    void eng.analyze(fen, {
      depth: Math.min(30, depth + 6),
      multipv: 3,
      onUpdate: (r) => {
        if (r.lines.length >= Math.min(2, legalCount(fen))) liveCache.current.set(r.fen, r);
        if (current) setLive(r);
      },
    });
    return () => {
      current = false;
    };
  }, [fen, flavor, depth]);


  // Classify a move you played yourself once both positions are evaluated.
  useEffect(() => {
    const m = ply > 0 ? line[ply - 1] : null;
    if (!m || ply - 1 < divergeAt) return;
    const key = `${m.before}|${m.uci}`;
    if (varClass[key]) return;
    const before = liveCache.current.get(m.before);
    if (!before || before.depth < classDepth) return;
    const over = gameStatus(fen).over;
    const after: EngineResult | null = over ? { fen, depth: 0, lines: [], bestMove: null } : live && live.fen === fen && live.depth >= classDepth ? live : null;
    if (!after) return;
    const pi = ply - 2;
    const prev = pi < 0 ? undefined : pi < divergeAt ? review?.moves[pi]?.classification : varClass[`${line[pi].before}|${line[pi].uci}`]?.classification;
    const r = classifyMove(m, positionFromResult(m.before, before), positionFromResult(fen, after), { prev });
    setVarClass((v) => ({ ...v, [key]: r }));
    const c = r.classification;
    if (!gameStatus(fen).mate && (c === "brilliant" || c === "great") && !fxPlayed.current.has(key)) {
      fxPlayed.current.add(key);
      if (fxOn) setFx({ key: ++fxKey.current, kind: c, square: m.to });
      if (c === "brilliant") sounds.brilliant();
      else sounds.great();
    } else if (c === "blunder") sounds.blunder();
  }, [live, fen, ply, line, divergeAt, varClass, review, classDepth, fxOn]);

  // Leave the hint and the line preview when the position changes.
  useEffect(() => {
    setHintFen(null);
    setPreview(null);
  }, [fen]);

  // Step through the previewed engine line.
  useEffect(() => {
    if (!preview || preview.idx >= preview.fens.length - 1) return;
    const t = setTimeout(() => {
      setPreview((p) => (p ? { ...p, idx: p.idx + 1 } : p));
      sounds.move();
    }, 900);
    return () => clearTimeout(t);
  }, [preview]);

  useEffect(
    () => () => {
      liveEngine.current?.destroy();
      reviewEngine.current?.destroy();
      liveEngine.current = null;
      reviewEngine.current = null;
    },
    [],
  );

  const playFx = useCallback(
    (moves: MoveRec[], p: number, rev: GameReview | null, div: number, replay = false, jump = false) => {
      const m = moves[p - 1];
      if (!m) return;
      const st = gameStatus(m.after);
      const key = ++fxKey.current;
      if (st.mate) {
        const loser = st.turn;
        const winner = loser === "w" ? "b" : "w";
        setFx({
          key,
          kind: "mate",
          square: kingSquare(m.after, loser),
          matedKing: kingSquare(m.after, loser),
          winnerKing: kingSquare(m.after, winner),
          winnerLabel: `${winner === "w" ? "White" : "Black"} wins`,
        });
        sounds.mate();
        return;
      }
      const cls = rev && p - 1 < div ? rev.moves[p - 1]?.classification : p - 1 >= div ? varClassRef.current[`${m.before}|${m.uci}`]?.classification : undefined;
      // Brilliant and great moves animate once per move (or on Replay); everything else shows only its banner.
      const id = `${m.before}|${m.uci}`;
      const special = (cls === "brilliant" || cls === "great") && (replay || !fxPlayed.current.has(id));
      if (special) {
        fxPlayed.current.add(id);
        if (cls === "brilliant") sounds.brilliant();
        else sounds.great();
        setFx(fxOnRef.current ? { key, kind: cls, square: m.to } : null);
        return;
      }
      if (jump) sounds.move();
      else if (cls === "blunder") sounds.blunder();
      else if (st.check) sounds.check();
      else if (m.promotion) sounds.promote();
      else if (m.captured) sounds.capture();
      else if (/^O-O/.test(m.san)) sounds.castle();
      else sounds.move();
      setFx(null);
    },
    [],
  );
  const fxOnRef = useRef(fxOn);
  fxOnRef.current = fxOn;
  const varClassRef = useRef(varClass);
  varClassRef.current = varClass;

  const goTo = useCallback(
    (p: number) => {
      const clamped = Math.max(0, Math.min(line.length, p));
      // Stepping forward plays the move's effect. Jumping straight to a move (from the move
      // list, the graph or Latest) also plays a brilliant or great effect that hasn't been
      // seen yet. Stepping back never does.
      if (clamped === ply + 1) playFx(line, clamped, review, divergeAt);
      else if (clamped > 0 && clamped !== ply && clamped !== ply - 1) playFx(line, clamped, review, divergeAt, false, true);
      else setFx(null);
      setPly(clamped);
    },
    [line, ply, review, divergeAt, playFx],
  );

  // Autoplay through the game in the review panel.
  useEffect(() => {
    if (!autoplay) return;
    if (ply >= line.length || tab !== "review" || stage !== "moves") {
      setAutoplay(false);
      return;
    }
    // Give a celebration time to finish before the next move (not under reduced motion).
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fxLen = !reduced && fx && isMoveFx(fx.kind) ? FX_DURATION[fx.kind] + 300 : 0;
    const t = setTimeout(() => goTo(ply + 1), Math.max(1300, fxLen));
    return () => clearTimeout(t);
  }, [autoplay, ply, line.length, goTo, tab, stage, fx]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable)) return;
      if (e.key === "ArrowLeft") goTo(ply - 1);
      else if (e.key === "ArrowRight") goTo(ply + 1);
      else if (e.key === "ArrowUp" || e.key === "Home") goTo(0);
      else if (e.key === "ArrowDown" || e.key === "End") goTo(line.length);
      else if (e.key === "f") setOrientation((o) => (o === "w" ? "b" : "w"));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goTo, ply, line.length]);

  function onMove(from: string, to: string, promotion?: string) {
    const rec = tryMove(fen, from, to, promotion);
    if (!rec) return false;
    if (tab === "review" && stage === "summary") setStage("moves");
    let next: MoveRec[];
    if (line[ply]?.uci === rec.uci) next = line;
    // Playing the game's own move from the main line takes you back onto it.
    else if (ply <= divergeAt && game.moves[ply]?.uci === rec.uci) next = game.moves;
    else next = [...line.slice(0, ply), rec];
    const div = divergence(next, game.moves);
    // A move off the game's line starts (or extends) a sub-line; the main line stays as it was.
    if (game.moves.length && div < next.length && next !== line) {
      setVars((vs) => {
        const i = vs.findIndex((v) => v === line || (divergence(v, game.moves) === div && v[div]?.uci === next[div].uci));
        if (i < 0) return [...vs, next];
        const copy = vs.slice();
        copy[i] = next;
        return copy;
      });
    }
    setLine(next);
    playFx(next, ply + 1, review, div);
    setPly(ply + 1);
    return true;
  }

  function startReview(g: GameData, fl?: EngineFlavor) {
    reviewSignal.current.cancelled = true;
    const signal = { cancelled: false };
    reviewSignal.current = signal;
    if (!g.moves.length) return;
    const eng = getEngine(reviewEngine, fl ?? pendingFlavor.current ?? flavor);
    pendingFlavor.current = undefined;
    setReview(null);
    setProgress(0);
    const d = reviewDepthOverride.current ?? depth;
    reviewDepthOverride.current = null;
    void reviewGame(eng, g, {
      depth: d,
      signal,
      onProgress: (d, t) => !signal.cancelled && setProgress(d / t),
    }).then((r) => {
      if (signal.cancelled || !r) return;
      setReview(r);
      setProgress(null);
      const t = saveTarget.current;
      if (t && t.game === g) {
        const key = t.meta.key ?? `pgn:${hashStr(`${g.headers.White}|${g.headers.Black}|${g.headers.Date}|${g.moves.map((m) => m.uci).join("")}`)}`;
        const summary = summarizeGame(g.moves, r, g.headers, t.color, { key, url: t.meta.url, date: t.meta.date, timeClass: t.meta.timeClass });
        const acc = accounts.find((a) => a.id === t.accountId);
        api
          .saveAnalysis(t.accountId, summary)
          .then(() => {
            setSaveNote(`Saved to ${acc?.username ?? "your"} report.`);
            void reloadAccounts();
          })
          .catch((e) => setSaveNote(`Couldn't save this review: ${e instanceof Error ? e.message : e}`));
      }
    });
  }

  function loadPgn(pgn: string, user?: string, meta?: LoadMeta & { accountId?: string; color?: "w" | "b" }) {
    try {
      const g = parsePgn(pgn);
      if (!g.moves.length) throw new Error("That PGN has no moves.");
      setLoadError("");
      setGame(g);
      setVars([]);
      setGameKey(`${g.headers.White}-${g.headers.Black}-${g.headers.Date}-${g.moves.length}-${Date.now()}`);
      setLine(g.moves);
      setPly(0);
      setFx(null);
      const mine = user ? (g.headers.White?.toLowerCase() === user.toLowerCase() ? "w" : g.headers.Black?.toLowerCase() === user.toLowerCase() ? "b" : null) : null;
      const myColor = meta?.color ?? mine;
      setMe(myColor);
      setOrientation(myColor ?? "w");
      // Remember which saved account this review should count for.
      const acc = meta?.accountId
        ? accounts.find((a) => a.id === meta.accountId)
        : user && meta
          ? accounts.find((a) => a.source === meta.source && a.username.toLowerCase() === user.toLowerCase())
          : undefined;
      saveTarget.current = acc && myColor && meta ? { game: g, accountId: acc.id, color: myColor, meta } : null;
      setSaveNote(acc && !myColor ? `Couldn't tell which side ${acc.username} played, so this game won't be added to the report.` : "");
      // Pick engine settings that suit the player's rating.
      let pickedFlavor: EngineFlavor | undefined;
      const elos = [g.headers.WhiteElo, g.headers.BlackElo].map((x) => parseInt(x ?? "", 10)).filter((x) => x > 0);
      const myElo = myColor ? parseInt(g.headers[myColor === "w" ? "WhiteElo" : "BlackElo"] ?? "", 10) : NaN;
      const elo = myElo > 0 ? myElo : elos.length ? Math.round(elos.reduce((a, b) => a + b, 0) / elos.length) : NaN;
      if (elo > 0) {
        // Strong players get the full network; depth stays at your setting (18 by default).
        const pick = { f: elo < 2300 ? ("lite" as const) : ("full" as const), d: depth };
        setFlavor(pick.f);
        pickedFlavor = pick.f;
        setEngineNote(`Rating about ${elo}: using ${pick.f === "full" ? "Stockfish 19 Full" : "Stockfish 19 Lite"} at depth ${pick.d}. You can change this in the engine panel.`);
      } else setEngineNote("");
      setTab("review");
      setStage("summary");
      setReview(null);
      setProgress(null);
      reviewSignal.current.cancelled = true;
      pendingFlavor.current = pickedFlavor;
      // Profile pictures (Chess.com only; others get a placeholder).
      setAvatars({ w: null, b: null });
      const src = meta?.source === "chesscom" || meta?.source === "lichess" ? meta.source : sourceFromHeaders(g.headers);
      const reqKey = g;
      for (const side of ["w", "b"] as const) {
        const name = g.headers[side === "w" ? "White" : "Black"];
        if (name)
          void fetchAvatar(src, name).then((url) => {
            if (url && latestGame.current === reqKey) setAvatars((a) => ({ ...a, [side]: url }));
          });
      }
      latestGame.current = g;
      startReview(g, pickedFlavor);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't read that PGN.");
    }
  }

  function newBoard(fenStart?: string) {
    reviewSignal.current.cancelled = true;
    saveTarget.current = null;
    setSaveNote("");
    const g = emptyGame(fenStart);
    setGame(g);
    setVars([]);
    setGameKey(`empty-${Date.now()}`);
    setLine([]);
    setPly(0);
    setReview(null);
    setProgress(null);
    setFx(null);
    setMe(null);
    setStage("moves");
    setAvatars({ w: null, b: null });
    latestGame.current = g;
  }

  // Static preview build: open with a famous sample game already loaded.
  const demoLoaded = useRef(false);
  useEffect(() => {
    if (DEMO && !demoLoaded.current) {
      demoLoaded.current = true;
      loadPgn(SAMPLE_PGN);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function playLine(pv: string[], from = fen, label = "Engine line") {
    const ucis = pv.slice(0, 10);
    if (!ucis.length) return;
    const fens = [from];
    for (let i = 0; i < ucis.length; i++) fens.push(playUci(fens[i], [ucis[i]]));
    setPreview({ fens, ucis, sans: pvToSan(from, ucis, 10), idx: 0, label });
  }

  // Jump to a move of the main line, or of one of your sub-lines.
  function selectMain(p: number) {
    if (line === game.moves) return goTo(p);
    setLine(game.moves);
    setPly(Math.max(0, Math.min(game.moves.length, p)));
    setFx(null);
  }
  function selectVar(v: MoveRec[], p: number) {
    if (line === v) return goTo(p);
    setLine(v);
    setPly(p);
    playFx(v, p, review, divergence(v, game.moves), false, true);
  }
  function removeVar(v: MoveRec[]) {
    setVars((vs) => vs.filter((x) => x !== v));
    if (line === v) {
      const d = divergence(v, game.moves);
      setLine(game.moves);
      setPly(Math.min(ply, d));
      setFx(null);
    }
  }

  // ---- derived view data ----
  const current = ply > 0 ? line[ply - 1] : null;
  const varOf = (idx: number) => (line[idx] ? varClass[`${line[idx].before}|${line[idx].uci}`] : undefined);
  const curReview = ply > 0 ? (ply - 1 < divergeAt ? (review?.moves[ply - 1] ?? null) : (varOf(ply - 1) ?? null)) : null;
  const curPending = ply > 0 && ply - 1 >= divergeAt && !curReview;
  const liveScore = liveWhiteScore(live);
  const status = gameStatus(fen);
  const barScore: Score | null = status.mate
    ? { type: "mate", value: status.turn === "w" ? -0.5 : 0.5 }
    : status.draw
      ? { type: "cp", value: 0 }
      : (liveScore ?? (review && ply <= divergeAt ? review.positions[ply]?.score : null) ?? null);

  const arrows: Arrow[] = [];
  if (curReview && current && curReview.bestUci && !["best", "brilliant", "great", "forced", "excellent"].includes(curReview.classification)) {
    arrows.push({ from: curReview.bestUci.slice(0, 2), to: curReview.bestUci.slice(2, 4), color: "#38bdf8", opacity: 0.55 });
  }
  const beforeMode = bestTiming === "before";
  // "After" mode never shows the side to move what to play, unless you peek at this position.
  const showHint = beforeMode ? showBest || hintFen === fen : hintFen === fen;
  const peeking = !beforeMode && hintFen === fen;
  const showLines = beforeMode || peeking;

  // The best move in the position before the current move, for "after" mode.
  const prevBest: { san: string; pv: string[]; score: Score | null } | null = (() => {
    if (!current) return null;
    const idx = ply - 1;
    if (review && idx < divergeAt && review.positions[idx]?.pv.length) {
      const pos = review.positions[idx];
      return { san: pos.bestSan ?? pvToSan(current.before, pos.pv, 1)[0], pv: pos.pv, score: pos.score };
    }
    const r = liveCache.current.get(current.before);
    if (r?.lines[0]?.pv.length) return { san: pvToSan(current.before, r.lines[0].pv, 1)[0], pv: r.lines[0].pv, score: liveWhiteScore(r) };
    return null;
  })();
  const playedBest = !!prevBest && !!current && prevBest.pv[0] === current.uci;
  if (!preview && showHint && live?.lines[0]?.pv[0] && !status.over) {
    const u = live.lines[0].pv[0];
    arrows.push({ from: u.slice(0, 2), to: u.slice(2, 4), color: "#22c55e", opacity: 0.8 });
  }

  const hdr = game.headers;
  const whiteName = hdr.White && hdr.White !== "?" ? hdr.White : "White";
  const blackName = hdr.Black && hdr.Black !== "?" ? hdr.Black : "Black";
  const players: { w: PlayerInfo; b: PlayerInfo } = {
    w: { name: whiteName, elo: hdr.WhiteElo, avatar: avatars.w },
    b: { name: blackName, elo: hdr.BlackElo, avatar: avatars.b },
  };
  const top = orientation === "w" ? "b" : "w";
  const bottom = orientation;

  // ---- AI teacher prompt builders ----
  const gameHeader = () => {
    const meLine = me ? `The student played ${me === "w" ? "White" : "Black"}.` : "The student's color is unknown.";
    return `Game: ${whiteName}${hdr.WhiteElo ? ` (${hdr.WhiteElo})` : ""} vs ${blackName}${hdr.BlackElo ? ` (${hdr.BlackElo})` : ""}${hdr.Result ? `, result ${hdr.Result}` : ""}${hdr.TimeControl ? `, time control ${hdr.TimeControl}` : ""}. ${meLine}`;
  };

  const buildMovePrompt = () => {
    if (!current) return null;
    const idx = ply - 1;
    const parts = [gameHeader(), `Moves so far: ${movesText(line.slice(0, ply))}`, `Position before the move (FEN): ${current.before}`, `Move to explain: ${moveLabel(current)} (played by ${current.color === "w" ? "White" : "Black"}).`];
    if (curReview && review) {
      const before = review.positions[idx].score;
      const after = review.positions[idx + 1].score;
      parts.push(
        `Stockfish (depth ${review.depth}) evaluation, White's point of view: before ${formatScore(before)}, after ${formatScore(after)}.`,
        `Rookwise classified the move as: ${CLASS_INFO[curReview.classification].label} (the mover's winning chances dropped by ${curReview.loss.toFixed(1)} percentage points).${curReview.sacrifice ? " The move gives up material." : ""}`,
        curReview.bestSan && curReview.bestUci !== current.uci
          ? `Engine's best move instead: ${curReview.bestSan}. Best line: ${curReview.bestPvSan.join(" ")}.`
          : "This was the engine's top choice.",
        review.positions[idx + 1].pvSan.length ? `Engine's expected continuation after the played move: ${review.positions[idx + 1].pvSan.join(" ")}.` : "",
      );
    } else if (live?.lines.length) {
      parts.push(
        `Stockfish evaluation of the position after the move (White's point of view): ${formatScore(liveScore)} at depth ${live.depth}.`,
        `Engine's best continuation from here: ${pvToSan(fen, live.lines[0].pv, 8).join(" ")}.`,
      );
    }
    if (status.mate) parts.push("The move delivers checkmate.");
    parts.push("Explain this move to me: what it does, whether it was good, what the better idea was (if any), and one lesson to remember.");
    return parts.filter(Boolean).join("\n");
  };

  // Data for Coach Rook's short note on the current move (null until the engine has it).
  const coachRequest = ((): CoachNoteRequest | null => {
    if (!current) return null;
    const idx = ply - 1;
    const base: CoachNoteRequest = {
      fen: current.before,
      uci: current.uci,
      moveLabel: moveLabel(current),
      student: me,
      recent: movesText(line.slice(Math.max(0, idx - 10), idx)),
      mate: status.mate || undefined,
    };
    const withReview = (r: MoveReview) => ({
      classification: r.classification,
      loss: r.loss,
      sacrifice: r.sacrifice || undefined,
      ...(r.bestSan && r.bestUci !== current.uci && !["best", "brilliant", "great", "forced"].includes(r.classification)
        ? { bestSan: r.bestSan, bestLine: r.bestPvSan.slice(0, 6) }
        : {}),
    });
    if (review && idx < divergeAt && curReview) {
      const after = review.positions[idx + 1];
      return {
        ...base,
        ...withReview(curReview),
        evalBefore: formatScore(review.positions[idx].score),
        evalAfter: formatScore(after.score),
        pvAfterUci: after.pv.slice(0, 6),
        pvAfterSan: after.pvSan.slice(0, 6),
      };
    }
    if (progress !== null && idx < divergeAt) return null; // a full review is running; wait for it
    const beforeScore = liveWhiteScore(liveCache.current.get(current.before) ?? null);
    const afterRes = live && live.fen === fen ? live : (liveCache.current.get(fen) ?? null);
    if (status.over) return { ...base, ...(curReview ? withReview(curReview) : {}) };
    if (idx >= divergeAt && !curReview) return null; // your own move is still being classified
    if (!afterRes || afterRes.depth < Math.min(depth, 12)) return null;
    const afterScore = liveWhiteScore(afterRes);
    return {
      ...base,
      ...(curReview ? withReview(curReview) : {}),
      evalBefore: beforeScore ? formatScore(beforeScore) : undefined,
      evalAfter: afterScore ? formatScore(afterScore) : undefined,
      pvAfterUci: afterRes.lines[0]?.pv.slice(0, 6),
      pvAfterSan: afterRes.lines[0] ? pvToSan(fen, afterRes.lines[0].pv, 6) : undefined,
    };
  })();

  const buildGamePrompt = () => {
    if (!game.moves.length) return null;
    const parts = [gameHeader(), `Full game: ${movesText(game.moves)}`];
    if (review) {
      parts.push(`Accuracy: White ${review.accuracy.w.toFixed(1)}, Black ${review.accuracy.b.toFixed(1)}.`);
      const key = review.moves
        .map((r, i) => ({ r, m: game.moves[i], i }))
        .filter(({ r }) => ["brilliant", "great", "inaccuracy", "mistake", "miss", "blunder"].includes(r.classification))
        .slice(0, 25)
        .map(
          ({ r, m, i }) =>
            `- ${moveLabel(m)}: ${CLASS_INFO[r.classification].label}; eval ${formatScore(review.positions[i].score)} → ${formatScore(review.positions[i + 1].score)}${r.bestSan && r.bestUci !== m.uci ? `; best was ${r.bestSan}` : ""}`,
        );
      if (key.length) parts.push(`Key moments found by Stockfish:\n${key.join("\n")}`);
    }
    parts.push(
      `Give me a short review of this game${me ? " from my side" : ""}: how the opening went, the 2-3 turning points, and the 3 most useful lessons to practice. Keep it under 250 words.`,
    );
    return parts.join("\n");
  };

  const buildPositionContext = () => {
    const parts = [gameHeader(), `Moves so far: ${line.length ? movesText(line.slice(0, ply)) : "(none)"}`, `Current position (FEN): ${fen}. ${status.turn === "w" ? "White" : "Black"} to move.`];
    if (live?.lines.length) {
      parts.push(
        `Stockfish (depth ${live.depth}) top lines, White's point of view:\n` +
          live.lines
            .map((l) => `- ${formatScore(live.fen.split(" ")[1] === "w" ? l.score : negate(l.score))}: ${pvToSan(fen, l.pv, 8).join(" ")}`)
            .join("\n"),
      );
    }
    return parts.join("\n");
  };

  const PlayerBar = ({ side }: { side: "w" | "b" }) => (
    <div className={`player-bar ${status.turn === side && !status.over ? "to-move" : ""}`}>
      <Avatar p={players[side]} color={side} size={28} />
      <span className="pname">{players[side].name}</span>
      {players[side].elo && <span className="pelo">{players[side].elo}</span>}
      {review && <span className="pacc">{(side === "w" ? review.accuracy.w : review.accuracy.b).toFixed(1)}%</span>}
      {me === side && <span className="you">you</span>}
    </div>
  );

  const canReplay = !!curReview && (curReview.classification === "brilliant" || curReview.classification === "great") && !status.mate;
  // Read out the move and its classification for screen readers as soon as it is known.
  const announce = current ? `${moveLabel(current)}${curReview ? `, ${CLASS_INFO[curReview.classification].label.toLowerCase()} move` : ""}` : "";

  const engineDetails = (
    <details className="engine-lines" open={engineOpen} onToggle={(e) => setEngineOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="el-head">
        <span>Stockfish 19 · engine lines</span>
        <span className="muted">{status.over ? (status.mate ? "Checkmate" : "Draw") : live ? `${formatScore(liveScore)} · depth ${live.depth}` : "thinking…"}</span>
      </summary>
      <div className="engine-settings">
        <label>
          Engine
          <select aria-label="Engine" value={flavor} onChange={(e) => setFlavor(e.target.value as EngineFlavor)}>
            {(Object.keys(ENGINE_FLAVORS) as EngineFlavor[]).map((f) => (
              <option key={f} value={f}>
                {ENGINE_FLAVORS[f].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Depth
          <select aria-label="Depth" value={depth} onChange={(e) => setDepth(+e.target.value)}>
            {[10, 12, 14, 16, 18, 20, 22].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      {engineNote && <div className="engine-note">{engineNote}</div>}
      {!status.over && !showLines && (
        <div className="el-hidden">
          <span className="muted">Engine lines stay hidden until you move, so you can find the move yourself.</span>
          <button type="button" className="link-btn" disabled={!live?.lines[0]} onClick={() => setHintFen(fen)}>
            Peek
          </button>
        </div>
      )}
      {!status.over &&
        showLines &&
        live?.lines.map((l) => {
          const s = live.fen.split(" ")[1] === "w" ? l.score : negate(l.score);
          return (
            <button type="button" className="el-line clickable" key={l.multipv} onClick={() => playLine(l.pv)} title="Play this line on the board">
              <span className={`el-score ${(s.type === "mate" ? s.value > 0 : s.value >= 0) ? "pos" : "neg"}`}>{formatScore(s)}</span>
              <span className="el-pv">{pvToSan(fen, l.pv, 10).join(" ")}</span>
            </button>
          );
        })}
    </details>
  );

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="logo">
            <img src={`${import.meta.env.BASE_URL}pieces/cburnett/wR.svg`} alt="" />
          </span>
          <h1 className="brand-name">Rookwise</h1>
          <span className="brand-tag">game review · engine · coach</span>
        </a>
        <nav className="top-nav" aria-label="Main">
          <a href="#/" className={view.name === "analyze" ? "on" : ""} aria-current={view.name === "analyze" ? "page" : undefined}>
            Analyze
          </a>
          <a href="#/puzzles" className={view.name === "puzzles" ? "on" : ""} aria-current={view.name === "puzzles" ? "page" : undefined}>
            Puzzles
          </a>
          {user && (
            <a href="#/home" className={view.name === "home" || view.name === "report" ? "on" : ""} aria-current={view.name === "home" || view.name === "report" ? "page" : undefined}>
              My home
            </a>
          )}
        </nav>
        <div className="top-controls">
          <SettingsMenu
            theme={theme}
            setTheme={setTheme}
            pieceSet={pieceSet}
            setPieceSet={setPieceSet}
            animations={fxOn}
            setAnimations={(v) => {
              setFxOn(v);
              save("rookwise.fx", v);
              if (!v) setFx((f) => (f && f.kind !== "mate" ? null : f));
            }}
            bestTiming={bestTiming}
            setBestTiming={(t) => {
              setBestTiming(t);
              setHintFen(null);
            }}
            muted={muted}
            setMuted={(m) => {
              setMuted(m);
              setMutedState(m);
            }}
          />
          {!DEMO &&
            (user ? (
              <button
                className="ghost small-btn"
                title={user.email}
                onClick={() =>
                  void api.logout().finally(() => {
                    setUser(null);
                    setAccounts([]);
                    saveTarget.current = null;
                    go({ name: "analyze" });
                  })
                }
              >
                Sign out
              </button>
            ) : (
              <a className="btn-link" href="#/login">
                Sign in
              </a>
            ))}
        </div>
      </header>

      {DEMO && (
        <p className="demo-note">
          Preview version with a sample game (Morphy's Opera Game, 1858). Use ▶ or the arrow keys to step through it, or paste your own PGN under Games. Chess.com and Lichess import and Coach Rook work in the full app you run locally.
        </p>
      )}
      {view.name === "login" || view.name === "signup" ? (
        <AuthView
          key={view.name}
          initial={view.name}
          onDone={(u) => {
            setUser(u);
            void reloadAccounts();
            go({ name: "home" });
          }}
        />
      ) : view.name === "puzzles" ? (
        <Puzzles
          user={DEMO ? null : user}
          theme={theme}
          pieceSet={pieceSet}
          onAnalyze={(f, o) => {
            go({ name: "analyze" });
            newBoard(f);
            setOrientation(o);
            setTab("review");
            window.scrollTo(0, 0);
          }}
        />
      ) : view.name === "home" && user ? (
        <HomeView
          user={user}
          accounts={accounts}
          reloadAccounts={reloadAccounts}
          onReport={(id) => go({ name: "report", id })}
          onAnalyze={(pgn, u, meta) => {
            go({ name: "analyze" });
            loadPgn(pgn, u, meta);
          }}
        />
      ) : view.name === "report" && user ? (
        <ReportView
          accountId={view.id}
          onBack={() => go({ name: "home" })}
          onOpenFen={(f) => {
            go({ name: "analyze" });
            newBoard(f);
            setOrientation(f.split(" ")[1] === "b" ? "b" : "w");
            setEngineNote("Position from your report. Press 💡 Best move to see what you should have played.");
            setTab("review");
            window.scrollTo(0, 0);
          }}
        />
      ) : null}
      <main className={`layout${tab === "review" && stage === "moves" ? " review-moves" : ""}`} hidden={view.name !== "analyze"}>
        <section className="board-col">
          <PlayerBar side={top} />
          <div className="board-row">
            <EvalBar score={barScore} orientation={orientation} />
            <Board
              fen={preview ? preview.fens[preview.idx] : fen}
              orientation={orientation}
              lastMove={
                preview
                  ? preview.idx > 0
                    ? { from: preview.ucis[preview.idx - 1].slice(0, 2), to: preview.ucis[preview.idx - 1].slice(2, 4) }
                    : current
                      ? { from: current.from, to: current.to }
                      : null
                  : current
                    ? { from: current.from, to: current.to }
                    : null
              }
              arrows={preview ? [] : arrows}
              badge={!preview && curReview && current ? { square: current.to, classification: curReview.classification } : null}
              fx={preview ? null : fx}
              onMove={preview ? undefined : onMove}
              theme={theme}
              pieceSet={pieceSet}
            />
          </div>
          <PlayerBar side={bottom} />

        </section>

        <aside className="side">
          <div className="tabs" role="tablist" aria-label="Panels">
            {(["games", "review", "coach"] as Tab[]).map((t) => (
              <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls={`panel-${t}`} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                {t[0].toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
          <div className="sr-only" aria-live="polite" aria-atomic="true">
            {announce}
          </div>

          {current && tab === "coach" && (
            <MoveCard move={current} review={curReview} label={moveLabel(current)} mate={status.mate} />
          )}

          <div className="tab-body" role="tabpanel" id="panel-games" aria-labelledby="tab-games" hidden={tab !== "games"}>
            <ImportPanel onLoad={loadPgn} />
            {user && accounts.length > 0 && (
              <p className="muted small">Games from your saved accounts are added to their report after the review. <a href="#/home">Your home page</a></p>
            )}
            {loadError && (
              <p className="error" role="alert">
                {loadError}
              </p>
            )}
            <button className="ghost" onClick={() => newBoard()}>
              New empty board
            </button>
          </div>

          <div className="tab-body review-body" role="tabpanel" id="panel-review" aria-labelledby="tab-review" hidden={tab !== "review"}>
            {saveNote && <p className="save-note">{saveNote}</p>}
            {stage === "summary" && game.moves.length > 0 ? (
              <>
                <div className="gr-title">
                  <span>Game Review</span>
                  {review && progress === null && (
                    <button className="link-btn" onClick={() => startReview(game)} title="Analyse again with the current engine settings">
                      Re-run
                    </button>
                  )}
                </div>
                <GameSummaryCard
                  players={players}
                  me={me}
                  review={review}
                  progress={progress}
                  moves={game.moves}
                  engineLabel={`${(pendingFlavor.current ?? flavor) === "full" ? "Stockfish Full" : "Stockfish Lite"}, depth ${reviewDepthOverride.current ?? depth}`}
                  onStart={() => startReview(game)}
                  onReviewMoves={() => {
                    setStage("moves");
                    setLine(game.moves);
                    if (ply === 0) goTo(1);
                  }}
                />
                {engineDetails}
              </>
            ) : (
              <div className="gr-moves">
                <div className="gr-top">
                <div className="gr-title">
                  {game.moves.length > 0 ? (
                    <button className="link-btn" onClick={() => setStage("summary")}>
                      <Icon name="chevronLeft" size={16} /> Summary
                    </button>
                  ) : (
                    <span>Analysis</span>
                  )}
                  {review && (
                    <span className="muted small">
                      {whiteName} {review.accuracy.w.toFixed(1)} · {blackName} {review.accuracy.b.toFixed(1)}
                    </span>
                  )}
                </div>
                <CoachNote moveKey={current ? `${current.before}|${current.uci}` : null} request={coachRequest} onMore={() => setTab("coach")} />
                {current ? (
                  <MoveCard move={current} review={curReview} label={moveLabel(current)} mate={status.mate} pending={curPending} />
                ) : (
                  <div className="move-card">
                    <div className="mc-text muted">Starting position. Make a move on the board or press Next.</div>
                  </div>
                )}
                {beforeMode ? (
                  <div className="tools-row">
                    <button
                      className="hint-btn"
                      disabled={!live?.lines[0] || status.over}
                      aria-pressed={hintFen === fen}
                      onClick={() => setHintFen(hintFen === fen ? null : fen)}
                      title="Show the engine's best move in this position"
                    >
                      <Icon name="bulb" /> Best move
                    </button>
                    <button className="hint-btn" disabled={!live?.lines[0] || status.over} onClick={() => playLine(live?.lines[0]?.pv ?? [])} title="Play out the engine's best line on the board">
                      <Icon name="line" /> Show line
                    </button>
                    <button className="icon-btn" onClick={() => setOrientation((o) => (o === "w" ? "b" : "w"))} title="Flip board (f)" aria-label="Flip board">
                      <Icon name="flip" />
                    </button>
                    <label className="toggle">
                      <input type="checkbox" checked={showBest} onChange={(e) => setShowBest(e.target.checked)} /> Always show
                    </label>
                  </div>
                ) : (
                  <div className="tools-row">
                    <span className={`best-after${prevBest ? "" : " muted"}`} aria-live="polite">
                      <Icon name="bulb" />{" "}
                      {!current ? (
                        "Best move shows after you move"
                      ) : !prevBest ? (
                        "Checking the best move…"
                      ) : playedBest ? (
                        <>
                          <b>{current.san}</b> was best
                        </>
                      ) : (
                        <>
                          Best was <b>{prevBest.san}</b>
                        </>
                      )}
                    </span>
                    <button
                      className="hint-btn"
                      disabled={!current || !prevBest}
                      onClick={() => current && prevBest && playLine(prevBest.pv, current.before, playedBest ? "Best line" : `Best line instead of ${current.san}`)}
                      title="Play out the engine's best line from before this move"
                    >
                      <Icon name="line" /> Show line
                    </button>
                    <button className="icon-btn" onClick={() => setOrientation((o) => (o === "w" ? "b" : "w"))} title="Flip board (f)" aria-label="Flip board">
                      <Icon name="flip" />
                    </button>
                  </div>
                )}
              {preview && (
                <div className="preview-bar">
                  <span>
                    {preview.label}:{" "}
                    {preview.sans.map((s, i) => (
                      <b key={i} className={i < preview.idx ? "played" : ""}>
                        {s}{" "}
                      </b>
                    ))}
                  </span>
                  <button onClick={() => setPreview(null)}>Back to position</button>
                </div>
              )}

              {beforeMode && hintFen === fen && live?.lines[0] && !showBest && (
                <div className="hint-bar">
                  Best move: <b>{pvToSan(fen, live.lines[0].pv, 1)[0]}</b>{" "}
                  <span className="muted">
                    ({formatScore(liveScore)}, depth {live.depth})
                  </span>
                </div>
              )}
                <div className="gr-actions">
                  <button
                    disabled={ply === 0}
                    onClick={() => {
                      setTab("coach");
                      setExplainReq((n) => n + 1);
                    }}
                  >
                    <Icon name="explain" />
                    Explain
                  </button>
                  <button className="next-btn primary" disabled={ply >= line.length} onClick={() => goTo(ply + 1)}>
                    <Icon name="arrowRight" />
                    Next
                  </button>
                </div>
                </div>
                <div className="gr-scroll">
                {inVariation && game.moves.length > 0 && (
                  <button className="ghost" onClick={() => selectMain(Math.min(divergeAt, game.moves.length))}>
                    <Icon name="back" /> Back to main line
                  </button>
                )}
                {game.moves.length > 0 ? (
                  <MoveList
                    moves={game.moves}
                    ply={line === game.moves || ply <= divergeAt ? ply : -1}
                    review={review}
                    onSelect={selectMain}
                    divergeAt={game.moves.length}
                    subLines={vars.map((v, k) => {
                      const d = divergence(v, game.moves);
                      const active = line === v && ply > d;
                      return {
                        id: k,
                        at: d,
                        moves: v.slice(d),
                        activeIdx: active ? ply - d - 1 : -1,
                        classify: (i: number) => varClass[`${v[d + i].before}|${v[d + i].uci}`],
                        onSelect: (i: number) => selectVar(v, d + i + 1),
                        onRemove: () => removeVar(v),
                      };
                    })}
                  />
                ) : (
                  <MoveList moves={line} ply={ply} review={review} onSelect={goTo} divergeAt={divergeAt} extra={varOf} />
                )}
                {review && <EvalGraph
                  review={review}
                  ply={Math.min(ply, divergeAt)}
                  onSelect={(p) => {
                    if (line === game.moves) return goTo(p);
                    setLine(game.moves);
                    setPly(Math.max(0, Math.min(game.moves.length, p)));
                    setFx(null);
                  }}
                />}
                {engineDetails}
                </div>
                <div className="gr-nav" role="group" aria-label="Move navigation">
                  <button onClick={() => goTo(0)} disabled={ply === 0} title="First position (Home)" aria-label="First position">
                    <span className="nav-face"><Icon name="first" size={22} /></span>
                    <span className="nav-label" aria-hidden="true">First</span>
                  </button>
                  <button onClick={() => goTo(ply - 1)} disabled={ply === 0} title="Previous move (←)" aria-label="Previous move">
                    <span className="nav-face"><Icon name="prev" size={22} /></span>
                    <span className="nav-label" aria-hidden="true">Previous</span>
                  </button>
                  <button onClick={() => goTo(ply + 1)} disabled={ply >= line.length} title="Next move (→)" aria-label="Next move">
                    <span className="nav-face"><Icon name="next" size={22} /></span>
                    <span className="nav-label" aria-hidden="true">Next</span>
                  </button>
                  <button onClick={() => goTo(line.length)} disabled={ply >= line.length} title="Latest position (End)" aria-label="Latest position">
                    <span className="nav-face"><Icon name="last" size={22} /></span>
                    <span className="nav-label" aria-hidden="true">Latest</span>
                  </button>
                  <button
                    onClick={() => playFx(line, ply, review, divergeAt, true)}
                    disabled={!canReplay}
                    title="Replay the animation"
                    aria-label="Replay animation"
                  >
                    <span className="nav-face"><Icon name="replay" size={22} /></span>
                    <span className="nav-label" aria-hidden="true">Replay</span>
                  </button>
                  <button className={autoplay ? "on" : ""} onClick={() => setAutoplay(!autoplay)} title={autoplay ? "Pause" : "Play through the game"} aria-label={autoplay ? "Pause autoplay" : "Play through the game"} aria-pressed={autoplay}>
                    <span className="nav-face"><Icon name={autoplay ? "pause" : "auto"} size={22} /></span>
                    <span className="nav-label" aria-hidden="true">Auto</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="tab-body" role="tabpanel" id="panel-coach" aria-labelledby="tab-coach" hidden={tab !== "coach"}>
            <Teacher
              gameKey={gameKey}
              canExplain={ply > 0}
              moveLabel={current ? moveLabel(current) : null}
              buildMovePrompt={buildMovePrompt}
              buildGamePrompt={buildGamePrompt}
              buildPositionContext={buildPositionContext}
              explainRequest={explainReq}
            />
          </div>
        </aside>
      </main>
      <footer className="foot">
        Rookwise is open source (GPL-3.0). Engine: Stockfish 19 via stockfish.js. Pieces: Colin M.L. Burnett (GPLv2+). Games are loaded through the public Chess.com and Lichess APIs.
      </footer>
    </div>
  );
}

const CLASS_BLURB: Record<string, string> = {
  brilliant: "A strong and creative move that significantly improves your position.",
  great: "A strong move that was hard to find. It keeps you on top.",
  best: "The engine's top choice in this position.",
  excellent: "Nearly as good as the best move.",
  good: "A solid move that keeps the balance.",
  book: "A known opening move.",
  forced: "The only legal move.",
  inaccuracy: "Not a mistake, but there was something better.",
  mistake: "This gives away part of your advantage.",
  miss: "There was a strong chance here and it slipped by.",
  blunder: "This loses a lot. Look at the best move to see why.",
};

function MoveCard({ move, review, label, mate, pending = false }: { move: MoveRec; review: GameReview["moves"][number] | null; label: string; mate: boolean; pending?: boolean }) {
  const info = review ? CLASS_INFO[review.classification] : null;
  return (
    <div className={`move-card${info ? ` mc-${review!.classification}` : ""}`} style={info ? ({ borderColor: info.color, "--mc": info.color } as React.CSSProperties) : undefined}>
      {info && (
        <ClassIcon c={review!.classification} className="mc-badge" />
      )}
      {info && ["brilliant", "great"].includes(review!.classification) && (
        <div className="mc-head">
          <strong style={{ color: info.color }}>{info.label} move!</strong>
          <span className="muted small">{label}</span>
        </div>
      )}
      <div className="mc-text">
        {info && CLASS_BLURB[review!.classification] && <div className="mc-blurb">{CLASS_BLURB[review!.classification]}</div>}
        <div className="mc-title">
          <strong>{label}</strong> {info ? <span style={{ color: info.color }}>is {/^[aeiou]/i.test(info.label) ? "an" : "a"} {info.label.toLowerCase()} move</span> : mate ? "delivers checkmate" : null}
          {mate && info ? " · checkmate" : ""}
          {pending && !info && <span className="muted"> · checking your move…</span>}
        </div>
        {review && review.bestSan && review.bestUci !== move.uci && !["brilliant", "great", "best", "forced"].includes(review.classification) && (
          <div className="mc-sub">
            Best was <strong>{review.bestSan}</strong> <span className="muted">{review.bestPvSan.slice(1, 6).join(" ")}</span>
          </div>
        )}
      </div>
    </div>
  );
}
