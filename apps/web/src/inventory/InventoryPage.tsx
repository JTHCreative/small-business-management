import { useMemo, useRef, useState, type FormEvent } from "react";
import { Layers, Pencil, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { Product, ProductGroup } from "@sbm/schema";
import type { WithId } from "../data/common";
import { addLocation, bulkEditProducts, groupCounts, selectionState, setProductGroup, useCatalog, useGroups, type Catalog, type ProductBulkChange } from "../data/inventory";
import { parseMoney } from "../lib/money";
import { useTickRange } from "../lib/tickRange";
import { useMarquee } from "../lib/useMarquee";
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
  // Groups chosen in the panel, "none" for ungrouped; none chosen means every product. A deleted group drops out.
  const [picked, setPicked] = useState<string[]>([]);
  const selected = useMemo(() => picked.filter((id) => id === NONE || groups.some((g) => g.id === id)), [picked, groups]);
  /** "All products" clears the choice; any other group turns on or off, so several can be shown together. */
  const pick = (id: string) => setPicked((cur) => (id === ALL ? [] : cur.includes(id) ? cur.filter((x) => x !== id) : [...cur.filter((x) => x === NONE || groups.some((g) => g.id === x)), id]));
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
      const inGroup = groups.some((x) => x.id === g) ? g : NONE;
      if (selected.length > 0 && !selected.includes(inGroup)) return false;
      return !term || `${r.product.name} ${r.variant.name ?? ""} ${r.variant.sku} ${r.product.category ?? ""}`.toLowerCase().includes(term);
    });
  }, [catalog.rows, view, search, selected, groups, groupOf]);

  // Only products on screen are moved, so a tick left behind by a filter change can never move something unseen.
  const visibleProducts = useMemo(() => [...new Set(rows.map((r) => r.product.id))], [rows]);
  const chosen = visibleProducts.filter((id) => ticked.has(id));
  const tickState = selectionState(visibleProducts, ticked);
  const tickProps = useTickRange(visibleProducts, setTicked, () => setMoved(null));
  const tableBox = useRef<HTMLDivElement>(null);
  useMarquee(canEdit, tableBox, ticked, setTicked, () => setMoved(null));
  const toggleAll = () => setTicked((t) => { const n = new Set(t); if (tickState === "all") visibleProducts.forEach((id) => n.delete(id)); else visibleProducts.forEach((id) => n.add(id)); return n; });

  return (
    <div className="inventory-layout">
      <GroupsPanel groups={groups} counts={counts_} total={catalog.products.filter((p) => p.status !== "archived").length}
        selected={selected} onSelect={pick} onOnly={(id) => setPicked([id])} canEdit={canEdit} />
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

      {moved && chosen.length === 0 && <div className="notice" role="status">{moved}</div>}

      {rows.length === 0 ? (
        <div className="card empty">
          <p>{catalog.rows.length === 0 ? "No products yet." : search ? "Nothing matches that search." : view === "active" && selected.length > 0 && !selected.includes(NONE) ? `Nothing in ${selected.length === 1 ? "this group" : "these groups"} yet. Choose a group in the Group column, or on a product's page.` : view === "low" ? "Nothing is running low." : view === "out" ? "Nothing is out of stock." : "Nothing here."}</p>
        </div>
      ) : (
        <div className="card table-card" ref={tableBox}>
          <table className="table">
            <thead><tr>{canEdit && <th className="narrow"><input type="checkbox" aria-label="Select all products shown" checked={tickState === "all"} ref={(el) => { if (el) el.indeterminate = tickState === "some"; }} onChange={toggleAll} /></th>}<th>Product</th>{groups.length > 0 && <th>Group</th>}<th>SKU</th><th className="right">Price</th><th className="right">On hand</th><th>Stock</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.variant.id} data-row-id={r.product.id} className={`clickable${ticked.has(r.product.id) ? " ticked" : ""}`} onClick={() => navigate(`/inventory/${r.product.id}`)}>
                  {canEdit && (
                    <td className="narrow" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" aria-label={`Select ${r.product.name}`} checked={ticked.has(r.product.id)} {...tickProps(r.product.id)} />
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

      {/* After the list, floating at the bottom of the window: it never pushes the rows about, mid-drag included. */}
      {canEdit && chosen.length > 0 && (
        <BulkBar catalog={catalog} groups={groups} productIds={chosen} onDone={(msg) => { setTicked(new Set()); setMoved(msg); }} onClear={() => setTicked(new Set())} />
      )}
      <Locations catalog={catalog} canEdit={canEdit} />
      </div>
    </div>
  );
}

const ALL = "all";
const NONE = "none";

/** The window on the left: every group, how many products it holds, and the controls to add and edit them. */
function GroupsPanel({ groups, counts, total, selected, onSelect, onOnly, canEdit }: {
  groups: WithId<ProductGroup>[]; counts: { byGroup: Map<string, number>; ungrouped: number }; total: number;
  /** The groups turned on; empty means all products. */
  selected: string[]; onSelect(id: string): void; onOnly(id: string): void; canEdit: boolean;
}) {
  const isOn = (id: string) => (id === ALL ? selected.length === 0 : selected.includes(id));
  const [dialog, setDialog] = useState<"new" | WithId<ProductGroup> | null>(null);
  const item = (id: string, label: string, count: number, icon: React.ReactNode, edit?: WithId<ProductGroup>) => (
    <li key={id} className={`group-item${isOn(id) ? " on" : ""}`}>
      <button type="button" className="group-pick" aria-pressed={isOn(id)} onClick={() => onSelect(id)}>
        <span className="group-icon">{icon}</span><Ticker className="group-name">{label}</Ticker><span className="group-count">{count}</span>
      </button>
      {edit && canEdit && <button type="button" className="icon-btn group-edit" aria-label={`Edit ${label}`} onClick={() => setDialog(edit)}><Pencil size={14} aria-hidden /></button>}
    </li>
  );
  return (
    <aside className="card groups-panel" aria-label="Groups">
      <h2>Groups</h2>
      {groups.length > 1 && <p className="muted small groups-hint">Pick one or more to see them together.</p>}
      <ul className="group-list">
        {item(ALL, "All products", total, <Layers size={16} aria-hidden />)}
        {groups.map((g) => item(g.id, g.name, counts.byGroup.get(g.id) ?? 0, <GroupGlyph icon={g.icon} />, g))}
        {groups.length > 0 && (counts.ungrouped > 0 || selected.includes(NONE)) && item(NONE, "Ungrouped", counts.ungrouped, <span className="group-dot" aria-hidden />)}
      </ul>
      {groups.length === 0 && <p className="muted small">Make groups like pins, boards or stickers to sort your products.</p>}
      {canEdit && <button type="button" className="btn" onClick={() => setDialog("new")}><Plus size={15} aria-hidden /> New group</button>}
      {dialog && (
        <GroupDialog
          group={dialog === "new" ? undefined : dialog}
          taken={groups.map((g) => g.name)}
          onClose={() => setDialog(null)}
          onSaved={(id) => { setDialog(null); if (dialog === "new") onOnly(id); }}
        />
      )}
    </aside>
  );
}

type BulkField = ProductBulkChange["field"];
const BULK_FIELDS: { value: BulkField; label: string }[] = [
  { value: "group", label: "Group" }, { value: "status", label: "Status" }, { value: "category", label: "Category" },
  { value: "price", label: "Price" }, { value: "cost", label: "Cost" },
];
const STATUS_WORD: Record<Product["status"], string> = { active: "Active", draft: "Draft", archived: "Archived" };

/**
 * Appears when products are ticked: choose a field and a value, and every ticked
 * product gets it. Price and cost go on each of a product's variants. Products
 * from Square or Etsy keep the status, category and price their platform sets.
 */
function BulkBar({ catalog, groups, productIds, onDone, onClear }: {
  catalog: Catalog; groups: WithId<ProductGroup>[]; productIds: string[]; onDone(message: string): void; onClear(): void;
}) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [field, setField] = useState<BulkField>("group");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = productIds.length;
  const synced = catalog.products.filter((p) => productIds.includes(p.id) && p.source && p.source !== "manual").length;
  const platformOwned = field === "status" || field === "category" || field === "price";

  const pick = (f: BulkField) => { setField(f); setError(null); setValue(f === "status" ? "active" : ""); };
  const amount = field === "price" || field === "cost" ? parseMoney(value) : null;
  const change = ((): ProductBulkChange | null => {
    switch (field) {
      case "group": return { field, groupId: value || null };
      case "status": return { field, status: value as Product["status"] };
      case "category": return { field, category: value };
      case "price": return amount === null || amount < 0 ? null : { field, price: amount };
      case "cost": return value.trim() === "" ? { field, cost: null } : amount === null || amount < 0 ? null : { field, cost: amount };
    }
  })();
  const words = (): string => {
    switch (field) {
      case "group": return groups.find((g) => g.id === value)?.name ? `moved to ${groups.find((g) => g.id === value)!.name}` : "taken out of their groups";
      case "status": return `set to ${STATUS_WORD[value as Product["status"]].toLowerCase()}`;
      case "category": return value.trim() ? `put in category “${value.trim()}”` : "given no category";
      case "price": return `priced at ${money(amount ?? 0, business.currency)}`;
      case "cost": return amount === null ? "cleared of their cost" : `given a cost of ${money(amount, business.currency)}`;
    }
  };

  async function apply() {
    if (!change) return;
    setBusy(true); setError(null);
    try {
      const { changed, skipped } = await bulkEditProducts(businessId, user.uid, catalog, productIds, change);
      const what = `${changed} product${changed === 1 ? "" : "s"} ${words()}.`;
      onDone(skipped ? `${what} ${skipped} from Square or Etsy ${skipped === 1 ? "was" : "were"} left as ${skipped === 1 ? "it is" : "they are"}: change ${skipped === 1 ? "it" : "them"} there.` : what);
    } catch (e) {
      setError(explain(e, "Couldn't make that change. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="notice bulk-bar" role="region" aria-label="Change the selected products">
      <span><strong>{count}</strong> selected</span>
      <label className="bulk-target">Change
        <Select aria-label="Field to change" value={field} onChange={(e) => pick(e.target.value as BulkField)} disabled={busy}>
          {BULK_FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </Select>
      </label>
      <label className="bulk-target">to
        {field === "group" && (
          <Select aria-label="New group" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">No group</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </Select>
        )}
        {field === "status" && (
          <Select aria-label="New status" value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            {(["active", "draft", "archived"] as const).map((s) => <option key={s} value={s}>{STATUS_WORD[s]}</option>)}
          </Select>
        )}
        {field === "category" && (
          <input className="bulk-input" type="text" value={value} maxLength={100} placeholder="No category" aria-label="New category" disabled={busy}
            onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && change) { e.preventDefault(); void apply(); } }} />
        )}
        {(field === "price" || field === "cost") && (
          <input className="bulk-input money-input" type="text" inputMode="decimal" value={value} placeholder={field === "cost" ? "No cost" : "0.00"}
            aria-label={field === "price" ? "New price" : "New cost"} disabled={busy}
            onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && change) { e.preventDefault(); void apply(); } }} />
        )}
      </label>
      <button type="button" className="btn btn-primary" onClick={apply} disabled={busy || !change}>{busy ? "Applying…" : `Apply to ${count} product${count === 1 ? "" : "s"}`}</button>
      <button type="button" className="linklike" onClick={onClear} disabled={busy}>Clear</button>
      {platformOwned && synced > 0 && (
        <span className="muted small">{synced} of these {synced === 1 ? "comes" : "come"} from Square or Etsy and will be left alone: their platform sets the {field}.</span>
      )}
      {(field === "price" || field === "cost") && value.trim() !== "" && amount === null && <span className="form-error small" role="alert">Type an amount, like 12.50.</span>}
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
      <Select look="inline" aria-label="Group" value={groups.some((g) => g.id === groupId) ? groupId : ""} disabled={busy} onChange={(e) => change(e.target.value)}>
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
