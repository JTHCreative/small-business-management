import { useRef, useState } from "react";
import { Check, Pencil, Plus } from "lucide-react";
import type { ProductGroup } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { createGroup, setProductTags } from "../data/inventory";
import { explain } from "../ui/bits";
import { Popover } from "../ui/Popover";
import { GroupDialog } from "./GroupDialog";
import { GroupGlyph } from "./groupIcons";

/**
 * A product's inventory tags as small labels with their icons. While editing,
 * a "+" opens every tag to tick on or off, a pencil on each to rename or delete
 * it, and a box to make a new one. A product can wear any number of them.
 */
export function TagPicker({ productId, tagIds, tags, editing }: {
  productId: string; tagIds: string[]; tags: WithId<ProductGroup>[]; editing: boolean;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<WithId<ProductGroup> | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const known = tags.filter((t) => tagIds.includes(t.id));
  const typed = text.trim();
  const exact = tags.find((t) => t.name.toLowerCase() === typed.toLowerCase());
  const shown = typed ? tags.filter((t) => t.name.toLowerCase().includes(typed.toLowerCase())) : tags;

  async function save(next: string[]) {
    setBusy(true); setError(null);
    try { await setProductTags(businessId, user.uid, productId, next); }
    catch (e) { setError(explain(e, "Couldn't change the tags. Try again.")); }
    finally { setBusy(false); }
  }
  const toggle = (id: string) => void save(tagIds.includes(id) ? tagIds.filter((t) => t !== id) : [...tagIds, id]);
  async function create() {
    if (!typed || busy) return;
    if (exact) { if (!tagIds.includes(exact.id)) await save([...tagIds, exact.id]); setText(""); return; }
    setBusy(true); setError(null);
    try {
      const id = await createGroup(businessId, user.uid, { name: typed.slice(0, 100), icon: "tag" });
      await setProductTags(businessId, user.uid, productId, [...tagIds, id]);
      setText("");
    } catch (e) { setError(explain(e, "Couldn't make that tag. Try again.")); }
    finally { setBusy(false); }
  }

  return (
    <span className="tag-editor inv-tags" onClick={(e) => e.stopPropagation()}>
      {known.map((t) => <span key={t.id} className="tag order-tag inv-tag"><GroupGlyph icon={t.icon} />{t.name}</span>)}
      {!editing && known.length === 0 && <span className="muted">–</span>}
      {editing && (
        <button ref={button} type="button" className="tag-add" aria-haspopup="dialog" aria-expanded={open}
          aria-label={known.length ? "Change tags" : "Add a tag"} title={known.length ? "Change tags" : "Add a tag"} onClick={() => setOpen((v) => !v)}>
          <Plus size={14} aria-hidden />
        </button>
      )}
      {editing && open && (
        <Popover anchor={button} label="Tags" onClose={() => { setOpen(false); setText(""); }} width={260}>
          <div className="tag-pop">
            <input type="text" value={text} placeholder="Find or make a tag" aria-label="Find or make a tag" maxLength={100}
              onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void create(); } }} />
            <ul className="tag-options" role="group" aria-label="Tags">
              {shown.map((t) => {
                const on = tagIds.includes(t.id);
                return (
                  <li key={t.id} className="tag-option-row">
                    <button type="button" role="menuitemcheckbox" aria-checked={on} disabled={busy} onClick={() => toggle(t.id)}>
                      <span className={`check-box${on ? " on" : ""}`} aria-hidden>{on && <Check size={12} />}</span>
                      <GroupGlyph icon={t.icon} />
                      <span className="tag-option-name">{t.name}</span>
                    </button>
                    <button type="button" className="tag-option-edit" aria-label={`Edit the tag ${t.name}`} title="Rename, change icon or delete" onClick={() => { setOpen(false); setText(""); setDialog(t); }}><Pencil size={13} aria-hidden /></button>
                  </li>
                );
              })}
              {typed && !exact && (
                <li><button type="button" className="tag-create" disabled={busy} onClick={() => void create()}><Plus size={14} aria-hidden /> Make “{typed}”</button></li>
              )}
              {!typed && tags.length === 0 && <li className="muted small tag-empty">No tags yet. Type one above to make your first.</li>}
            </ul>
            {error && <p className="form-error small" role="alert">{error}</p>}
          </div>
        </Popover>
      )}
      {dialog && <GroupDialog group={dialog} taken={tags.map((t) => t.name)} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
      {error && !open && <span className="form-error small" role="alert">{error}</span>}
    </span>
  );
}
