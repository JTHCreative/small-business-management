import { useMemo, useRef, useState } from "react";
import { Archive, Check, Pencil, Plus, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { Product, ProductGroup } from "@sbm/schema";
import type { WithId } from "../data/common";
import { bulkEditProducts, placesOf, selectionState, tagIdsOf, useCatalog, useGroups, type Catalog, type ProductBulkChange, type StockState } from "../data/inventory";
import { TagPicker } from "./TagPicker";
import { PlacePicker } from "./PlacePicker";
import { TagFilterButton } from "../orders/FilterButtons";
import { NO_TAGS, matchesTags, type TagFilter } from "../orders/filters";
import { useSessionState } from "../lib/useSessionState";
import { parseMoney } from "../lib/money";
import { useTickRange } from "../lib/tickRange";
import { useMarquee } from "../lib/useMarquee";
import { countWord, money } from "../lib/format";
import { PageData, PageTitle, explain } from "../ui/bits";
import { StockBadge } from "./StockBadge";
import { Select } from "../ui/Select";

const STOCK_CHIPS: { value: StockState; label: string }[] = [{ value: "ok", label: "In stock" }, { value: "low", label: "Low" }, { value: "out", label: "Out of stock" }];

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
  // Every choice is kept for the session, so opening a product and coming back finds the list as it was left.
  const mem = (name: string) => `sbm.inventory.${name}.${businessId}`;
  const [states, setStates] = useSessionState<StockState[]>(mem("states"), []);
  const [archived, setArchived] = useSessionState(mem("archived"), false);
  const [search, setSearch] = useSessionState(mem("search"), "");
  const [savedPlace, setPlace] = useSessionState(mem("place"), "");
  const [savedTags, setTagFilter] = useSessionState<TagFilter>(mem("tags"), NO_TAGS);
  // Tags are shown with a "+" to change them only while this is on, so a stray click does nothing.
  const [editingTags, setEditingTags] = useState(false);

  const groupName = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const places = useMemo(() => new Map(catalog.locations.map((l) => [l.id, l.name])), [catalog.locations]);
  // A tag or place that has since been deleted drops out of the filter.
  const tagFilter = useMemo(() => ({ ...savedTags, tags: savedTags.tags.filter((t) => t === NONE || groupName.has(t)) }), [savedTags, groupName]);
  const place = savedPlace === NONE || places.has(savedPlace) ? savedPlace : "";
  const tagsOf = useMemo(() => new Map(catalog.products.map((p) => [p.id, tagIdsOf(p).filter((t) => groupName.has(t))])), [catalog.products, groupName]);
  const placesByVariant = useMemo(() => { const known = new Set(places.keys()); return new Map(catalog.rows.map((r) => [r.variant.id, placesOf(r, known)])); }, [catalog.rows, places]);

  const inView = catalog.rows.filter((r) => (r.product.status === "archived") === archived);
  const toggleState = (s: StockState) => setStates((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [moved, setMoved] = useState<string | null>(null);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return catalog.rows.filter((r) => {
      if ((r.product.status === "archived") !== archived) return false;
      if (states.length > 0 && !states.includes(r.state)) return false;
      const mine = tagsOf.get(r.product.id) ?? [];
      if (!matchesTags(tagFilter, mine.length ? mine : [NONE])) return false;
      const at = placesByVariant.get(r.variant.id) ?? [];
      if (place && !(place === NONE ? at.length === 0 : at.includes(place))) return false;
      return !term || `${r.product.name} ${r.variant.name ?? ""} ${r.variant.sku} ${r.product.category ?? ""}`.toLowerCase().includes(term);
    });
  }, [catalog.rows, archived, states, search, tagFilter, tagsOf, place, placesByVariant]);
  const filtered = states.length > 0 || Boolean(search.trim()) || Boolean(place) || tagFilter.tags.length > 0;

  // Only products on screen are moved, so a tick left behind by a filter change can never move something unseen.
  const visibleProducts = useMemo(() => [...new Set(rows.map((r) => r.product.id))], [rows]);
  const chosen = visibleProducts.filter((id) => ticked.has(id));
  const tickState = selectionState(visibleProducts, ticked);
  const tickProps = useTickRange(visibleProducts, setTicked, () => setMoved(null));
  const tableBox = useRef<HTMLDivElement>(null);
  useMarquee(canEdit, tableBox, ticked, setTicked, () => setMoved(null));
  const toggleAll = () => setTicked((t) => { const n = new Set(t); if (tickState === "all") visibleProducts.forEach((id) => n.delete(id)); else visibleProducts.forEach((id) => n.add(id)); return n; });

  return (
    <div className="inventory-main">
      <div className="filter-bar">
        <div className="chip-row" role="group" aria-label="Stock status">
          <button type="button" className={`chip${states.length === 0 ? " chip-on" : ""}`} aria-pressed={states.length === 0} onClick={() => setStates([])}>All</button>
          {STOCK_CHIPS.map((c) => (
            <button key={c.value} type="button" className={`chip${states.includes(c.value) ? " chip-on" : ""}`} aria-pressed={states.includes(c.value)} onClick={() => toggleState(c.value)}>
              {c.label} ({inView.filter((r) => r.state === c.value).length})
            </button>
          ))}
          <span className="chip-divider" aria-hidden />
          <button type="button" className={`chip${archived ? " chip-on" : ""}`} aria-pressed={archived} title="Show only archived products" onClick={() => setArchived((v) => !v)}>
            <Archive size={14} aria-hidden /> Archived
          </button>
          {/* Phones hide the table's headings, and the Edit tags button with them. */}
          {canEdit && (
            <button type="button" className={`chip phone-only${editingTags ? " chip-on" : ""}`} aria-pressed={editingTags} onClick={() => setEditingTags((v) => !v)}>
              <Pencil size={14} aria-hidden /> Edit tags
            </button>
          )}
        </div>
        <div className="filter-row">
          <label className="search">
            <Search size={16} aria-hidden />
            <input type="search" placeholder="Search by name or SKU" aria-label="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <Select aria-label="Stock location" className={place ? "is-active" : undefined} value={place} onChange={(e) => setPlace(e.target.value)}>
            <option value="">All locations</option>
            {catalog.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            <option value={NONE}>No location</option>
          </Select>
          <TagFilterButton value={tagFilter} allTags={groups.length ? [...groups.map((g) => g.id), NONE] : []} onChange={setTagFilter}
            nameOf={(t) => (t === NONE ? "Untagged" : groupName.get(t) ?? t)} matchLabel="Show products with"
            noTags="No tags yet. Press the pencil beside the Tags heading to add some, then filter by them here." />
        </div>
      </div>

      {moved && chosen.length === 0 && <div className="notice" role="status">{moved}</div>}

      {rows.length === 0 ? (
        <div className="card empty">
          <p>{catalog.rows.length === 0 ? "No products yet." : filtered ? "No products match these filters." : archived ? "Nothing is archived." : "Nothing here."}</p>
        </div>
      ) : (
        <div className="card table-card" ref={tableBox}>
          <table className="table">
            <thead><tr>{canEdit && <th className="narrow"><input type="checkbox" aria-label="Select all products shown" checked={tickState === "all"} ref={(el) => { if (el) el.indeterminate = tickState === "some"; }} onChange={toggleAll} /></th>}<th>Product</th><th>
              <span className="th-edit">Tags
                {canEdit && (
                  <button type="button" className={`icon-btn col-edit-btn${editingTags ? " on" : ""}`} aria-pressed={editingTags} onClick={() => setEditingTags((v) => !v)}
                    aria-label={editingTags ? "Done editing tags" : "Edit tags"} title={editingTags ? "Done editing tags" : "Edit tags"}>
                    {editingTags ? <Check size={15} aria-hidden /> : <Pencil size={14} aria-hidden />}
                  </button>
                )}
              </span>
            </th><th>SKU</th><th className="right">Price</th><th className="right">On hand</th><th>Stock</th><th>Location</th></tr></thead>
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
                  <td data-label="Tags"><TagPicker productId={r.product.id} tagIds={tagsOf.get(r.product.id) ?? []} tags={groups} editing={canEdit && editingTags} /></td>
                  <td data-label="SKU" className="num">{r.variant.sku}</td>
                  <td data-label="Price" className="right num">{money(r.variant.price, r.variant.currency || business.currency)}</td>
                  <td data-label="On hand" className="right num">{r.onHand}</td>
                  <td data-label="Stock"><StockBadge state={r.state} /></td>
                  <td data-label="Location"><PlacePicker row={r} places={placesByVariant.get(r.variant.id) ?? []} locations={catalog.locations} canEdit={canEdit} /></td>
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
    </div>
  );
}

/** Filter values for products with no tag, and stock with no place. */
const NONE = "none";

type BulkField = ProductBulkChange["field"];
const BULK_FIELDS: { value: BulkField; label: string }[] = [
  { value: "addTag", label: "Add a tag" }, { value: "removeTag", label: "Remove a tag" }, { value: "status", label: "Status" }, { value: "category", label: "Category" },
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
  const [field, setField] = useState<BulkField>("addTag");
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
      case "addTag": case "removeTag": return value ? { field, tagId: value } : null;
      case "status": return { field, status: value as Product["status"] };
      case "category": return { field, category: value };
      case "price": return amount === null || amount < 0 ? null : { field, price: amount };
      case "cost": return value.trim() === "" ? { field, cost: null } : amount === null || amount < 0 ? null : { field, cost: amount };
    }
  })();
  const words = (): string => {
    switch (field) {
      case "addTag": return `tagged “${groups.find((g) => g.id === value)?.name ?? ""}”`;
      case "removeTag": return `untagged “${groups.find((g) => g.id === value)?.name ?? ""}”`;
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
        {(field === "addTag" || field === "removeTag") && (
          <Select aria-label={field === "addTag" ? "Tag to add" : "Tag to remove"} value={value} onChange={(e) => setValue(e.target.value)} disabled={busy}>
            <option value="">Choose a tag</option>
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
