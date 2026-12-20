import { useMemo, useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { useCustomers } from "../data/clients";
import { useEvents } from "../data/events";
import { eventLabel } from "./EventPicker";
import { useCatalog, type CatalogRow } from "../data/inventory";
import { MANUAL_CHANNELS, computeTotals, createManualOrder, type Channel, type LineInput } from "../data/orders";
import { money, titleCase } from "../lib/format";
import { moneyInput, parseCount, parseMoney } from "../lib/money";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { Select } from "../ui/Select";

type DraftLine = { key: number; variantId: string; name: string; quantity: string; price: string };
const CUSTOM = "__custom__";
let nextKey = 1;
const blank = (): DraftLine => ({ key: nextKey++, variantId: "", name: "", quantity: "1", price: "" });
const variantLabel = (r: CatalogRow) => (r.variant.name ? `${r.product.name} (${r.variant.name})` : r.product.name);

export function NewOrderPage() {
  const { businessId } = useBusiness();
  const catalog = useCatalog(businessId);
  return (
    <section className="page">
      <BackLink to="/orders">Orders</BackLink>
      <h1>New order</h1>
      <p className="lede">For sales you take yourself. Square and Etsy orders arrive on their own once those are connected.</p>
      <PageData state={catalog}>{(c) => <NewOrderForm rows={c.rows.filter((r) => r.product.status !== "archived")} locations={c.locations} />}</PageData>
    </section>
  );
}

function NewOrderForm({ rows, locations }: { rows: CatalogRow[]; locations: { id: string; name: string }[] }) {
  const user = useUser();
  const navigate = useNavigate();
  const { businessId, business } = useBusiness();
  const cur = business.currency;
  const byVariant = useMemo(() => new Map(rows.map((r) => [r.variant.id, r])), [rows]);

  const [channel, setChannel] = useState<Channel>("market");
  const [paid, setPaid] = useState<"completed" | "paid" | "open">("completed");
  const [customerName, setCustomer] = useState("");
  const [customerId, setCustomerId] = useState("");
  // Opened from an event's page (?event=…), the sale is linked to that event.
  const [eventId, setEventId] = useState(useSearchParams()[0].get("event") ?? "");
  const eventsState = useEvents(businessId);
  const events = eventsState.status === "ready" ? eventsState.data.filter((e) => !e.deletedAt) : [];
  const saved = useCustomers(businessId);
  const clients = saved.status === "ready" ? saved.data.filter((c) => !c.deletedAt).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const [locationId, setLocation] = useState(locations[0]?.id ?? "");
  const [lines, setLines] = useState<DraftLine[]>([blank()]);
  const [discount, setDiscount] = useState("");
  const [shipping, setShipping] = useState("");
  const [tax, setTax] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const patch = (key: number, change: Partial<DraftLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...change } : l)));
  function pick(key: number, variantId: string) {
    const row = byVariant.get(variantId);
    patch(key, row ? { variantId, name: variantLabel(row), price: moneyInput(row.variant.price) } : { variantId, name: "", price: "" });
  }

  // Validate every field; a blank optional amount counts as zero.
  const parsed = lines.map((l) => {
    const quantity = parseCount(l.quantity);
    const unitPrice = parseMoney(l.price);
    const errors = {
      item: !l.variantId ? "Choose an item" : l.variantId === CUSTOM && !l.name.trim() ? "Describe the item" : null,
      quantity: quantity === null || quantity < 1 ? "Whole number, 1 or more" : null,
      price: unitPrice === null ? "Enter a price like 12.00" : null,
    };
    return { l, quantity: quantity ?? 0, unitPrice: unitPrice ?? 0, errors, ok: !errors.item && !errors.quantity && !errors.price };
  });
  const optional = (v: string) => (v.trim() === "" ? 0 : parseMoney(v));
  const extras = { discount: optional(discount), shipping: optional(shipping), tax: optional(tax) };
  const totals = computeTotals(parsed.map((p) => ({ quantity: p.quantity, unitPrice: p.unitPrice })),
    { discount: extras.discount ?? 0, shipping: extras.shipping ?? 0, tax: extras.tax ?? 0 });
  const discountTooBig = extras.discount !== null && extras.discount > totals.subtotal;
  const valid = parsed.every((p) => p.ok) && extras.discount !== null && extras.shipping !== null && extras.tax !== null && !discountTooBig;

  // Warn, but don't block: the count on screen may simply be out of date.
  const short = parsed.filter((p) => p.ok && byVariant.has(p.l.variantId)).flatMap((p) => {
    const row = byVariant.get(p.l.variantId)!;
    const here = row.levels.find((lv) => lv.locationId === locationId)?.quantity ?? 0;
    return locationId && p.quantity > here ? [`${variantLabel(row)}: selling ${p.quantity}, ${here} on hand`] : [];
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const input: LineInput[] = parsed.map((p) => {
        const row = byVariant.get(p.l.variantId);
        return { name: p.l.name.trim(), quantity: p.quantity, unitPrice: p.unitPrice, ...(row ? { variantId: row.variant.id, productId: row.product.id } : {}) };
      });
      const id = await createManualOrder(businessId, user.uid, {
        channel, status: paid, currency: cur, customerName: customerName.trim(), customerId: customerId || undefined, eventId: eventsState.status === "ready" && events.some((e) => e.id === eventId) ? eventId : undefined, notes: notes.trim(), lines: input,
        discount: extras.discount!, shipping: extras.shipping!, tax: extras.tax!, locationId: locationId || undefined,
      });
      navigate(`/orders/${id}`, { replace: true });
    } catch (err) {
      setError(explain(err, "Couldn't save this order. Nothing was recorded; try again."));
      setBusy(false);
    }
  }

  const err = (m: string | null) => (showErrors ? m : null);

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="card form">
        <h2>Items</h2>
        {parsed.map(({ l, errors }, i) => (
          <div className="line" key={l.key}>
            <Field label={`Item ${i + 1}`} error={err(errors.item)}>
              <Select value={l.variantId} onChange={(e) => pick(l.key, e.target.value)}>
                <option value="">Choose…</option>
                {rows.map((r) => <option key={r.variant.id} value={r.variant.id}>{variantLabel(r)}</option>)}
                <option value={CUSTOM}>Something else…</option>
              </Select>
            </Field>
            {l.variantId === CUSTOM && (
              <Field label="Description"><input value={l.name} onChange={(e) => patch(l.key, { name: e.target.value })} maxLength={300} /></Field>
            )}
            <div className="line-nums">
              <Field label="Qty" error={err(errors.quantity)}>
                <input inputMode="numeric" value={l.quantity} onChange={(e) => patch(l.key, { quantity: e.target.value })} />
              </Field>
              <Field label="Price each" error={err(errors.price)}>
                <input inputMode="decimal" value={l.price} onChange={(e) => patch(l.key, { price: e.target.value })} placeholder="0.00" />
              </Field>
              <button type="button" className="icon-btn" aria-label={`Remove item ${i + 1}`} disabled={lines.length === 1}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={16} aria-hidden /></button>
            </div>
          </div>
        ))}
        <button type="button" className="btn" onClick={() => setLines((ls) => [...ls, blank()])}><Plus size={16} aria-hidden /> Add another item</button>
      </div>

      <div className="card form">
        <h2>Details</h2>
        <div className="form-grid">
          <Field label="Where was it sold?">
            <Select value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
              {MANUAL_CHANNELS.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}
            </Select>
          </Field>
          <Field label="Where does it stand?">
            <Select value={paid} onChange={(e) => setPaid(e.target.value as typeof paid)}>
              <option value="completed">Paid and handed over</option>
              <option value="paid">Paid, still to ship</option>
              <option value="open">Not paid yet</option>
            </Select>
          </Field>
          {clients.length > 0 && (
            <Field label="Saved client" hint="Optional. Adds this sale to their history.">
              <Select value={customerId} onChange={(e) => { setCustomerId(e.target.value); const c = clients.find((x) => x.id === e.target.value); if (c) setCustomer(c.name); }}>
                <option value="">Not a saved client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
          )}
          {events.length > 0 && (
            <Field label="Event" hint="Optional. For a craft fair, market or pop-up.">
              <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
                <option value="">No event</option>
                {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Customer" hint="Optional"><input value={customerName} onChange={(e) => setCustomer(e.target.value)} maxLength={200} /></Field>
          <Field label="Take stock from" hint={locationId ? undefined : "Stock won't be changed"}>
            <Select value={locationId} onChange={(e) => setLocation(e.target.value)}>
              {locations.map((loc) => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
              <option value="">Don't change stock</option>
            </Select>
          </Field>
          <Field label="Discount" hint="Optional" error={err(extras.discount === null ? "Enter an amount like 5.00" : discountTooBig ? "More than the items cost" : null)}>
            <input inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Shipping charged" hint="Optional" error={err(extras.shipping === null ? "Enter an amount like 5.00" : null)}>
            <input inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="0.00" />
          </Field>
          <Field label="Tax collected" hint="Optional" error={err(extras.tax === null ? "Enter an amount like 5.00" : null)}>
            <input inputMode="decimal" value={tax} onChange={(e) => setTax(e.target.value)} placeholder="0.00" />
          </Field>
        </div>
        <Field label="Notes" hint="Optional. Only your team sees these.">
          <textarea rows={2} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>

      {short.length > 0 && (
        <div className="notice" role="status">
          <strong>Check your stock.</strong> You can still save; the count will go below zero.
          <ul>{short.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {showErrors && !valid && <p className="form-error" role="alert">Fix the highlighted fields to save.</p>}

      <div className="form-foot">
        <div className="total-line"><span>Total</span> <strong className="num">{money(totals.total, cur)}</strong></div>
        <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save order"}</button>
      </div>
    </form>
  );
}
