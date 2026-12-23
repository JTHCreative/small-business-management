import { useState, type FormEvent } from "react";
import { GROUP_ICONS, type GroupIcon, type ProductGroup } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { createGroup, deleteGroup, updateGroup } from "../data/inventory";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { GROUP_ICON_INFO } from "./groupIcons";

/** Create or edit an inventory tag: a name and one of 25 icons. Editing can also delete it. */
export function GroupDialog({ group, taken, onClose, onSaved }: {
  group?: WithId<ProductGroup>; /** Names already in use, to stop duplicates. */ taken: string[]; onClose(): void; onSaved(id: string): void;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState(group?.name ?? "");
  const [icon, setIcon] = useState<GroupIcon>((group?.icon as GroupIcon | undefined) ?? "tag");
  const [confirming, setConfirming] = useState(false);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = name.trim();
  const nameError = !trimmed ? "Give the tag a name"
    : taken.some((t) => t.toLowerCase() === trimmed.toLowerCase() && t.toLowerCase() !== group?.name.toLowerCase()) ? "You already have a tag with that name" : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (nameError) return;
    setBusy(true); setError(null);
    try {
      if (group) { await updateGroup(businessId, user.uid, group.id, { name: trimmed, icon }); onSaved(group.id); }
      else onSaved(await createGroup(businessId, user.uid, { name: trimmed, icon }));
    } catch (err) {
      setError(explain(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  }

  async function remove() {
    if (!group) return;
    setBusy(true); setError(null);
    try { await deleteGroup(businessId, user.uid, group.id); onClose(); }
    catch (err) { setError(explain(err, "Couldn't delete this tag.")); setBusy(false); }
  }

  return (
    <Dialog title={group ? "Edit tag" : "New tag"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" error={show ? nameError : null}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus placeholder="e.g. Pins" />
        </Field>
        <fieldset className="icon-picker">
          <legend>Icon</legend>
          <div className="icon-grid" role="radiogroup" aria-label="Icon">
            {GROUP_ICONS.map((key) => {
              const { icon: Icon, label } = GROUP_ICON_INFO[key];
              return (
                <button key={key} type="button" role="radio" aria-checked={icon === key} aria-label={label} title={label}
                  className={`icon-choice${icon === key ? " on" : ""}`} onClick={() => setIcon(key)}>
                  <Icon size={20} aria-hidden />
                </button>
              );
            })}
          </div>
        </fieldset>
        {error && <p className="form-error" role="alert">{error}</p>}
        {confirming ? (
          <div className="dialog-actions">
            <span className="muted">Delete “{group?.name}”? Its products stay; they just stop wearing it.</span>
            <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
            <button type="button" className="btn btn-primary" onClick={remove} disabled={busy}>{busy ? "Deleting…" : "Delete tag"}</button>
          </div>
        ) : (
          <div className="dialog-actions">
            {group && <button type="button" className="btn" onClick={() => setConfirming(true)} disabled={busy}>Delete</button>}
            <div className="spacer" />
            <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
          </div>
        )}
      </form>
    </Dialog>
  );
}
