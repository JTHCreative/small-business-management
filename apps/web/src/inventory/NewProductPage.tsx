import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { createProduct, useCatalog, type Catalog } from "../data/inventory";
import { parseCount, parseMoney } from "../lib/money";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { ProductFieldset, type ProductFields } from "./ProductForm";
import { Select } from "../ui/Select";

export function NewProductPage() {
  const { businessId } = useBusiness();
  const catalog = useCatalog(businessId);
  return (
    <section className="page">
      <BackLink to="/inventory">Inventory</BackLink>
      <h1>New product</h1>
      <PageData state={catalog}>{(c) => <NewProductForm catalog={c} />}</PageData>
    </section>
  );
}

function NewProductForm({ catalog }: { catalog: Catalog }) {
  const user = useUser();
  const navigate = useNavigate();
  const { businessId, business } = useBusiness();
  const [product, setProduct] = useState<ProductFields>({ name: "", category: "", description: "", status: "active", tagIds: [] });
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState("");
  const [cost, setCost] = useState("");
  const [locationId, setLocation] = useState(catalog.locations[0]?.id ?? "");
  const [quantity, setQuantity] = useState("");
  const [reorder, setReorder] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const p = parseMoney(price);
  const c = cost.trim() === "" ? undefined : parseMoney(cost);
  const q = quantity.trim() === "" ? 0 : parseCount(quantity);
  const r = reorder.trim() === "" ? undefined : parseCount(reorder);
  const skuTaken = catalog.rows.some((row) => row.variant.sku.toLowerCase() === sku.trim().toLowerCase());
  const errors = {
    name: product.name.trim() ? null : "Give it a name",
    sku: !sku.trim() ? "Give it a SKU, any short code you'll recognise" : skuTaken ? "Another product already uses this SKU" : null,
    price: p === null ? "Enter a price like 12.00" : null,
    cost: c === null ? "Enter an amount like 3.10" : null,
    quantity: q === null ? "Whole number" : null,
    reorder: r === null ? "Whole number" : null,
  };
  const valid = Object.values(errors).every((e) => e === null);
  const e = (m: string | null) => (show ? m : null);

  async function submit(ev: FormEvent) {
    ev.preventDefault();
    setShow(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      const id = await createProduct(businessId, user.uid, business.currency, {
        name: product.name.trim(), category: product.category.trim(), description: product.description.trim(), status: product.status, ...(product.tagIds.length ? { tagIds: product.tagIds } : {}),
        variant: { sku: sku.trim(), price: p!, cost: c ?? undefined },
        opening: locationId ? { locationId, quantity: q!, reorderPoint: r ?? undefined } : undefined,
      });
      navigate(`/inventory/${id}`, { replace: true });
    } catch (err) {
      setError(explain(err, "Couldn't save this product. Nothing was recorded; try again."));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="card form"><ProductFieldset value={product} onChange={setProduct} nameError={e(errors.name)} /></div>
      <div className="card form">
        <h2>Pricing</h2>
        <div className="form-grid">
          <Field label="SKU" error={e(errors.sku)}><input value={sku} onChange={(x) => setSku(x.target.value)} maxLength={100} /></Field>
          <Field label="Price" error={e(errors.price)}><input inputMode="decimal" value={price} onChange={(x) => setPrice(x.target.value)} placeholder="0.00" /></Field>
          <Field label="What it costs you" hint="Optional. Used for profit later." error={e(errors.cost)}>
            <input inputMode="decimal" value={cost} onChange={(x) => setCost(x.target.value)} placeholder="0.00" />
          </Field>
        </div>
      </div>
      <div className="card form">
        <h2>Stock</h2>
        {catalog.locations.length === 0 ? (
          <p className="muted">You haven't added a place to keep stock yet. You can save the product now and count stock later.</p>
        ) : (
          <div className="form-grid">
            <Field label="Kept at">
              <Select value={locationId} onChange={(x) => setLocation(x.target.value)}>
                {catalog.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                <option value="">Don't track stock yet</option>
              </Select>
            </Field>
            {locationId && (
              <>
                <Field label="How many you have" hint="Leave blank for none" error={e(errors.quantity)}>
                  <input inputMode="numeric" value={quantity} onChange={(x) => setQuantity(x.target.value)} placeholder="0" />
                </Field>
                <Field label="Warn me at" hint="Optional. Shows as low at or below this." error={e(errors.reorder)}>
                  <input inputMode="numeric" value={reorder} onChange={(x) => setReorder(x.target.value)} />
                </Field>
              </>
            )}
          </div>
        )}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {show && !valid && <p className="form-error" role="alert">Fix the highlighted fields to save.</p>}
      <div className="form-foot"><div className="spacer" /><button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save product"}</button></div>
    </form>
  );
}
