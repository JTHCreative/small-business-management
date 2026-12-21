import { useState, type FormEvent } from "react";
import type { ShopEvent } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { createEvent, fromLocalInput, toLocalInput, updateEvent, type EventInput } from "../data/events";
import { toDate } from "../lib/format";
import { Field, explain } from "../ui/bits";

/** Create or edit an event: a name, where it is, and when (or no date yet: TBD). */
export function EventForm({ event, defaultStart, onCancel, onSaved }: {
  event?: WithId<ShopEvent>; defaultStart?: Date; onCancel(): void; onSaved(id: string): void | Promise<void>;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState(event?.name ?? "");
  const [location, setLocation] = useState(event?.location ?? "");
  const [starts, setStarts] = useState(() => { const d = toDate(event?.startsAt) ?? defaultStart; return d ? toLocalInput(d) : ""; });
  const [ends, setEnds] = useState(() => { const d = toDate(event?.endsAt); return d ? toLocalInput(d) : ""; });
  const [notes, setNotes] = useState(event?.notes ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startsAt = fromLocalInput(starts);
  const endsAt = fromLocalInput(ends);
  const errors = {
    name: name.trim() ? null : "Give the event a name",
    starts: starts && !startsAt ? "That isn't a date" : null,
    ends: endsAt && !startsAt ? "Choose a start first, or leave both empty" : endsAt && startsAt && endsAt < startsAt ? "It can't end before it starts" : null,
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (errors.name || errors.starts || errors.ends) return;
    setBusy(true); setError(null);
    const input: EventInput = { name: name.trim(), location: location.trim(), notes: notes.trim(), startsAt, endsAt };
    try {
      if (event) { await updateEvent(businessId, user.uid, event.id, input); await onSaved(event.id); }
      else await onSaved(await createEvent(businessId, user.uid, input));
    } catch (err) {
      setError(explain(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Name" error={show ? errors.name : null}><input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus placeholder="e.g. Summer craft fair" /></Field>
      <Field label="Location" hint="Optional. A venue, address or town."><input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} /></Field>
      <div className="form-grid">
        <Field label="Starts" hint="Optional. Leave empty if the date isn't known yet (TBD), then drag the event onto the calendar later." error={show ? errors.starts : null}>
          <input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
        </Field>
        <Field label="Ends" hint="Optional. Leave empty for a single moment." error={show ? errors.ends : null}><input type="datetime-local" value={ends} min={starts || undefined} onChange={(e) => setEnds(e.target.value)} /></Field>
      </div>
      <Field label="Notes" hint="Optional. Booth number, setup time, fees…"><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={5000} /></Field>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
