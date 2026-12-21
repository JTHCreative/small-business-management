import { useState } from "react";
import type { Customer, ShopEvent } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { setOrderEvent } from "../data/events";
import {
  ALL_STATUSES, STATUS_LABEL, changeOrderStatus, changeOrderTag, ensureOrderTag, setOrderClient, setOrderHidden, tidyTag, type OrderStatus,
} from "../data/orders";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";
import { eventLabel } from "./EventPicker";

type Field = "status" | "client" | "event" | "addTag" | "removeTag" | "hidden";
const FIELDS: { value: Field; label: string }[] = [
  { value: "status", label: "Status" }, { value: "client", label: "Client" }, { value: "event", label: "Event" },
  { value: "addTag", label: "Add a tag" }, { value: "removeTag", label: "Remove a tag" }, { value: "hidden", label: "Hide or unhide" },
];
const NEW_TAG = "__new__";
/** Statuses that take a sale out of Money: asked about first, as in the status menu. */
const LEAVES_MONEY: OrderStatus[] = ["cancelled", "refunded"];

/** Run `work` on every id, a few at a time, and count what went through. */
async function eachOrder(ids: string[], work: (id: string) => Promise<void>): Promise<{ done: number; failed: number }> {
  let done = 0, failed = 0, next = 0;
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++];
      try { await work(id); done++; } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, ids.length) }, worker));
  return { done, failed };
}

/**
 * Appears when orders are ticked: choose a field and a value, and every ticked
 * order gets it. Each order is changed on its own, the same way as by hand, so
 * stock follows a cancelled hand-entered order and a synced order keeps a status
 * or client set here.
 */
export function BulkEditBar({ orderIds, clients, events, allTags, onDone, onClear }: {
  orderIds: string[];
  clients: WithId<Customer>[];
  events: WithId<ShopEvent>[];
  allTags: string[];
  onDone(message: string): void;
  onClear(): void;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [field, setField] = useState<Field>("status");
  const [value, setValue] = useState("");
  const [newTag, setNewTag] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = orderIds.length;
  const orders = `${n} order${n === 1 ? "" : "s"}`;

  const pickField = (f: Field) => {
    setField(f); setError(null); setNewTag("");
    setValue(f === "status" ? "" : f === "hidden" ? "hide" : f === "addTag" && allTags.length === 0 ? NEW_TAG : "");
  };

  // What to apply, and the words for it; null while nothing is chosen yet.
  const plan = ((): { run(id: string): Promise<void>; prepare?(): Promise<(id: string) => Promise<void>>; words: string } | null => {
    switch (field) {
      case "status": {
        if (!value) return null;
        const to = value as OrderStatus;
        return { run: (id) => changeOrderStatus(businessId, user.uid, id, to), words: `marked ${STATUS_LABEL[to].toLowerCase()}` };
      }
      case "client": {
        const client = clients.find((c) => c.id === value);
        return { run: (id) => setOrderClient(businessId, user.uid, id, client ? { id: client.id, name: client.name } : null), words: client ? `given to ${client.name}` : "set to walk-up sale" };
      }
      case "event": {
        const event = events.find((e) => e.id === value);
        return { run: (id) => setOrderEvent(businessId, user.uid, id, event ? event.id : null), words: event ? `linked to ${event.name}` : "set to no event" };
      }
      case "addTag": {
        const typed = value === NEW_TAG ? tidyTag(newTag) : value;
        if (!typed) return null;
        return {
          run: async () => undefined,
          // A new tag joins the shop's list first, once, spelt as the list has it.
          prepare: async () => {
            const name = value === NEW_TAG ? await ensureOrderTag(businessId, user.uid, typed) : typed;
            return (id) => changeOrderTag(businessId, user.uid, id, { add: name });
          },
          words: `tagged “${typed}”`,
        };
      }
      case "removeTag":
        if (!value) return null;
        return { run: (id) => changeOrderTag(businessId, user.uid, id, { remove: value }), words: `untagged “${value}”` };
      case "hidden":
        return { run: (id) => setOrderHidden(businessId, user.uid, id, value !== "show"), words: value === "show" ? "unhidden" : "hidden" };
    }
  })();

  async function apply() {
    if (!plan) return;
    setBusy(true); setError(null);
    try {
      const run = plan.prepare ? await plan.prepare() : plan.run;
      const { done, failed } = await eachOrder(orderIds, run);
      setAsking(false);
      if (failed === 0) onDone(`${done} order${done === 1 ? "" : "s"} ${plan.words}.`);
      else setError(`${done} of ${n} ${plan.words}; ${failed} couldn't be changed. Apply again to retry: the others are already done.`);
    } catch {
      setError("Couldn't make that change. Nothing was changed; try again.");
    } finally {
      setBusy(false);
    }
  }
  const start = () => (field === "status" && LEAVES_MONEY.includes(value as OrderStatus) ? setAsking(true) : void apply());

  return (
    <div className="notice bulk-bar" role="region" aria-label="Change the selected orders">
      <span><strong>{n}</strong> selected</span>
      <label className="bulk-target">Change
        <Select aria-label="Field to change" value={field} onChange={(e) => pickField(e.target.value as Field)} disabled={busy}>
          {FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </Select>
      </label>
      <label className="bulk-target">{field === "hidden" ? "" : field === "addTag" || field === "removeTag" ? "Tag" : "to"}
        {field === "status" && (
          <Select aria-label="New status" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">Choose a status</option>
            {ALL_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
        )}
        {field === "client" && (
          <Select aria-label="New client" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">Walk-up sale (no client)</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        )}
        {field === "event" && (
          <Select aria-label="New event" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">No event</option>
            {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
          </Select>
        )}
        {field === "addTag" && (
          <>
            <Select aria-label="Tag to add" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
              <option value="">Choose a tag</option>
              {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
              <option value={NEW_TAG}>+ New tag…</option>
            </Select>
            {value === NEW_TAG && (
              <input className="bulk-input" type="text" value={newTag} maxLength={60} placeholder="New tag" aria-label="New tag" autoFocus disabled={busy}
                onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && plan) { e.preventDefault(); start(); } }} />
            )}
          </>
        )}
        {field === "removeTag" && (
          <Select aria-label="Tag to remove" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">Choose a tag</option>
            {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        )}
        {field === "hidden" && (
          <Select aria-label="Hide or unhide" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="hide">Hide them</option>
            <option value="show">Unhide them</option>
          </Select>
        )}
      </label>
      <button type="button" className="btn btn-primary" onClick={start} disabled={busy || !plan}>{busy ? "Applying…" : `Apply to ${orders}`}</button>
      <button type="button" className="linklike" onClick={onClear} disabled={busy}>Clear</button>
      {error && <span className="form-error small" role="alert">{error}</span>}
      {asking && (
        <Dialog title={`Mark ${orders} as ${STATUS_LABEL[value as OrderStatus].toLowerCase()}?`} onClose={() => setAsking(false)}>
          <p>
            These sales will no longer count in Money. Hand-entered orders put back any stock they took; orders from Square or Etsy
            change only here, not on the platform. You can change them back at any time.
          </p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setAsking(false)} disabled={busy}>Keep as is</button>
            <button className="btn btn-primary" onClick={apply} disabled={busy}>{busy ? "Applying…" : `Mark as ${STATUS_LABEL[value as OrderStatus].toLowerCase()}`}</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
