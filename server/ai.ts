// One streaming text call for the coach, backed by Gemini (GEMINI_API_KEY) or Claude (ANTHROPIC_API_KEY).
// Gemini wins when both are set. Keys live only on the server.
import Anthropic from "@anthropic-ai/sdk";

export type Msg = { role: "user" | "assistant"; content: string };

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: "auth" | "rate" | "api" | "refusal",
  ) {
    super(message);
  }
}

const GEMINI_MODEL = () => process.env.GEMINI_MODEL || "gemini-2.5-flash";
const CLAUDE_MODEL = () => process.env.TEACHER_MODEL || "claude-opus-5-5";
const EFFORT = () => (process.env.TEACHER_EFFORT || "medium") as "low" | "medium" | "high";

export function aiProvider(): "gemini" | "anthropic" | null {
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return null;
}

export function aiModel(): string | null {
  const p = aiProvider();
  return p === "gemini" ? GEMINI_MODEL() : p === "anthropic" ? CLAUDE_MODEL() : null;
}

/** Streams the answer through onText and resolves with the full text. */
export async function streamText(
  opts: { system: string; messages: Msg[]; maxTokens: number; signal?: AbortSignal; fast?: boolean },
  onText: (t: string) => void,
): Promise<string> {
  const p = aiProvider();
  if (p === "gemini") return streamGemini(opts, onText);
  if (p === "anthropic") return streamClaude(opts, onText);
  throw new AiError("No AI key is set on the server.", "auth");
}

async function streamGemini(
  { system, messages, maxTokens, signal, fast }: { system: string; messages: Msg[]; maxTokens: number; signal?: AbortSignal; fast?: boolean },
  onText: (t: string) => void,
): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL())}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY! },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      // Thinking tokens count against maxOutputTokens, so leave room for both.
      // "fast" (short per-move notes) skips thinking so the note appears quickly.
      generationConfig: fast
        ? { maxOutputTokens: maxTokens, thinkingConfig: { thinkingBudget: 0 } }
        : { maxOutputTokens: maxTokens + 2048, thinkingConfig: { thinkingBudget: 1024 } },
    }),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    console.error("gemini error:", res.status, detail.slice(0, 500));
    if (res.status === 400 && /API key/i.test(detail)) throw new AiError("The Gemini API key was rejected.", "auth");
    if (res.status === 401 || res.status === 403) throw new AiError("The Gemini API key was rejected.", "auth");
    if (res.status === 429) throw new AiError("The coach is rate-limited right now. Try again in a minute.", "rate");
    throw new AiError(`The coach hit an API error (${res.status}).`, "api");
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  let blocked = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith("data:")) continue;
      try {
        const chunk = JSON.parse(line.slice(5));
        if (chunk.promptFeedback?.blockReason) blocked = true;
        const cand = chunk.candidates?.[0];
        if (cand?.finishReason === "SAFETY" || cand?.finishReason === "PROHIBITED_CONTENT") blocked = true;
        for (const part of cand?.content?.parts ?? []) {
          if (typeof part.text === "string" && !part.thought) {
            text += part.text;
            onText(part.text);
          }
        }
      } catch {
        /* partial or keep-alive line */
      }
    }
  }
  if (!text && blocked) throw new AiError("The coach couldn't answer that one. Try rephrasing your question.", "refusal");
  return text;
}

async function streamClaude(
  { system, messages, maxTokens, fast }: { system: string; messages: Msg[]; maxTokens: number; fast?: boolean },
  onText: (t: string) => void,
): Promise<string> {
  try {
    const stream = new Anthropic().beta.messages.stream({
      model: CLAUDE_MODEL(),
      max_tokens: maxTokens,
      system,
      messages,
      output_config: { effort: fast ? "low" : EFFORT() },
      // If a safety classifier declines, let the API retry on a suitable fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    let text = "";
    stream.on("text", (t) => {
      text += t;
      onText(t);
    });
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal" && !text) throw new AiError("The coach couldn't answer that one. Try rephrasing your question.", "refusal");
    return text;
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err instanceof Anthropic.AuthenticationError) throw new AiError("The Anthropic API key was rejected.", "auth");
    if (err instanceof Anthropic.RateLimitError) throw new AiError("The coach is rate-limited right now. Try again in a minute.", "rate");
    if (err instanceof Anthropic.APIError) throw new AiError(`The coach hit an API error (${err.status ?? "network"}).`, "api");
    throw err;
  }
}
