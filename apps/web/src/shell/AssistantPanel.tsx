import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ArrowUp, History, Plus, X } from "lucide-react";
import { ASSISTANT_MAX_QUESTION, type AssistantMessage, type Role } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { ask, askFailure, newThreadId, useMessages, useThreads } from "../data/assistant";
import type { WithId } from "../data/common";

const SUGGESTIONS: { text: string; minRole?: Role }[] = [
  { text: "How is this month going?", minRole: "staff" },
  { text: "What needs shipping?" },
  { text: "What's running low?" },
  { text: "What sold best this month?" },
  { text: "What's coming up in the next two weeks?" },
];

export function AssistantPanel({ name, initialQuestion, onClose }: { name: string; initialQuestion?: string; onClose(): void }) {
  const user = useUser();
  const { businessId, role } = useBusiness();
  const threads = useThreads(businessId, user.uid);
  // null until we know whether there is a recent conversation to resume.
  const [threadId, setThreadId] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [draft, setDraft] = useState(initialQuestion ?? "");
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Resume the latest conversation if it was active in the last hour; otherwise start fresh.
  useEffect(() => {
    if (threadId !== null || threads.status === "loading") return;
    const latest = threads.status === "ready" ? threads.data[0] : undefined;
    const last = latest?.lastActivityAt as { toMillis?(): number } | undefined;
    const recent = last?.toMillis ? Date.now() - last.toMillis() < 60 * 60_000 : false;
    setThreadId(latest && recent && !initialQuestion ? latest.id : newThreadId(businessId));
  }, [threads, threadId, businessId, initialQuestion]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || sending || !threadId) return;
    setSending(question);
    setError(null);
    setDraft("");
    try {
      await ask(businessId, threadId, question);
    } catch (e) {
      setError(askFailure(e));
      setDraft((d) => d || question); // give the question back so it isn't lost
    } finally {
      setSending(null);
    }
  }

  const submit = (e: FormEvent) => { e.preventDefault(); void send(draft); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(draft); }
  };
  const startNew = () => { setThreadId(newThreadId(businessId)); setShowHistory(false); setError(null); inputRef.current?.focus(); };
  const past = threads.status === "ready" ? threads.data : [];
  const tooLong = draft.length > ASSISTANT_MAX_QUESTION;

  return (
    <aside className="assistant-panel" role="dialog" aria-label={`Chat with ${name}`}>
      <div className="assistant-head">
        <span className="luna-chip"><img src="/luna.svg" alt="" /></span>
        <h2>{name}</h2>
        <div className="spacer" />
        {past.length > 0 && (
          <button className="icon-btn" onClick={() => setShowHistory((s) => !s)} aria-expanded={showHistory} aria-label="Earlier conversations" title="Earlier conversations"><History size={18} aria-hidden /></button>
        )}
        <button className="icon-btn" onClick={startNew} aria-label="New conversation" title="New conversation"><Plus size={18} aria-hidden /></button>
        <button className="icon-btn" onClick={onClose} aria-label="Close chat"><X size={18} aria-hidden /></button>
      </div>

      {showHistory ? (
        <div className="assistant-body">
          <p className="eyebrow">Earlier conversations</p>
          <ul className="rows">
            {past.map((t) => (
              <li key={t.id}>
                <button className={`thread${t.id === threadId ? " on" : ""}`} onClick={() => { setThreadId(t.id); setShowHistory(false); setError(null); }}>{t.title || "Conversation"}</button>
              </li>
            ))}
          </ul>
        </div>
      ) : threadId === null ? (
        <div className="assistant-body"><p className="muted">Loading…</p></div>
      ) : (
        <Conversation key={threadId} threadId={threadId} name={name} sending={sending} role={role} onPick={(q) => void send(q)} />
      )}

      {error && <p className="assistant-error" role="alert">{error}</p>}
      <form className="assistant-input" onSubmit={submit}>
        <textarea ref={inputRef} rows={1} value={draft} placeholder={`Ask ${name}…`} aria-label={`Message ${name}`}
          onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} disabled={showHistory} />
        <button className="btn btn-primary send" disabled={!draft.trim() || Boolean(sending) || tooLong || threadId === null} aria-label="Send"><ArrowUp size={18} aria-hidden /></button>
      </form>
      {tooLong && <p className="assistant-error" role="alert">That's too long. Keep it under {ASSISTANT_MAX_QUESTION} characters.</p>}
    </aside>
  );
}

function Conversation({ threadId, name, sending, role, onPick }: { threadId: string; name: string; sending: string | null; role: Role; onPick(q: string): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const state = useMessages(businessId, user.uid, threadId);
  const bodyRef = useRef<HTMLDivElement>(null);
  const messages = state.status === "ready" ? state.data : [];
  // Show the question straight away, before the server has stored it.
  const echoed = sending && !messages.some((m) => m.role === "user" && m.text === sending && isRecent(m)) ? sending : null;
  const last = messages[messages.length - 1];
  const tail = `${messages.length}:${last?.text.length ?? 0}:${last?.status ?? ""}:${echoed ?? ""}`;

  // Keep the newest words in view as the reply grows.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [tail]);

  if (state.status === "error") return <div className="assistant-body"><p role="alert">Couldn't load this conversation.</p></div>;

  return (
    <div className="assistant-body" ref={bodyRef} aria-live="polite">
      {state.status === "ready" && messages.length === 0 && !echoed && (
        <>
          <p className="bubble">Hi, I'm {name}. Ask me about your orders, stock{role === "viewer" ? "" : ", money"} or what's coming up. I can look things up, but I can't change anything.</p>
          <div className="suggestions">
            {SUGGESTIONS.filter((s) => !s.minRole || role !== "viewer").map((s) => (
              <button key={s.text} type="button" className="chip" onClick={() => onPick(s.text)}>{s.text}</button>
            ))}
          </div>
        </>
      )}
      {messages.map((m) => <Bubble key={m.id} message={m} />)}
      {echoed && <p className="bubble mine">{echoed}</p>}
      {echoed && <p className="bubble thinking" aria-label="Thinking"><span /><span /><span /></p>}
    </div>
  );
}

function isRecent(m: WithId<AssistantMessage>): boolean {
  const t = (m.createdAt as { toMillis?(): number })?.toMillis?.();
  return t === undefined || Date.now() - t < 5 * 60_000;
}

function Bubble({ message: m }: { message: WithId<AssistantMessage> }) {
  if (m.role === "user") return <p className="bubble mine">{m.text}</p>;
  const lookups = m.toolSummaries ?? [];
  return (
    <div className="reply" data-status={m.status}>
      {lookups.length > 0 && <p className="lookups">{lookups.join(" · ")}</p>}
      {m.text && <p className="bubble">{m.text}</p>}
      {(m.status === "thinking" || (m.status === "writing" && !m.text)) && <p className="bubble thinking" aria-label="Thinking"><span /><span /><span /></p>}
      {m.status === "error" && <p className="bubble bubble-error" role="alert">{m.error || "Something went wrong. Try asking again."}</p>}
    </div>
  );
}
