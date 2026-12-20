import { useMemo, useState, type FormEvent } from "react";
import { Layers, Pencil, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { ProductGroup } from "@sbm/schema";
import type { WithId } from "../data/common";
import { addLocation, groupCounts, selectionState, setProductGroup, setProductsGroup, useCatalog, useGroups, type Catalog } from "../data/inventory";
import { countWord, money } from "../lib/format";
import { Filters, PageData, PageTitle, explain } from "../ui/bits";
import { Ticker } from "../ui/Ticker";
import { GroupDialog } from "./GroupDialog";
import { GroupGlyph } from "./groupIcons";
import { StockBadge } from "./StockBadge";
import { Select } from "../ui/Select";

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
  const { business, businessId } = useBusiness();
  const groupsState = useGroups(businessId);
  const groups = useMemo(() => (groupsState.status === "ready" ? groupsState.data : []), [groupsState]);
  const [view, setView] = useState<View>("active");
  const [search, setSearch] = useState("");
  // "all", "none" (ungrouped), or a group's id. A group that was deleted falls back to all.
  const [picked, setPicked] = useState<string>("all");
  const selected = picked === "all" || picked === "none" || groups.some((g) => g.id === picked) ? picked : "all";
  const counts_ = useMemo(() => groupCounts(catalog.products, groups.map((g) => g.id)), [catalog.products, groups]);
  const groupOf = useMemo(() => new Map(catalog.products.map((p) => [p.id, p.groupId ?? ""])), [catalog.products]);

  const current = catalog.rows.filter((r) => r.product.status !== "archived");
  const counts = { low: current.filter((r) => r.state === "low").length, out: current.filter((r) => r.state === "out").length };
  const options: { value: View; label: string }[] = [
    { value: "active", label: "All" },
    { value: "low", label: `Low (${counts.low})` },
    { value: "out", label: `Out of stock (${counts.out})` },
    { value: "archived", label: "Archived" },
  ];

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<string | null>(null);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return catalog.rows.filter((r) => {
      const archived = r.product.status === "archived";
      if (view === "archived" ? !archived : archived) return false;
      if (view === "low" && r.state !== "low") return false;
      if (view === "out" && r.state !== "out") return false;
      const g = groupOf.get(r.product.id) ?? "";
      if (selected === "none" ? groups.some((x) => x.id === g) : selected !== "all" && g !== selected) return false;
      return !term || `${r.product.name} ${r.variant.name ?? ""} ${r.variant.sku} ${r.product.category ?? ""}`.toLowerCase().includes(term);
    });
  }, [catalog.rows, view, search, selected, groups, groupOf]);

  // Only products on screen are moved, so a tick left behind by a filter change can never move something unseen.
  const visibleProducts = useMemo(() => [...new Set(rows.map((r) => r.product.id))], [rows]);
  const chosen = visibleProducts.filter((id) => ticked.has(id));
  const tickState = selectionState(visibleProducts, ticked);
  const toggle = (id: string) => { setMoved(null); setTicked((t) => { const n = new Set(t); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const toggleAll = () => setTicked((t) => { const n = new Set(t); if (tickState === "all") visibleProducts.forEach((id) => n.delete(id)); else visibleProducts.forEach((id) => n.add(id)); return n; });

  return (
    <div className="inventory-layout">
      <GroupsPanel groups={groups} counts={counts_} total={catalog.products.filter((p) => p.status !== "archived").length}
        selected={selected} onSelect={setPicked} canEdit={canEdit} />
      <div className="inventory-main">
      <div className="filter-bar">
        <Filters<View> label="Show" value={view} options={options} onChange={setView} />
        <div className="filter-row">
          <label className="search">
            <Search size={16} aria-hidden />
            <input type="search" placeholder="Search by name or SKU" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>
      </div>

      {canEdit && chosen.length > 0 && (
        <BulkBar count={chosen.length} groups={groups} productIds={chosen} onDone={(msg) => { setTicked(new Set()); setMoved(msg); }} onClear={() => setTicked(new Set())} />
      )}
      {moved && chosen.length === 0 && <div className="notice" role="status">{moved}</div>}

      {rows.length === 0 ? (
        <div className="card empty">
          <p>{catalog.rows.length === 0 ? "No products yet." : search ? "Nothing matches that search." : view === "active" && selected !== "all" && selected !== "none" ? "Nothing in this group yet. Choose it in the Group column, or on a product's page." : view === "low" ? "Nothing is running low." : view === "out" ? "Nothing is out of stock." : "Nothing here."}</p>
        </div>
      ) : (
        <div className="card table-card">
          <table className="table">
            <thead><tr>{canEdit && <th className="narrow"><input type="checkbox" aria-label="Select all products shown" checked={tickState === "all"} ref={(el) => { if (el) el.indeterminate = tickState === "some"; }} onChange={toggleAll} /></th>}<th>Product</th>{groups.length > 0 && <th>Group</th>}<th>SKU</th><th className="right">Price</th><th className="right">On hand</th><th>Stock</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.variant.id} className="clickable" onClick={() => navigate(`/inventory/${r.product.id}`)}>
                  {canEdit && (
                    <td className="narrow" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${r.product.name}`} checked={ticked.has(r.product.id)} onChange={() => toggle(r.product.id)} />
                    </td>
                  )}
                  <td data-label="Product" className="primary">
                    <Link to={`/inventory/${r.product.id}`} onClick={(e) => e.stopPropagation()}>{r.product.name}</Link>
                    {r.variant.name && <span className="row-sub"> {r.variant.name}</span>}
                    {r.product.status === "draft" && <span className="tag">Draft</span>}
                  </td>
                  {groups.length > 0 && (
                    <td data-label="Group">
                      {canEdit
                        ? <GroupPicker productId={r.product.id} groupId={groupOf.get(r.product.id) ?? ""} groups={groups} />
                        : <span>{groups.find((g) => g.id === groupOf.get(r.product.id))?.name ?? <span className="muted">–</span>}</span>}
                    </td>
                  )}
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
      </div>
    </div>
  );
}

const ALL = "all";
const NONE = "none";

/** The window on the left: every group, how many products it holds, and the controls to add and edit them. */
function GroupsPanel({ groups, counts, total, selected, onSelect, canEdit }: {
  groups: WithId<ProductGroup>[]; counts: { byGroup: Map<string, number>; ungrouped: number }; total: number;
  selected: string; onSelect(id: string): void; canEdit: boolean;
}) {
  const [dialog, setDialog] = useState<"new" | WithId<ProductGroup> | null>(null);
  const item = (id: string, label: string, count: number, icon: React.ReactNode, edit?: WithId<ProductGroup>) => (
    <li key={id} className={`group-item${selected === id ? " on" : ""}`}>
      <button type="button" className="group-pick" aria-pressed={selected === id} onClick={() => onSelect(id)}>
        <span className="group-icon">{icon}</span><Ticker className="group-name">{label}</Ticker><span className="group-count">{count}</span>
      </button>
      {edit && canEdit && <button type="button" className="icon-btn group-edit" aria-label={`Edit ${label}`} onClick={() => setDialog(edit)}><Pencil size={14} aria-hidden /></button>}
    </li>
  );
  return (
    <aside className="card groups-panel" aria-label="Groups">
      <h2>Groups</h2>
      <ul className="group-list">
        {item(ALL, "All products", total, <Layers size={16} aria-hidden />)}
        {groups.map((g) => item(g.id, g.name, counts.byGroup.get(g.id) ?? 0, <GroupGlyph icon={g.icon} />, g))}
        {groups.length > 0 && (counts.ungrouped > 0 || selected === NONE) && item(NONE, "Ungrouped", counts.ungrouped, <span className="group-dot" aria-hidden />)}
      </ul>
      {groups.length === 0 && <p className="muted small">Make groups like pins, boards or stickers to sort your products.</p>}
      {canEdit && <button type="button" className="btn" onClick={() => setDialog("new")}><Plus size={15} aria-hidden /> New group</button>}
      {dialog && (
        <GroupDialog
          group={dialog === "new" ? undefined : dialog}
          taken={groups.map((g) => g.name)}
          onClose={() => setDialog(null)}
          onSaved={(id) => { setDialog(null); if (dialog === "new") onSelect(id); }}
        />
      )}
    </aside>
  );
}

/** Appears when products are ticked: move them all to one group (or out of any group). */
function BulkBar({ count, groups, productIds, onDone, onClear }: {
  count: number; groups: WithId<ProductGroup>[]; productIds: string[]; onDone(message: string): void; onClear(): void;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function move() {
    setBusy(true); setError(null);
    try {
      const n = await setProductsGroup(businessId, user.uid, productIds, target || null);
      const where = groups.find((g) => g.id === target)?.name;
      onDone(`Moved ${n} product${n === 1 ? "" : "s"} ${where ? `to ${where}` : "out of their groups"}.`);
    } catch (e) {
      setError(explain(e, "Couldn't move them. Nothing was changed; try again."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="notice bulk-bar" role="region" aria-label="Move selected products">
      <span><strong>{count}</strong> selected</span>
      <label className="bulk-target">Move to
        <Select value={target} onChange={(e) => setTarget(e.target.value)} disabled={busy}>
          <option value="">No group</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
      </label>
      <button type="button" className="btn btn-primary" onClick={move} disabled={busy}>{busy ? "Moving…" : "Move"}</button>
      <button type="button" className="linklike" onClick={onClear} disabled={busy}>Clear</button>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </div>
  );
}

/** Which group a product is in, changed in place. */
function GroupPicker({ productId, groupId, groups }: { productId: string; groupId: string; groups: WithId<ProductGroup>[] }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function change(value: string) {
    setBusy(true); setError(null);
    try { await setProductGroup(businessId, user.uid, productId, value || null); }
    catch (e) { setError(explain(e, "Couldn't change the group.")); }
    finally { setBusy(false); }
  }
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <Select aria-label="Group" value={groups.some((g) => g.id === groupId) ? groupId : ""} disabled={busy} onChange={(e) => change(e.target.value)}>
        <option value="">No group</option>
        {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
      </Select>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </span>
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
