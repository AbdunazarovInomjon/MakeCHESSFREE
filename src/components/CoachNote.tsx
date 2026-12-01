import { useEffect, useRef, useState } from "react";
import { renderRich } from "./Teacher";

/** What the server needs to write a short note about one move. */
export interface CoachNoteRequest {
  fen: string;
  uci: string;
  moveLabel: string;
  student: "w" | "b" | null;
  classification?: string;
  loss?: number;
  sacrifice?: boolean;
  evalBefore?: string;
  evalAfter?: string;
  bestSan?: string;
  bestLine?: string[];
  pvAfterUci?: string[];
  pvAfterSan?: string[];
  recent?: string;
  mate?: boolean;
}

const CACHE_KEY = "rookwise.coachNotes";
const AUTO_KEY = "rookwise.coachAuto";
const MAX_CACHED = 400;

// Notes survive reloads so stepping through an old game again costs no API calls.
const cache: Map<string, string> = (() => {
  try {
    return new Map(JSON.parse(localStorage.getItem(CACHE_KEY) || "[]") as [string, string][]);
  } catch {
    return new Map();
  }
})();
function remember(key: string, text: string) {
  cache.set(key, text);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify([...cache]));
  } catch {
    /* storage full or blocked */
  }
}

let teacherOnline: Promise<boolean> | null = null;
function checkOnline() {
  teacherOnline ??= fetch("/api/health")
    .then((r) => r.json())
    .then((d) => Boolean(d.teacher))
    .catch(() => false);
  return teacherOnline;
}

/**
 * Coach Rook's short note on the current move, shown at the top of the analysis.
 * `request` is null while the engine data for the move isn't ready yet.
 */
export default function CoachNote({ moveKey, request, onMore }: { moveKey: string | null; request: CoachNoteRequest | null; onMore: () => void }) {
  const [auto, setAuto] = useState(() => {
    try {
      return localStorage.getItem(AUTO_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [online, setOnline] = useState<boolean | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const reqRef = useRef(request);
  reqRef.current = request;

  useEffect(() => {
    void checkOnline().then(setOnline);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(AUTO_KEY, auto ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [auto]);

  const key = moveKey && request ? `${moveKey}|${request.classification ?? ""}|${request.student ?? ""}` : null;
  const want = !!key && online === true && (auto || asked === moveKey);

  useEffect(() => {
    setError("");
    if (!key) return setText("");
    const hit = cache.get(key);
    setText(hit ?? "");
    if (hit || !want) return;
    const ctrl = new AbortController();
    // Wait a moment so flicking through moves with the arrow keys doesn't fire a request per move.
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch("/api/coach-note", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reqRef.current),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) throw new Error((await res.text().catch(() => "")) || `The coach is unavailable (${res.status}).`);
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let acc = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          acc += dec.decode(value, { stream: true });
          setText(acc);
        }
        if (acc.trim()) remember(key, acc.trim());
      } catch (e) {
        if ((e as Error).name !== "AbortError") setError((e as Error).message);
      } finally {
        if (!ctrl.signal.aborted) setBusy(false);
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
      setBusy(false);
    };
  }, [key, want]);

  if (online === false) return null;

  let body;
  if (!moveKey) body = <p className="cn-muted">Step to a move or play one on the board and I'll explain it here.</p>;
  else if (text) body = <div className="cn-text">{renderRich(text)}</div>;
  else if (error) body = <p className="cn-muted">{error}</p>;
  else if (!request || busy || want) body = <div className="cn-skeleton" aria-label="Coach is thinking"><i /><i /><i /><i /></div>;
  else
    body = (
      <button className="cn-ask" onClick={() => setAsked(moveKey)}>
        Explain {request.moveLabel}
      </button>
    );

  return (
    <section className="coach-note" aria-live="polite" aria-busy={busy}>
      <div className="cn-head">
        <div className="coach-avatar cn-avatar" aria-hidden="true">♜</div>
        <div className="cn-title">
          <strong>Coach Rook</strong>
          {request && <span className="cn-move">{request.moveLabel}</span>}
        </div>
        <label className="cn-auto" title="Explain every move automatically">
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto
        </label>
        <button className="link-btn cn-more" onClick={onMore} title="Ask Coach Rook a follow-up question">
          Ask more
        </button>
      </div>
      {body}
    </section>
  );
}
