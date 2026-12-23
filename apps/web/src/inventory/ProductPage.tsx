import { useEffect, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { useParams } from "react-router-dom";
import { STOCK_REASONS, type StockMovement } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import {
  adjustStock, saveVariant, updateProduct, useCatalog, useStockHistory, type Catalog, type CatalogRow, tagIdsOf } from "../data/inventory";
import { money, shortDateTime, titleCase, toDate } from "../lib/format";
import { moneyInput, parseCount, parseMoney } from "../lib/money";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { ProductFieldset, type ProductFields } from "./ProductForm";
import { StockBadge } from "./StockBadge";
import { Select } from "../ui/Select";

export function ProductPage() {
  const { productId = "" } = useParams();
  const { businessId } = useBusiness();
  const catalog = useCatalog(businessId);
  return (
    <section className="page">
      <BackLink to="/inventory">Inventory</BackLink>
      <PageData state={catalog}>
        {(c) => (c.products.some((p) => p.id === productId)
          ? <ProductView catalog={c} productId={productId} />
          : <p className="muted">This product doesn't exist, or was removed.</p>)}
      </PageData>
    </section>
  );
}

function ProductView({ catalog, productId }: { catalog: Catalog; productId: string }) {
  const { role } = useBusiness();
  const canEdit = hasRole(role, "staff");
  const product = catalog.products.find((p) => p.id === productId)!;
  const rows = catalog.rows.filter((r) => r.product.id === productId);
  const [editingVariant, setEditingVariant] = useState<CatalogRow | "new" | null>(null);

  return (
    <>
      <div className="page-head">
        <h1 className="keep-case">{product.name}</h1>
        {product.status !== "active" && <span className="tag tag-lg">{titleCase(product.status)}</span>}
      </div>
      {product.source && product.source !== "manual" && (
        <p className="notice">
          This product comes from {titleCase(product.source)}. Its name, prices and stock counts update from there at every sync,
          so change them in {titleCase(product.source)}: changes made here would be replaced.
        </p>
      )}

      {rows.length === 0 && <p className="muted">This product has nothing to sell yet. Add a version with a SKU and price.</p>}
      {rows.map((row) => <VariantCard key={row.variant.id} row={row} catalog={catalog} canEdit={canEdit} onEdit={() => setEditingVariant(row)} showName={rows.length > 1} />)}
      {canEdit && (
        <button className="btn" onClick={() => setEditingVariant("new")}><Plus size={16} aria-hidden /> Add a version (size, colour…)</button>
      )}

      {canEdit ? <ProductDetails catalog={catalog} productId={productId} /> : product.description ? (
        <div className="card"><h2>Details</h2><p className="prewrap">{product.description}</p></div>
      ) : null}

      {editingVariant && (
        <VariantDialog catalog={catalog} productId={productId} row={editingVariant === "new" ? null : editingVariant} onClose={() => setEditingVariant(null)} />
      )}
    </>
  );
}

function VariantCard({ row, catalog, canEdit, onEdit, showName }: { row: CatalogRow; catalog: Catalog; canEdit: boolean; onEdit(): void; showName: boolean }) {
  const { business } = useBusiness();
  const cur = row.variant.currency || business.currency;
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const levelAt = (locationId: string) => row.levels.find((l) => l.locationId === locationId);

  return (
    <div className="card">
      <div className="card-head">
        <h2 className={showName ? "keep-case" : undefined}>{showName ? row.variant.name || row.variant.sku : "Price and stock"}</h2>
        <StockBadge state={row.state} />
      </div>
      <dl className="facts">
        <div><dt>SKU</dt><dd className="num">{row.variant.sku}</dd></div>
        <div><dt>Price</dt><dd className="num">{money(row.variant.price, cur)}</dd></div>
        {row.variant.cost !== undefined && row.variant.cost > 0 && <div><dt>Costs you</dt><dd className="num">{money(row.variant.cost, cur)}</dd></div>}
        <div><dt>On hand</dt><dd className="num">{row.onHand}</dd></div>
      </dl>
      {canEdit && <button className="btn" onClick={onEdit}>Edit price and SKU</button>}

      {catalog.locations.length === 0 ? <p className="muted">Add a location in the Inventory page's Location column to start counting.</p> : (
        <table className="table table-plain">
          <thead><tr><th>Kept at</th><th className="right">On hand</th><th className="right">Warn at</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {catalog.locations.map((loc) => {
              const level = levelAt(loc.id);
              return (
                <tr key={loc.id}>
                  <td>{loc.name}</td>
                  <td className="right num">{level?.quantity ?? 0}</td>
                  <td className="right num">{level?.reorderPoint || "–"}</td>
                  {canEdit && <td className="right"><button className="btn btn-sm" onClick={() => setAdjusting(loc.id)}>Adjust</button></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      <button className="linklike" onClick={() => setShowHistory((s) => !s)} aria-expanded={showHistory}>{showHistory ? "Hide history" : "Show stock history"}</button>
      {showHistory && <History variantId={row.variant.id} catalog={catalog} />}

      {adjusting && (
        <AdjustDialog row={row} locationId={adjusting} locationName={catalog.locations.find((l) => l.id === adjusting)?.name ?? ""}
          current={levelAt(adjusting)?.quantity ?? 0} reorderPoint={levelAt(adjusting)?.reorderPoint} onClose={() => setAdjusting(null)} />
      )}
    </div>
  );
}

const REASON_LABEL: Record<StockMovement["reason"], string> = {
  restock: "New stock arrived", adjustment: "Recount / correction", damage: "Damaged or lost", return: "Customer return",
  transfer: "Moved between places", sale: "Sold",
};
// Sales are recorded through orders, so they are not offered here.
const ADJUST_REASONS = STOCK_REASONS.filter((r) => r !== "sale");

function AdjustDialog({ row, locationId, locationName, current, reorderPoint, onClose }: {
  row: CatalogRow; locationId: string; locationName: string; current: number; reorderPoint?: number; onClose(): void;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [mode, setMode] = useState<"add" | "remove" | "set">("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<StockMovement["reason"]>("restock");
  const [note, setNote] = useState("");
  const [warnAt, setWarnAt] = useState(reorderPoint === undefined ? "" : String(reorderPoint));
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const n = amount.trim() === "" ? 0 : parseCount(amount);
  // Clearing the box turns the warning off (0), if one was set.
  const w = warnAt.trim() === "" ? (reorderPoint ? 0 : undefined) : parseCount(warnAt);
  const delta = n === null ? 0 : mode === "add" ? n : mode === "remove" ? -n : n - current;
  const result = current + delta;
  const warnChanged = w !== null && w !== undefined && w !== reorderPoint;
  const amountError = n === null ? "Whole number" : null;
  const nothing = n !== null && w !== null && delta === 0 && !warnChanged;

  function pickMode(m: typeof mode) {
    setMode(m);
    setReason(m === "add" ? "restock" : m === "remove" ? "damage" : "adjustment");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (n === null || w === null || nothing) return;
    setBusy(true);
    setError(null);
    try {
      await adjustStock(businessId, user.uid,
        { variantId: row.variant.id, productId: row.product.id, locationId, delta, reason, note: note.trim() }, w);
      onClose();
    } catch (err) {
      setError(explain(err, "Couldn't save. Nothing was changed; try again."));
      setBusy(false);
    }
  }

  return (
    <Dialog title={`Adjust stock at ${locationName}`} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <p className="muted">{row.product.name}{row.variant.name ? ` (${row.variant.name})` : ""} · {current} on hand now</p>
        <div className="segmented" role="radiogroup" aria-label="What happened">
          {([["add", "Add"], ["remove", "Remove"], ["set", "Set exact count"]] as const).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => pickMode(m)}>{label}</button>
          ))}
        </div>
        <div className="form-grid">
          <Field label={mode === "set" ? "Counted" : "How many"} error={show ? amountError : null}>
            <input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
          </Field>
          <Field label="Why">
            <Select value={reason} onChange={(e) => setReason(e.target.value as StockMovement["reason"])}>
              {ADJUST_REASONS.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
            </Select>
          </Field>
          <Field label="Warn me at" hint="Optional" error={show && w === null ? "Whole number" : null}>
            <input inputMode="numeric" value={warnAt} onChange={(e) => setWarnAt(e.target.value)} />
          </Field>
        </div>
        <Field label="Note" hint="Optional"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>
        {n !== null && delta !== 0 && <p role="status">New count: <strong className="num">{result}</strong>{result < 0 ? " (below zero: check your numbers)" : ""}</p>}
        {show && nothing && <p className="form-error" role="alert">Nothing to change yet.</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}

function History({ variantId, catalog }: { variantId: string; catalog: Catalog }) {
  const { businessId } = useBusiness();
  const history = useStockHistory(businessId, variantId);
  const place = (id: string) => catalog.locations.find((l) => l.id === id)?.name ?? "Unknown place";
  return (
    <PageData state={history}>
      {(items) => items.length === 0 ? <p className="muted">No stock changes recorded.</p> : (
        <ul className="rows">
          {items.map((m) => (
            <li className="row" key={m.id}>
              <div className="row-main">
                <span className="row-title">{REASON_LABEL[m.reason]}{m.note ? `: ${m.note}` : ""}</span>
                <span className="row-sub">{place(m.locationId)} · {shortDateTime(toDate(m.createdAt)) || "just now"}</span>
              </div>
              <span className="num">{m.delta > 0 ? `+${m.delta}` : `−${-m.delta}`}</span>
            </li>
          ))}
        </ul>
      )}
    </PageData>
  );
}

function ProductDetails({ catalog, productId }: { catalog: Catalog; productId: string }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const product = catalog.products.find((p) => p.id === productId)!;
  const saved: ProductFields = { name: product.name, category: product.category ?? "", description: product.description ?? "", status: product.status, tagIds: tagIdsOf(product) };
  const [value, setValue] = useState(saved);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const savedKey = JSON.stringify(saved);
  const dirty = JSON.stringify(value) !== savedKey;
  // Follow changes made elsewhere when this person has nothing unsaved.
  useEffect(() => { if (state !== "saving") setValue((cur) => (JSON.stringify(cur) === savedKey || state === "saved" ? saved : cur)); }, [savedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.name.trim()) { setError("Give it a name"); return; }
    setState("saving");
    setError(null);
    try {
      await updateProduct(businessId, user.uid, productId,
        { name: value.name.trim(), category: value.category.trim(), description: value.description.trim(), status: value.status, tagIds: value.tagIds });
      setState("saved");
    } catch (err) {
      setError(explain(err, "Couldn't save. Try again."));
      setState("error");
    }
  }

  return (
    <form className="card form" onSubmit={submit} noValidate>
      <h2>Details</h2>
      <ProductFieldset value={value} onChange={(v) => { setValue(v); setState("idle"); }} nameError={error === "Give it a name" ? error : null} />
      {error && error !== "Give it a name" && <p className="form-error" role="alert">{error}</p>}
      <div className="toolbar">
        <button className="btn" disabled={!dirty || state === "saving"}>{state === "saving" ? "Saving…" : "Save details"}</button>
        {state === "saved" && !dirty && <span className="muted small" role="status">Saved</span>}
      </div>
    </form>
  );
}

function VariantDialog({ catalog, productId, row, onClose }: { catalog: Catalog; productId: string; row: CatalogRow | null; onClose(): void }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [name, setName] = useState(row?.variant.name ?? "");
  const [sku, setSku] = useState(row?.variant.sku ?? "");
  const [price, setPrice] = useState(moneyInput(row?.variant.price));
  const [cost, setCost] = useState(row?.variant.cost ? moneyInput(row.variant.cost) : "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const p = parseMoney(price);
  const c = cost.trim() === "" ? undefined : parseMoney(cost);
  const taken = catalog.rows.some((r) => r.variant.id !== row?.variant.id && r.variant.sku.toLowerCase() === sku.trim().toLowerCase());
  const errors = {
    sku: !sku.trim() ? "Give it a SKU" : taken ? "Another product already uses this SKU" : null,
    price: p === null ? "Enter a price like 12.00" : null,
    cost: c === null ? "Enter an amount like 3.10" : null,
  };
  const valid = !errors.sku && !errors.price && !errors.cost;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await saveVariant(businessId, user.uid, business.currency, productId, row?.variant.id ?? null,
        { sku: sku.trim(), name: name.trim(), price: p!, cost: c ?? undefined });
      onClose();
    } catch (err) {
      setError(explain(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  }

  return (
    <Dialog title={row ? "Edit price and SKU" : "Add a version"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Version name" hint="Optional, e.g. Large or Blue. Leave blank if there's only one."><input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></Field>
        <div className="form-grid">
          <Field label="SKU" error={show ? errors.sku : null}><input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={100} /></Field>
          <Field label="Price" error={show ? errors.price : null}><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          <Field label="What it costs you" hint="Optional" error={show ? errors.cost : null}><input inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} /></Field>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
