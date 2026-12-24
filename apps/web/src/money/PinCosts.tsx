import { useMemo, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { pinCostRows, savePinCosts, setPackingPerPin, usePinOrders, type PinCostEdit } from "../data/expenses";
import { selectionState, useCatalog } from "../data/inventory";
import { money } from "../lib/format";
import { moneyInput, parseMoney } from "../lib/money";
import { tickWithRange, useTickRange } from "../lib/tickRange";
import { useMarquee } from "../lib/useMarquee";
import { explain } from "../ui/bits";
import { Select } from "../ui/Select";

type Draft = { made: string; packing: string };

/**
 * What each pin costs, from its pin orders (all time, not just this period):
 * its one manufacturer, what it costs to make (with its share of the shipping
 * from the manufacturer), what packing and posting it to a customer costs, and
 * what it earns at its price. The planner's "What each design earns". Edit
 * types over what a pin costs to make or send; rows tick for one change to many.
 */
export function PinCosts() {
  const user = useUser();
  const { businessId, business, role } = useBusiness();
  const orders = usePinOrders(businessId);
  const catalog = useCatalog(businessId);
  const canEdit = hasRole(role, "staff");
  const fmt = (n: number) => money(Math.round(n), business.currency);
  const usualPacking = business.costs?.packingPerPin;

  const rows = useMemo(() => {
    if (orders.status !== "ready") return [];
    const byProduct = new Map(catalog.status === "ready" ? [...catalog.data.rows].reverse().map((r) => [r.product.id, r]) : []);
    return pinCostRows(orders.data).map((r) => {
      const item = r.productId ? byProduct.get(r.productId) : undefined;
      const made = item?.product.madeCost ?? r.perPin;
      const packing = item?.product.packingCost ?? usualPacking;
      const price = item?.variant.price;
      const profit = price !== undefined ? price - made - (packing ?? 0) : undefined;
      return { ...r, item, made, packing, price, profit, margin: price ? profit! / price : undefined };
    });
  }, [orders, catalog, usualPacking]);

  // Costs are kept on the product, so only pins linked to Inventory can be ticked or edited.
  const shown = useMemo(() => rows.flatMap((r) => (r.item ? [r.item.product.id] : [])), [rows]);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const chosen = shown.filter((id) => ticked.has(id));
  const tickState = selectionState(shown, ticked);
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const tickProps = useTickRange(shown, setTicked, () => setMessage(null), anchor);
  const [drafts, setDrafts] = useState<Map<string, Draft> | null>(null);
  useMarquee(canEdit && !drafts, box, ticked, setTicked, () => setMessage(null), box);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (orders.status !== "ready" || orders.data.length === 0) {
    return (
      <div className="card">
        <h2>What each pin costs</h2>
        <p className="muted">{orders.status === "loading" ? "Loading…" : "Add a pin order to see each pin's manufacturer, cost per pin and margin here."}</p>
      </div>
    );
  }

  /** Ctrl- or Cmd-click ticks one more row; shift-click ticks every row since the last. */
  function rowClick(e: React.MouseEvent, id: string) {
    if (drafts || !(e.shiftKey || e.ctrlKey || e.metaKey) || (e.target as Element).closest("a, button, input, label")) return;
    const from = anchor.current;
    setTicked((cur) => tickWithRange(cur, shown, id, from, e.shiftKey));
    anchor.current = id;
    setMessage(null);
  }

  function startEditing() {
    setTicked(new Set()); setMessage(null); setError(null);
    setDrafts(new Map(rows.flatMap((r) => (r.item ? [[r.item.product.id, { made: moneyInput(r.item.product.madeCost), packing: moneyInput(r.item.product.packingCost) }]] : []))));
  }
  const type = (id: string, change: Partial<Draft>) => setDrafts((d) => new Map(d).set(id, { ...d!.get(id)!, ...change }));
  const bad = (text: string) => text.trim() !== "" && parseMoney(text) === null;

  async function saveDrafts() {
    if (!drafts) return;
    if ([...drafts.values()].some((d) => bad(d.made) || bad(d.packing))) { setError("Fix the marked amounts first. Type them like 1.13."); return; }
    const edits = new Map<string, PinCostEdit>();
    for (const r of rows) {
      const d = r.item && drafts.get(r.item.product.id);
      if (!d) continue;
      const { id, madeCost, packingCost } = r.item!.product;
      const next = { made: parseMoney(d.made), packing: parseMoney(d.packing) };
      const edit: PinCostEdit = { ...(next.made !== (madeCost ?? null) ? { madeCost: next.made } : {}), ...(next.packing !== (packingCost ?? null) ? { packingCost: next.packing } : {}) };
      if (Object.keys(edit).length) edits.set(id, edit);
    }
    setBusy(true); setError(null);
    try {
      if (edits.size) await savePinCosts(businessId, user.uid, edits);
      setDrafts(null);
      setMessage(edits.size ? `${edits.size} ${edits.size === 1 ? "pin" : "pins"} changed.` : null);
    } catch (e) { setError(explain(e, "Couldn't save those. Nothing was changed; try again.")); }
    finally { setBusy(false); }
  }

  const toggleAll = () => setTicked(tickState === "all" ? new Set() : new Set(shown));
  const dash = <span className="muted">–</span>;
  const typedMark = (was: string) => <span className="muted small" title={was}> set</span>;

  return (
    <>
      <div className="card table-card pin-costs" ref={box}>
        <div className="card-head">
          <h2>What each pin costs</h2>
          {canEdit && shown.length > 0 && (drafts ? (
            <span className="head-actions">
              <button type="button" className="btn btn-sm" onClick={() => { setDrafts(null); setError(null); }} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-sm btn-primary" onClick={saveDrafts} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
            </span>
          ) : <button type="button" className="btn btn-sm" onClick={startEditing}><Pencil size={14} aria-hidden /> Edit</button>)}
        </div>
        <p className="muted small">
          {drafts ? "Type what a pin costs to make, or to pack and post. Leave a box empty to use the amount shown in it, which is worked out for you." : <>
            From every pin order, all time. <strong>Made</strong> is the latest order's price per pin with its share of the shipping, customs and tax
            from the manufacturer; setup is paid once, so it's left out. <strong>Packing and postage</strong> is what sending one pin to a customer costs.
            An amount marked “set” was typed by hand.</>}
        </p>
        {error && <p className="form-error small" role="alert">{error}</p>}
        <PackingSetting value={usualPacking} canEdit={hasRole(role, "owner")} />
        <table className="table plan-table">
          <thead><tr>
            {canEdit && <th className="narrow">{!drafts && shown.length > 0 && <input type="checkbox" aria-label="Select all pins" checked={tickState === "all"} ref={(el) => { if (el) el.indeterminate = tickState === "some"; }} onChange={toggleAll} />}</th>}
            <th>Pin</th><th>Manufacturer</th><th className="right">Ordered</th><th className="right">Setup paid</th><th className="right">Made</th><th className="right">Packing and postage</th><th className="right">Price</th><th className="right">Profit per pin</th><th className="right">Margin</th>
          </tr></thead>
          <tbody>
            {rows.map((r) => {
              const id = r.item?.product.id;
              const draft = id ? drafts?.get(id) : undefined;
              return (
                <tr key={r.productId ?? r.name} data-row-id={id} className={id && ticked.has(id) ? "ticked" : undefined} onClick={id && canEdit ? (e) => rowClick(e, id) : undefined}>
                  {canEdit && <td className="narrow">{id && !drafts && <input type="checkbox" aria-label={`Select ${r.item!.product.name}`} checked={ticked.has(id)} {...tickProps(id)} />}</td>}
                  <td data-label="Pin" className="pin-name">{r.item ? <Link to={`/inventory/${id}`}>{r.item.product.name}</Link> : r.name}</td>
                  <td data-label="Manufacturer">{r.manufacturer}</td>
                  <td data-label="Ordered" className="right num">{r.ordered}</td>
                  <td data-label="Setup paid" className="right num">{fmt(r.setup)}</td>
                  <td data-label="Made" className="right num">
                    {draft ? <input className="cell-input" inputMode="decimal" aria-label={`Made, ${r.item!.product.name}`} aria-invalid={bad(draft.made)} value={draft.made} placeholder={moneyInput(Math.round(r.perPin))} disabled={busy} onChange={(e) => type(id!, { made: e.target.value })} />
                      : <>{fmt(r.made)}{r.item?.product.madeCost !== undefined && typedMark(`Its pin order works out to ${fmt(r.perPin)}`)}</>}
                  </td>
                  <td data-label="Packing and postage" className="right num">
                    {draft ? <input className="cell-input" inputMode="decimal" aria-label={`Packing and postage, ${r.item!.product.name}`} aria-invalid={bad(draft.packing)} value={draft.packing} placeholder={usualPacking !== undefined ? moneyInput(usualPacking) : "0.00"} disabled={busy} onChange={(e) => type(id!, { packing: e.target.value })} />
                      : r.packing !== undefined ? <>{fmt(r.packing)}{r.item?.product.packingCost !== undefined && typedMark(usualPacking !== undefined ? `Other pins use ${fmt(usualPacking)}` : "Typed for this pin")}</> : dash}
                  </td>
                  <td data-label="Price" className="right num">{r.price !== undefined ? fmt(r.price) : dash}</td>
                  <td data-label="Profit per pin" className="right num">{r.profit !== undefined ? fmt(r.profit) : dash}</td>
                  <td data-label="Margin" className="right num">
                    {r.margin !== undefined ? <span className={`margin ${r.margin < 0.4 ? "low" : r.margin < 0.6 ? "mid" : "high"}`}>{(r.margin * 100).toFixed(0)}%</span> : dash}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.some((r) => !r.item) && <p className="muted small">Pins with no price aren't linked to Inventory yet, so they can't be edited here. Edit their pin order and choose the pin to link them.</p>}
      </div>
      {message && chosen.length === 0 && <div className="notice" role="status">{message}</div>}
      {canEdit && !drafts && chosen.length > 0 && (
        <CostBulkBar productIds={chosen} onDone={(m) => { setTicked(new Set()); setMessage(m); }} onClear={() => setTicked(new Set())} />
      )}
    </>
  );
}

/** Appears when pins are ticked: one amount for what they all cost to make, or to pack and post. */
function CostBulkBar({ productIds, onDone, onClear }: { productIds: string[]; onDone(message: string): void; onClear(): void }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [field, setField] = useState<"madeCost" | "packingCost">("madeCost");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = productIds.length;
  const pins = `${count} ${count === 1 ? "pin" : "pins"}`;
  const empty = text.trim() === "";
  const amount = empty ? null : parseMoney(text);
  const ok = empty || amount !== null;
  async function apply() {
    if (!ok || busy) return;
    setBusy(true); setError(null);
    try {
      await savePinCosts(businessId, user.uid, new Map(productIds.map((id) => [id, { [field]: amount }])));
      const what = field === "madeCost" ? "Made" : "Packing and postage";
      onDone(amount === null ? `${what} is worked out again for ${pins}.` : `${what} set to ${money(amount, business.currency)} for ${pins}.`);
    } catch (e) { setError(explain(e, "Couldn't make that change. Try again.")); setBusy(false); }
  }
  return (
    <div className="notice bulk-bar" role="region" aria-label="Change the selected pins">
      <span><strong>{count}</strong> selected</span>
      <label className="bulk-target">Change
        <Select aria-label="Field to change" value={field} onChange={(e) => { setField(e.target.value as typeof field); setText(""); setError(null); }} disabled={busy}>
          <option value="madeCost">Made</option>
          <option value="packingCost">Packing and postage</option>
        </Select>
      </label>
      <label className="bulk-target">to
        <input className="bulk-input money-input" type="text" inputMode="decimal" value={text} placeholder="Worked out" aria-label="New amount" disabled={busy}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void apply(); } }} />
      </label>
      <button type="button" className="btn btn-primary" onClick={apply} disabled={busy || !ok}>{busy ? "Applying…" : `Apply to ${pins}`}</button>
      <button type="button" className="linklike" onClick={onClear} disabled={busy}>Clear</button>
      {!ok && <span className="form-error small" role="alert">Type an amount, like 1.13.</span>}
      {error && <span className="form-error small" role="alert">{error}</span>}
    </div>
  );
}

/** The one number the books can't work out: what packing and posting each pin sold costs. Owners set it. */
function PackingSetting({ value, canEdit }: { value: number | undefined; canEdit: boolean }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value !== undefined ? moneyInput(value) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const parsed = text.trim() === "" ? null : parseMoney(text);
  async function save() {
    if (text.trim() !== "" && parsed === null) { setError("Type an amount, like 1.08"); return; }
    setBusy(true); setError(null);
    try { await setPackingPerPin(businessId, user.uid, parsed); setEditing(false); }
    catch (e) { setError(explain(e, "Couldn't save that. Try again.")); }
    finally { setBusy(false); }
  }
  if (!editing) {
    return (
      <p className="packing-setting">
        {value !== undefined
          ? <>Packing and postage: <strong className="num">{money(value, business.currency)}</strong> per pin sold</>
          : <span className="muted">Packing and postage per pin sold isn't set yet, so profit leaves out sending pins to customers.</span>}
        {canEdit && <button type="button" className="linklike" onClick={() => { setText(value !== undefined ? moneyInput(value) : ""); setEditing(true); }}>{value !== undefined ? "Change" : "Set it"}</button>}
      </p>
    );
  }
  return (
    <form className="packing-setting" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <label>Packing and postage per pin sold
        <input inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="1.08" autoFocus disabled={busy} />
      </label>
      <button className="btn btn-small btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      <button type="button" className="linklike" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
      <span className="muted small">Backing card, bag, box or mailer, filler, label and cards, plus the postage you pay. Your planner worked it out at $1.08.</span>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </form>
  );
}
