import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import type { Async } from "../lib/useAsync";

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="backlink"><ArrowLeft size={16} aria-hidden /> {children}</Link>;
}

/**
 * A page's opening: a small eyebrow, the display title and an optional line
 * under it. The title is the page's only h1.
 */
export function PageTitle({ eyebrow, lede, children }: { eyebrow?: ReactNode; lede?: ReactNode; children: ReactNode }) {
  return (
    <div className="page-title">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1>{children}</h1>
      {lede && <p className="lede">{lede}</p>}
    </div>
  );
}

/** Shared loading / error / missing handling for whole pages. */
export function PageData<T>({ state, missing, children }: { state: Async<T>; missing?: string; children: (data: NonNullable<T>) => ReactNode }) {
  if (state.status === "loading") return <p className="muted" aria-busy="true">Loading…</p>;
  if (state.status === "error") return <p role="alert">Couldn't load this. Check your connection and reload the page.</p>;
  if (state.data === null || state.data === undefined) return <p className="muted">{missing ?? "Not found."}</p>;
  return <>{children(state.data as NonNullable<T>)}</>;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && !error && <small className="muted">{hint}</small>}
      {error && <small className="form-error" role="alert">{error}</small>}
    </label>
  );
}

export function Filters<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void;
}) {
  return (
    <div className="chip-row" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className={`chip${o.value === value ? " chip-on" : ""}`} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Turn a thrown error into something worth showing a person. */
export function explain(error: unknown, fallback: string): string {
  const code = (error as { code?: string }).code ?? "";
  if (code === "permission-denied") return "You don't have permission to do that.";
  if (code === "unavailable") return "Can't reach the server. Check your connection and try again.";
  const message = error instanceof Error ? error.message : "";
  // Messages we wrote ourselves are safe to show; SDK messages are not helpful.
  return message && !code && !/firebase|firestore/i.test(message) ? message : fallback;
}

/** Plain text with any web addresses in it made into links. */
export function Linked({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((part, i) => (i % 2 ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part))}</>;
}
