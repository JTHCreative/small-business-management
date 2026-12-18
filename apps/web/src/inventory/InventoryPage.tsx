import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { addLocation, useCatalog, type Catalog } from "../data/inventory";
import { countWord, money } from "../lib/format";
import { Filters, PageData, PageTitle, explain } from "../ui/bits";
import { StockBadge } from "./StockBadge";

type View = "active" | "low" | "out" | "archived";

export function InventoryPage() {
  const { businessId, role } = useBusiness();
  const catalog = useCatalog(businessId);
  return (
    <section className="page page-wide">
      <div className="page-head">
        <InventoryTitle catalog={catalog.status === "ready" ? catalog.data : null} />
        {hasRole(role, "staff") && <Link to="/inventory/new" className="btn btn-primary"><Plus size={16} aria-hidden /> New product</Link>}
      </div>
      <PageData state={catalog}>{(c) => <InventoryList catalog={c} canEdit={hasRole(role, "staff")} />}</PageData>
    </section>
  );
}

/** "three items are running low." with the out-of-stock count beneath. */
function InventoryTitle({ catalog }: { catalog: Catalog | null }) {
  if (!catalog) return <PageTitle eyebrow="Inventory">Inventory</PageTitle>;
  const current = catalog.rows.filter((r) => r.product.status !== "archived");
  const low = current.filter((r) => r.state === "low").length;
  const out = current.filter((r) => r.state === "out").length;
  const onHand = current.reduce((n, r) => n + r.onHand, 0);
  const lede = `${out === 0 ? "Nothing is" : `${countWord(out)} ${out === 1 ? "item is" : "items are"}`} out of stock. ${onHand.toLocaleString()} on hand in all.`;
  return (
    <PageTitle eyebrow="Inventory" lede={lede}>
      {low === 0
        ? <>Everything is in <span className="accent-word">stock.</span></>
        : <>{countWord(low)} {low === 1 ? "item is" : "items are"} running <span className="accent-word">low.</span></>}
    </PageTitle>
  );
}

function InventoryList({ catalog, canEdit }: { catalog: Catalog; canEdit: boolean }) {
  const navigate = useNavigate();
  const { business } = useBusiness();
  const [view, setView] = useState<View>("active");
  const [search, setSearch] = useState("");

  const current = catalog.rows.filter((r) => r.product.status !== "archived");
  const counts = { low: current.filter((r) => r.state === "low").length, out: current.filter((r) => r.state === "out").length };
  const options: { value: View; label: string }[] = [
    { value: "active", label: "All" },
    { value: "low", label: `Low (${counts.low})` },
    { value: "out", label: `Out of stock (${counts.out})` },
    { value: "archived", label: "Archived" },
  ];

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return catalog.rows.filter((r) => {
      const archived = r.product.status === "archived";
      if (view === "archived" ? !archived : archived) return false;
      if (view === "low" && r.state !== "low") return false;
      if (view === "out" && r.state !== "out") return false;
      return !term || `${r.product.name} ${r.variant.name ?? ""} ${r.variant.sku} ${r.product.category ?? ""}`.toLowerCase().includes(term);
    });
  }, [catalog.rows, view, search]);

  return (
    <>
      <div className="filter-bar">
        <Filters<View> label="Show" value={view} options={options} onChange={setView} />
        <div className="filter-row">
          <label className="search">
            <Search size={16} aria-hidden />
            <input type="search" placeholder="Search by name or SKU" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card empty">
          <p>{catalog.rows.length === 0 ? "No products yet." : search ? "Nothing matches that search." : view === "low" ? "Nothing is running low." : view === "out" ? "Nothing is out of stock." : "Nothing here."}</p>
        </div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead><tr><th>Product</th><th>SKU</th><th className="right">Price</th><th className="right">On hand</th><th>Stock</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.variant.id} className="clickable" onClick={() => navigate(`/inventory/${r.product.id}`)}>
                  <td data-label="Product" className="primary">
                    <Link to={`/inventory/${r.product.id}`} onClick={(e) => e.stopPropagation()}>{r.product.name}</Link>
                    {r.variant.name && <span className="row-sub"> {r.variant.name}</span>}
                    {r.product.status === "draft" && <span className="tag">Draft</span>}
                  </td>
                  <td data-label="SKU" className="num">{r.variant.sku}</td>
                  <td data-label="Price" className="right num">{money(r.variant.price, r.variant.currency || business.currency)}</td>
                  <td data-label="On hand" className="right num">{r.onHand}</td>
                  <td data-label="Stock"><StockBadge state={r.state} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Locations catalog={catalog} canEdit={canEdit} />
    </>
  );
}

function Locations({ catalog, canEdit }: { catalog: Catalog; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (catalog.locations.some((l) => l.name.toLowerCase() === trimmed.toLowerCase())) { setError("You already have a place with that name."); return; }
    setBusy(true);
    setError(null);
    try { await addLocation(businessId, user.uid, trimmed); setName(""); }
    catch (err) { setError(explain(err, "Couldn't add that. Try again.")); }
    finally { setBusy(false); }
  }

  return (
    <div className="card">
      <h2>Where you keep stock</h2>
      {catalog.locations.length === 0
        ? <p className="muted">Add a place, such as your studio, before counting stock.</p>
        : <div className="chip-row">{catalog.locations.map((l) => <span key={l.id} className="tag tag-lg">{l.name}</span>)}</div>}
      {canEdit && (
        <form className="inline-form" onSubmit={submit}>
          <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} placeholder="Add a place" aria-label="New place name" maxLength={200} />
          <button className="btn" disabled={busy || !name.trim()}>Add</button>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
