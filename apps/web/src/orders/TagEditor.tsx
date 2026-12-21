import { useMemo, useRef, useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { MAX_ORDER_TAGS } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { changeOrderTag, ensureOrderTag, tidyTag } from "../data/orders";
import { explain } from "../ui/bits";
import { Popover } from "../ui/Popover";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/**
 * An order's tags as small labels. People who may edit see a "+" that opens a
 * list of the shop's tags to tick, and a box to find one or make a new one.
 */
export function TagEditor({ order, allTags, canEdit, compact = false }: {
  order: { id: string; tags?: string[] };
  /** Every tag the shop has, to choose from. */
  allTags: string[];
  canEdit: boolean;
  /** In a table cell: smaller, and the button is just "+". */
  compact?: boolean;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const tags = order.tags ?? [];
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);

  const choices = useMemo(() => [...new Set([...allTags, ...tags])].sort(byName), [allTags, tags]);
  const typed = tidyTag(text);
  const shown = typed ? choices.filter((t) => t.toLowerCase().includes(typed.toLowerCase())) : choices;
  const exact = choices.find((t) => t.toLowerCase() === typed.toLowerCase());
  const full = tags.length >= MAX_ORDER_TAGS;

  async function run(work: () => Promise<void>) {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(explain(e, "Couldn't change the tags. Try again.")); } finally { setBusy(false); }
  }
  const toggle = (t: string) => run(() => changeOrderTag(businessId, user.uid, order.id, tags.includes(t) ? { remove: t } : { add: t }));
  const create = () => run(async () => {
    const name = await ensureOrderTag(businessId, user.uid, typed);
    await changeOrderTag(businessId, user.uid, order.id, { add: name });
    setText("");
  });
  function submit() {
    if (!typed || busy) return;
    if (exact) { if (!tags.includes(exact)) void toggle(exact); setText(""); }
    else if (!full) void create();
  }

  return (
    <span className={`tag-editor${compact ? " compact" : ""}`} onClick={(e) => e.stopPropagation()}>
      {tags.map((t) => (
        <span key={t} className="tag order-tag">
          {t}
          {canEdit && !compact && (
            <button type="button" className="tag-remove" aria-label={`Remove tag ${t}`} disabled={busy} onClick={() => void toggle(t)}><X size={12} aria-hidden /></button>
          )}
        </span>
      ))}
      {!canEdit && tags.length === 0 && <span className="muted">–</span>}
      {canEdit && (
        <button
          ref={button} type="button" className={`tag-add${tags.length === 0 && !compact ? " labelled" : ""}`} aria-haspopup="dialog" aria-expanded={open}
          aria-label={tags.length ? "Change tags" : "Add a tag"} title={tags.length ? "Change tags" : "Add a tag"} onClick={() => setOpen((v) => !v)}
        >
          <Plus size={14} aria-hidden />{tags.length === 0 && !compact && <span>Add tag</span>}
        </button>
      )}
      {open && (
        <Popover anchor={button} label="Tags" onClose={() => { setOpen(false); setText(""); }} width={260}>
          <div className="tag-pop">
            <input
              type="text" value={text} placeholder="Find or create a tag" aria-label="Find or create a tag" maxLength={60}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }}
            />
            <ul className="tag-options" role="group" aria-label="Tags">
              {shown.map((t) => {
                const on = tags.includes(t);
                return (
                  <li key={t}>
                    <button type="button" role="menuitemcheckbox" aria-checked={on} disabled={busy || (!on && full)} onClick={() => void toggle(t)}>
                      <span className={`check-box${on ? " on" : ""}`} aria-hidden>{on && <Check size={12} />}</span>
                      <span className="tag-option-name">{t}</span>
                    </button>
                  </li>
                );
              })}
              {typed && !exact && (
                <li>
                  <button type="button" className="tag-create" disabled={busy || full} onClick={() => void create()}>
                    <Plus size={14} aria-hidden /> Create “{typed}”
                  </button>
                </li>
              )}
              {!typed && choices.length === 0 && <li className="muted small tag-empty">No tags yet. Type one above to make your first.</li>}
            </ul>
            {full && <p className="muted small">An order can have up to {MAX_ORDER_TAGS} tags.</p>}
            {error && <p className="form-error small" role="alert">{error}</p>}
          </div>
        </Popover>
      )}
      {error && !open && <span className="form-error small" role="alert">{error}</span>}
    </span>
  );
}
