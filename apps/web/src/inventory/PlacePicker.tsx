import { useState, type FormEvent } from "react";
import type { Location } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { addLocation, setStockPlace, type CatalogRow } from "../data/inventory";
import { Field, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

const NEW = "+new";

/**
 * Where something is kept: a drop-down pill of the shop's locations, which can
 * also add one. Stock spread over several shows as "Studio +1", and gathering
 * it into one place is asked about first, since it can't be split again in one go.
 */
export function PlacePicker({ row, places, locations, canEdit }: {
  row: CatalogRow; /** Location ids, main one first (see `placesOf`). */ places: string[]; locations: WithId<Location>[]; canEdit: boolean;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [gather, setGather] = useState<{ id: string; name: string } | null>(null);
  const nameOf = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
  const label = places.length === 0 ? "No location" : `${nameOf(places[0])}${places.length > 1 ? ` +${places.length - 1}` : ""}`;
  const title = places.length > 1 ? places.map(nameOf).join(", ") : undefined;

  if (!canEdit) return places.length ? <span title={title}>{label}</span> : <span className="muted">–</span>;

  async function apply(id: string) {
    setBusy(true); setError(null);
    try { await setStockPlace(businessId, user.uid, row, id); }
    catch (e) { setError(explain(e, "Couldn't change the location. Try again.")); }
    finally { setBusy(false); setGather(null); }
  }
  const choose = (id: string, name: string) => { if (places.length > 1) setGather({ id, name }); else void apply(id); };

  return (
    <span className="client-picker" title={title} onClick={(e) => e.stopPropagation()}>
      <Select look="inline" aria-label={`Location of ${row.product.name}`} value={places.length === 1 ? places[0] : ""} valueLabel={label} disabled={busy}
        onChange={(e) => (e.target.value === NEW ? setAdding(true) : choose(e.target.value, nameOf(e.target.value)))}>
        {/* Split stock selects no one place, so any of them can be picked to gather it at. */}
        {places.length !== 1 && <option value="" disabled>{places.length ? `In ${places.length} places` : "No location"}</option>}
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        <option value={NEW}>+ New location…</option>
      </Select>
      {error && <span className="form-error small" role="alert">{error}</span>}
      {adding && <NewPlaceDialog locations={locations} onClose={() => setAdding(false)} onAdded={(id, name) => { setAdding(false); choose(id, name); }} />}
      {gather && (
        <Dialog title={`Keep it all at ${gather.name}?`} onClose={() => setGather(null)}>
          <p>{row.product.name} is in {places.length} places now: {places.map(nameOf).join(", ")}. Stock you count by hand moves to {gather.name}. To move only some, open the product and adjust each place.</p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => setGather(null)} disabled={busy}>Keep as is</button>
            <button type="button" className="btn btn-primary" onClick={() => void apply(gather.id)} disabled={busy}>{busy ? "Moving…" : "Move it all"}</button>
          </div>
        </Dialog>
      )}
    </span>
  );
}

function NewPlaceDialog({ locations, onClose, onAdded }: { locations: WithId<Location>[]; onClose(): void; onAdded(id: string, name: string): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) { setError("Give the location a name"); return; }
    if (locations.some((l) => l.name.toLowerCase() === trimmed.toLowerCase())) { setError("You already have a location with that name"); return; }
    setBusy(true); setError(null);
    try { onAdded(await addLocation(businessId, user.uid, trimmed), trimmed); }
    catch (err) { setError(explain(err, "Couldn't add that. Try again.")); setBusy(false); }
  }

  return (
    <Dialog title="New location" onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Name" hint="Such as studio, garage or market box" error={error}>
          <input value={name} onChange={(e) => { setName(e.target.value); setError(null); }} maxLength={200} autoFocus />
        </Field>
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Adding…" : "Add"}</button>
        </div>
      </form>
    </Dialog>
  );
}
