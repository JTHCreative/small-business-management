import { useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { pinLineCosts, pinOrderTotal, type Category, type PinOrder, type PinOrderLine, type Transaction } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { applyPinOrder, expenseCategories, kindOf, saveExpense, type ExpenseKind } from "../data/expenses";
import { useCatalog } from "../data/inventory";
import { deleteEntry } from "../data/money";
import { money } from "../lib/format";
import { moneyInput, parseMoney } from "../lib/money";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

const KINDS: { value: ExpenseKind; label: string; hint: string }[] = [
  { value: "pinOrder", label: "Pin order", hint: "Pins from your manufacturer: price per pin, molds, back stamps, shipping and customs." },
  { value: "supply", label: "Supplies in a pack", hint: "Pin backs, bags, mailers, cards, cardstock: the price works out a cost for each one." },
  { value: "other", label: "Other expense", hint: "Ads, subscriptions, postage, tools, pin boards, donations, anything else." },
];
const DEFAULT_CATEGORY: Record<ExpenseKind, string> = { pinOrder: "pin-production", supply: "packaging", other: "ads" };

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A line as typed: amounts as the text in their boxes. */
type LineDraft = { productId: string; name: string; quantity: string; unitCost: string; mold: string; backStamp: string; screenPrint: string };
const emptyLine = (): LineDraft => ({ productId: "", name: "", quantity: "50", unitCost: "", mold: "", backStamp: "", screenPrint: "" });
const lineDraft = (l: PinOrderLine): LineDraft => ({
  productId: l.productId ?? "", name: l.name, quantity: String(l.quantity), unitCost: moneyInput(l.unitCost),
  mold: l.mold ? moneyInput(l.mold) : "", backStamp: l.backStamp ? moneyInput(l.backStamp) : "", screenPrint: l.screenPrint ? moneyInput(l.screenPrint) : "",
});
/** An optional amount: empty is nothing; anything else must be an amount. */
const optional = (t: string) => (t.trim() === "" ? 0 : parseMoney(t));

/**
 * Add an expense, or (owners) change or delete one. A pin order works out its
 * total and each pin's cost from its lines, as the planner's design tabs do.
 */
export function ExpenseDialog({ entry, categories, vendors, defaultMonth, onClose }: {
  entry?: WithId<Transaction>; categories: WithId<Category>[]; vendors: string[]; defaultMonth?: string; onClose(): void;
}) {
  const user = useUser();
  const { businessId, business, role } = useBusiness();
  const catalog = useCatalog(businessId);
  const now = today();
  const [kind, setKind] = useState<ExpenseKind>(entry ? kindOf(entry) : "pinOrder");
  const [date, setDate] = useState(entry?.date ?? (defaultMonth && defaultMonth !== now.slice(0, 7) ? `${defaultMonth}-01` : now));
  const [description, setDescription] = useState(entry?.description ?? "");
  const [vendor, setVendor] = useState(entry?.vendor ?? "");
  const [categoryId, setCategory] = useState(entry?.categoryId || DEFAULT_CATEGORY[entry ? kindOf(entry) : "pinOrder"]);
  const [amount, setAmount] = useState(entry && !entry.pinOrder ? moneyInput(entry.amount) : "");
  // Pin order
  const po = entry?.pinOrder;
  const [manufacturer, setManufacturer] = useState(po?.manufacturer ?? "");
  const [lines, setLines] = useState<LineDraft[]>(po ? po.lines.map(lineDraft) : [emptyLine()]);
  const [shipping, setShipping] = useState(po?.shipping ? moneyInput(po.shipping) : "");
  const [customs, setCustoms] = useState(po?.customs ? moneyInput(po.customs) : "");
  const [salesTax, setSalesTax] = useState(po?.salesTax ? moneyInput(po.salesTax) : "");
  const [updateCosts, setUpdateCosts] = useState(true);
  // Supply
  const [units, setUnits] = useState(entry?.supply ? String(entry.supply.units) : "");
  const [unitName, setUnitName] = useState(entry?.supply?.unitName ?? "");

  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cats = expenseCategories(categories);
  const products = useMemo(() => (catalog.status === "ready" ? catalog.data.products.filter((p) => p.status !== "archived") : []), [catalog]);
  const manufacturers = useMemo(() => [...new Set([...products.map((p) => p.manufacturer).filter(Boolean) as string[], ...vendors])].sort(), [products, vendors]);
  const fmt = (n: number) => money(Math.round(n), business.currency);

  // What the typed pin order comes to, or what is wrong with it.
  const order = useMemo((): { value: PinOrder | null; problem: string | null } => {
    if (kind !== "pinOrder") return { value: null, problem: null };
    const parsed: PinOrderLine[] = [];
    for (const [i, l] of lines.entries()) {
      const name = l.productId ? products.find((p) => p.id === l.productId)?.name ?? l.name : l.name.trim();
      const quantity = Number(l.quantity);
      const unitCost = parseMoney(l.unitCost);
      const extras = [optional(l.mold), optional(l.backStamp), optional(l.screenPrint)];
      if (!name) return { value: null, problem: `Choose the pin on line ${i + 1}` };
      if (!Number.isInteger(quantity) || quantity <= 0) return { value: null, problem: `Enter how many of ${name}` };
      if (unitCost === null) return { value: null, problem: `Enter the price per pin for ${name}, like 0.62` };
      if (extras.some((x) => x === null)) return { value: null, problem: `Check the setup amounts for ${name}` };
      parsed.push({ ...(l.productId ? { productId: l.productId } : {}), name, quantity, unitCost, mold: extras[0] || undefined, backStamp: extras[1] || undefined, screenPrint: extras[2] || undefined });
    }
    const shared = [optional(shipping), optional(customs), optional(salesTax)];
    if (shared.some((x) => x === null)) return { value: null, problem: "Check the shipping, customs and tax amounts" };
    if (!manufacturer.trim()) return { value: null, problem: "Name the manufacturer" };
    return { value: { manufacturer: manufacturer.trim(), lines: parsed, shipping: shared[0] || undefined, customs: shared[1] || undefined, salesTax: shared[2] || undefined }, problem: null };
  }, [kind, lines, shipping, customs, salesTax, manufacturer, products]);

  const typedAmount = parseMoney(amount);
  const unitCount = Number(units);
  const errors = {
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? (date > now ? "That date is in the future" : null) : "Choose a date",
    description: description.trim() || kind === "pinOrder" ? null : "Say what this was",
    amount: kind === "pinOrder" ? null : typedAmount === null || typedAmount === 0 ? "Enter what you paid, like 12.50" : null,
    units: kind === "supply" && !(Number.isInteger(unitCount) && unitCount > 0) ? "How many does the price cover?" : null,
    order: order.problem,
  };
  const valid = !Object.values(errors).some(Boolean);
  // One manufacturer per pin: say so when an order would move a pin to a different one.
  const moving = kind === "pinOrder" && manufacturer.trim()
    ? lines.map((l) => products.find((p) => p.id === l.productId)).filter((p) => p?.manufacturer && p.manufacturer !== manufacturer.trim())
    : [];

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true); setError(null);
    try { await action(); onClose(); } catch (e) { setError(explain(e, fallback)); setBusy(false); }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!valid) return;
    const pinOrder = kind === "pinOrder" ? order.value! : undefined;
    const names = pinOrder?.lines.map((l) => l.name) ?? [];
    const input = {
      date, categoryId, vendor: kind === "pinOrder" ? pinOrder!.manufacturer : vendor,
      description: description.trim() || `Pin order: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`,
      amount: typedAmount ?? 0, pinOrder,
      supply: kind === "supply" ? { units: unitCount, unitName: unitName.trim() || undefined } : undefined,
    };
    void run(async () => {
      await saveExpense(businessId, user.uid, business.currency, input, entry?.id);
      if (pinOrder) await applyPinOrder(businessId, user.uid, pinOrder, updateCosts);
    }, "Couldn't save. Nothing was changed; try again.");
  }
  const setLine = (i: number, patch: Partial<LineDraft>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  if (confirming && entry) {
    return (
      <Dialog title="Delete this expense?" onClose={onClose}>
        <p>“{entry.description || "Expense"}” will be removed from your totals. This can't be undone.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => run(() => deleteEntry(businessId, entry.id), "Couldn't delete. Try again.")}>{busy ? "Deleting…" : "Delete expense"}</button>
        </div>
      </Dialog>
    );
  }

  const costs = order.value ? pinLineCosts(order.value) : [];
  return (
    <Dialog title={entry ? "Edit expense" : "Add an expense"} onClose={onClose}>
      <form className="form expense-form" onSubmit={submit} noValidate>
        <div className="segmented expense-kinds" role="radiogroup" aria-label="What kind of expense">
          {KINDS.map((k) => (
            <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className={kind === k.value ? "on" : ""}
              onClick={() => { setKind(k.value); setCategory(DEFAULT_CATEGORY[k.value]); }}>{k.label}</button>
          ))}
        </div>
        <p className="muted small">{KINDS.find((k) => k.value === kind)!.hint}</p>

        {kind === "pinOrder" ? (
          <>
            <div className="form-grid">
              <Field label="Manufacturer" hint="Each pin has one manufacturer.">
                <input list="sbm-manufacturers" value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} maxLength={200} placeholder="Olivia QY" autoFocus />
              </Field>
              <Field label="Date ordered" error={show ? errors.date : null}><input type="date" value={date} max={now} onChange={(e) => setDate(e.target.value)} /></Field>
            </div>
            <datalist id="sbm-manufacturers">{manufacturers.map((m) => <option key={m} value={m} />)}</datalist>

            <div className="pin-lines" role="group" aria-label="Pins on this order">
              {lines.map((l, i) => {
                const c = costs[i];
                return (
                  <fieldset key={i} className="pin-line">
                    <legend className="sr-only">Pin {i + 1}</legend>
                    <div className="pin-line-head">
                      <Select aria-label={`Pin ${i + 1}`} value={l.productId || (l.name ? "__typed__" : "")} onChange={(e) => setLine(i, e.target.value === "__typed__" ? { productId: "", name: l.name || " " } : { productId: e.target.value, name: "" })}>
                        <option value="">Choose a pin</option>
                        {products.map((p) => <option key={p.id} value={p.id}>{p.name}{p.manufacturer ? ` · ${p.manufacturer}` : ""}</option>)}
                        <option value="__typed__">A pin not in Inventory…</option>
                      </Select>
                      {!l.productId && l.name !== "" && (
                        <input className="pin-line-name" aria-label={`Name of pin ${i + 1}`} value={l.name.trimStart()} onChange={(e) => setLine(i, { name: e.target.value || " " })} placeholder="Pin name" maxLength={200} />
                      )}
                      {lines.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove pin ${i + 1}`} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 size={15} aria-hidden /></button>}
                    </div>
                    <div className="pin-line-grid">
                      <label>Quantity<input inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></label>
                      <label>Price per pin<input inputMode="decimal" value={l.unitCost} onChange={(e) => setLine(i, { unitCost: e.target.value })} placeholder="0.62" /></label>
                      <label>Mold<input inputMode="decimal" value={l.mold} onChange={(e) => setLine(i, { mold: e.target.value })} placeholder="0.00" /></label>
                      <label>Back stamp<input inputMode="decimal" value={l.backStamp} onChange={(e) => setLine(i, { backStamp: e.target.value })} placeholder="0.00" /></label>
                      <label>Screen print<input inputMode="decimal" value={l.screenPrint} onChange={(e) => setLine(i, { screenPrint: e.target.value })} placeholder="0.00" /></label>
                    </div>
                    {c && <p className="muted small pin-line-cost">{fmt(c.perPin)} per pin{c.setup ? `, ${fmt(c.perPinWithSetup)} on this order with ${fmt(c.setup)} setup` : ""}</p>}
                  </fieldset>
                );
              })}
              <button type="button" className="btn btn-small" onClick={() => setLines((ls) => [...ls, emptyLine()])} disabled={lines.length >= 30}><Plus size={14} aria-hidden /> Add a pin</button>
            </div>

            <div className="form-grid three">
              <Field label="Shipping" hint="Shared by every pin"><input inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="0.00" /></Field>
              <Field label="Customs" hint="DAP orders"><input inputMode="decimal" value={customs} onChange={(e) => setCustoms(e.target.value)} placeholder="0.00" /></Field>
              <Field label="Sales tax"><input inputMode="decimal" value={salesTax} onChange={(e) => setSalesTax(e.target.value)} placeholder="0.00" /></Field>
            </div>
            <Field label="Note" hint="Optional, e.g. which quote this was"><input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} /></Field>
            <p className="order-total"><span>Order total</span><strong className="num">{order.value ? fmt(pinOrderTotal(order.value)) : "–"}</strong></p>
            {moving.length > 0 && (
              <p className="notice small">{moving.map((p) => `${p!.name} is made by ${p!.manufacturer}`).join("; ")}. Saving makes {manufacturer.trim()} {moving.length === 1 ? "its" : "their"} manufacturer.</p>
            )}
            <label className="check-row">
              <input type="checkbox" checked={updateCosts} onChange={(e) => setUpdateCosts(e.target.checked)} />
              Set each pin's cost in Inventory to its cost per pin (setup left out, as it's paid once)
            </label>
          </>
        ) : (
          <>
            <Field label="What was it?" error={show ? errors.description : null}>
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} autoFocus
                placeholder={kind === "supply" ? "Silver locking pin backs" : "Instagram ads"} />
            </Field>
            <div className="form-grid">
              <Field label={kind === "supply" ? "Price paid" : "Amount"} hint={kind === "supply" ? "With tax and shipping" : undefined} error={show ? errors.amount : null}>
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
              </Field>
              <Field label="Date" error={show ? errors.date : null}><input type="date" value={date} max={now} onChange={(e) => setDate(e.target.value)} /></Field>
            </div>
            {kind === "supply" && (
              <div className="form-grid">
                <Field label="Units in the pack" error={show ? errors.units : null}><input inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value)} placeholder="70" /></Field>
                <Field label="One unit is a…" hint="Optional"><input value={unitName} onChange={(e) => setUnitName(e.target.value)} maxLength={60} placeholder="pin back" /></Field>
              </div>
            )}
            {kind === "supply" && typedAmount && unitCount > 0 && Number.isInteger(unitCount) ? (
              <p className="order-total"><span>Cost per {unitName.trim() || "unit"}</span><strong className="num">{money(Math.round((typedAmount / unitCount) * 100) / 100, business.currency)}</strong></p>
            ) : null}
            <Field label="Paid to" hint="Optional. The shop or service, e.g. Amazon, GotPrint, Meta.">
              <input list="sbm-vendors" value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={200} />
            </Field>
            <datalist id="sbm-vendors">{vendors.map((v) => <option key={v} value={v} />)}</datalist>
          </>
        )}

        <Field label="Category" hint={cats.find((c) => c.id === categoryId)?.hint}>
          <Select value={cats.some((c) => c.id === categoryId) ? categoryId : ""} onChange={(e) => setCategory(e.target.value)}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>

        {show && errors.order && <p className="form-error" role="alert">{errors.order}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {entry && hasRole(role, "owner") && <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy}>Delete</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
