import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

export interface ChatMsg {
  role: "user" | "assistant";
  content: string;
  /** Short text shown in the chat instead of the full context-laden prompt. */
  display?: string;
}

export function renderRich(text: string): ReactNode[] {
  // Tiny, safe markdown: ## headings, **bold**, bullet lines, paragraphs.
  return text.split(/\n{2,}/).flatMap((para, i): ReactNode[] => {
    const h = para.match(/^#{1,4}\s+(.+?)(?:\n([\s\S]*))?$/);
    if (h) return [<h4 key={`h${i}`}>{h[1].replace(/\*\*/g, "")}</h4>, ...(h[2]?.trim() ? [<Fragment key={`r${i}`}>{renderRich(h[2])}</Fragment>] : [])];
    const lines = para.split("\n");
    const isList = lines.every((l) => /^\s*([-*•]|\d+\.)\s/.test(l));
    const inline = (s: string) =>
      s.split(/(\*\*[^*]+\*\*)/g).map((part, j) => (part.startsWith("**") && part.endsWith("**") ? <strong key={j}>{part.slice(2, -2)}</strong> : <span key={j}>{part}</span>));
    if (isList)
      return [
        <ul key={i}>
          {lines.map((l, j) => (
            <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s/, ""))}</li>
          ))}
        </ul>,
      ];
    return [<p key={i}>{lines.map((l, j) => [j ? <br key={`b${j}`} /> : null, ...inline(l)])}</p>];
  });
}

export default function Teacher({
  gameKey,
  canExplain,
  moveLabel,
  buildMovePrompt,
  buildGamePrompt,
  buildPositionContext,
  explainRequest = 0,
}: {
  explainRequest?: number;
  gameKey: string;
  canExplain: boolean;
  moveLabel: string | null;
  buildMovePrompt: () => string | null;
  buildGamePrompt: () => string | null;
  buildPositionContext: () => string;
}) {
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [available, setAvailable] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((d) => setAvailable(Boolean(d.teacher)))
      .catch(() => setAvailable(false));
  }, []);

  useEffect(() => {
    abortRef.current?.abort();
    setMsgs([]);
  }, [gameKey]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [msgs]);

  // "Explain" pressed in the review panel.
  useEffect(() => {
    if (!explainRequest) return;
    const p = buildMovePrompt();
    if (p) void send(p, `Explain ${moveLabel}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explainRequest]);

  async function send(content: string, display: string) {
    if (busy) return;
    const history: ChatMsg[] = [...msgs, { role: "user", content, display }];
    setMsgs([...history, { role: "assistant", content: "" }]);
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch("/api/teacher", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })) }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const t = await res.text().catch(() => "");
        throw new Error(t || `Teacher unavailable (${res.status}).`);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let acc = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        setMsgs([...history, { role: "assistant", content: acc }]);
      }
      if (!acc.trim()) setMsgs([...history, { role: "assistant", content: "(No answer came back. Try again.)" }]);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setMsgs([...history, { role: "assistant", content: `⚠️ ${(e as Error).message}` }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="teacher">
      <div className="teacher-head">
        <div className="coach-avatar">♜</div>
        <div>
          <div className="coach-name">Coach Rook</div>
          <div className="coach-sub">AI teacher · explains moves in plain language</div>
        </div>
      </div>
      {available === false && (
        <p className="notice">
          The AI teacher is offline. Set <code>GEMINI_API_KEY</code> (or <code>ANTHROPIC_API_KEY</code>) on the server and restart it.
        </p>
      )}
      <div className="teacher-actions">
        <button
          className="primary"
          disabled={busy || !canExplain}
          onClick={() => {
            const p = buildMovePrompt();
            if (p) void send(p, `Explain ${moveLabel}`);
          }}
        >
          {moveLabel ? `Explain ${moveLabel}` : "Explain this move"}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            const p = buildGamePrompt();
            if (p) void send(p, "Summarize my game and key lessons");
          }}
        >
          Game lessons
        </button>
      </div>
      <div className="chat">
        {msgs.length === 0 && <p className="muted">Pick a move and press “Explain”, or ask anything about the position below.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>
            {m.role === "assistant" ? (m.content ? renderRich(m.content) : <span className="typing"><i /><i /><i /></span>) : (m.display ?? m.content)}
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          const q = input.trim();
          if (!q) return;
          setInput("");
          void send(`${buildPositionContext()}\n\nStudent's question: ${q}`, q);
        }}
      >
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask the coach… e.g. “What's the plan here?”" />
        <button disabled={busy || !input.trim()}>Ask</button>
      </form>
    </div>
  );
}
