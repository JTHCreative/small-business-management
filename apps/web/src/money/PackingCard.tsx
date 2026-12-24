import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import type { ProductGroup } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { deletePacking, savePacking, type Packing } from "../data/packing";
import { money } from "../lib/format";
import { moneyInput, parseMoney } from "../lib/money";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";

/** What packing and posting one item costs, group by group. Owners change the three starting groups and make their own. */
export function PackingCard({ groups, average, counts, tags }: {
  groups: Packing[]; average: number | undefined; /** Products in each group, by group id. */ counts: Map<string, number>; tags: WithId<ProductGroup>[];
}) {
  const { business, role } = useBusiness();
  const isOwner = hasRole(role, "owner");
  const [editing, setEditing] = useState<Packing | "new" | null>(null);
  const tagName = (id: string) => tags.find((t) => t.id === id)?.name;
  return (
    <div className="card">
      <div className="card-head">
        <h2>Packing and postage</h2>
        {isOwner && <button className="btn btn-sm" onClick={() => setEditing("new")}><Plus size={14} aria-hidden /> Add group</button>}
      </div>
      <ul className="goals">
        {groups.map((g) => {
          const n = counts.get(g.id) ?? 0;
          const names = g.tagIds.map(tagName).filter(Boolean);
          return (
            <li key={g.id}>
              <div className="goal-line">
                <strong>{g.name}</strong>
                <span className="num">{g.amount !== undefined ? money(g.amount, business.currency) : average !== undefined ? <>{money(Math.round(average), business.currency)} <span className="muted">avg</span></> : <span className="muted">No sales to average yet</span>}</span>
                {isOwner && <button className="linklike small" onClick={() => setEditing(g)} aria-label={`Change the ${g.name} packing group`}>Change</button>}
              </div>
              <small className="muted">{n} {n === 1 ? "product" : "products"}{!g.starter && ` · ${names.length ? `tagged ${names.join(", ")}` : "its tags were deleted"}`}</small>
            </li>
          );
        })}
      </ul>
      <p className="widget-foot">For each item sold. An average (avg) is worked out from your packaging, backing cards and postage expenses, after the groups with a set amount.</p>
      {editing && <PackingDialog group={editing === "new" ? undefined : editing} taken={groups.filter((g) => g !== editing).map((g) => g.name.toLowerCase())} tags={tags} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PackingDialog({ group, taken, tags, onClose }: { group?: Packing; taken: string[]; tags: WithId<ProductGroup>[]; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState(group?.name ?? "");
  const [averaged, setAveraged] = useState(group ? group.amount === undefined : false);
  const [text, setText] = useState(moneyInput(group?.amount));
  const [tagIds, setTagIds] = useState<string[]>((group?.tagIds ?? []).filter((id) => tags.some((t) => t.id === id)));
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = averaged ? undefined : parseMoney(text);
  const errors = {
    name: !name.trim() ? "Give it a name" : taken.includes(name.trim().toLowerCase()) ? "There's already a group with that name" : null,
    amount: amount === null ? "Type an amount, like 1.00, or 0 if it's in the product's price" : null,
    tags: !group?.starter && tagIds.length === 0 ? "Choose at least one tag" : null,
  };

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true); setError(null);
    try { await action(); onClose(); }
    catch (e) { setError(explain(e, fallback)); setBusy(false); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (errors.name || errors.amount || errors.tags) return;
    void run(() => savePacking(businessId, user.uid, { name, amount: amount ?? undefined, tagIds: group?.starter ? [] : tagIds }, group?.id), "Couldn't save the group. Try again.");
  }
  return (
    <Dialog title={group ? "Change packing group" : "Add a packing group"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" error={show ? errors.name : null}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="Large pins" autoFocus />
        </Field>
        <div className="field">
          <span>Cost for each item sold</span>
          <div className="segmented" role="radiogroup" aria-label="Cost for each item sold">
            <button type="button" role="radio" aria-checked={!averaged} className={averaged ? "" : "on"} onClick={() => setAveraged(false)}>Set amount</button>
            <button type="button" role="radio" aria-checked={averaged} className={averaged ? "on" : ""} onClick={() => setAveraged(true)}>Average from expenses</button>
          </div>
        </div>
        {!averaged && (
          <Field label="Amount" hint="0 if it's already in the product's price" error={show ? errors.amount : null}>
            <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="1.00" />
          </Field>
        )}
        {group?.starter ? <p className="muted small">Covers every product of this kind that isn't in one of your own groups.</p> : (
          <div className="field">
            <span>Products with any of these tags</span>
            {tags.length === 0 ? <p className="muted small">No tags yet. Make one in Inventory and put it on the products, then come back.</p> : (
              <div className="chip-row" role="group" aria-label="Tags">
                {tags.map((t) => {
                  const on = tagIds.includes(t.id);
                  return <button key={t.id} type="button" className={`chip${on ? " chip-on" : ""}`} aria-pressed={on} onClick={() => setTagIds(on ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id])}>{t.name}</button>;
                })}
              </div>
            )}
            {show && errors.tags && <small className="form-error" role="alert">{errors.tags}</small>}
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {group && !group.starter && <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(() => deletePacking(businessId, group.id), "Couldn't delete the group. Try again.")}>Delete</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
