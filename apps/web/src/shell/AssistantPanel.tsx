import { useEffect, useRef } from "react";
import { X } from "lucide-react";

/** Placeholder chat panel. The assistant itself arrives in build step 6. */
export function AssistantPanel({ name, onClose }: { name: string; onClose(): void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="assistant-panel" role="dialog" aria-label={`Chat with ${name}`}>
      <div className="assistant-head">
        <span className="luna-chip"><img src="/luna.svg" alt="" /></span>
        <h2>{name}</h2>
        <div className="spacer" />
        <button ref={closeRef} className="icon-btn" onClick={onClose} aria-label="Close chat"><X size={18} aria-hidden /></button>
      </div>
      <div className="assistant-body">
        <p className="bubble">
          Hi, I'm {name}. Soon you'll be able to ask me things like “how did last week go?” or “what's running low?”
        </p>
        <p className="muted small">Chat isn't connected yet.</p>
      </div>
      <form className="assistant-input" onSubmit={(e) => e.preventDefault()}>
        <input disabled placeholder={`Ask ${name}…`} aria-label={`Message ${name}`} />
        <button className="btn btn-primary" disabled>Send</button>
      </form>
    </aside>
  );
}
