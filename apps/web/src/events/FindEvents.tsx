import { useRef, useState, type FormEvent } from "react";
import { MapPin } from "lucide-react";
import { FIND_MILES, FIND_MONTHS, type FindEventsResult, type FoundEvent, type ShopEvent } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { askFailure } from "../data/assistant";
import { alreadyAdded, createEvent, dayToDate, findEvents, foundToInput } from "../data/events";
import { toDate } from "../lib/format";
import { Field, explain } from "../ui/bits";
import { Select } from "../ui/Select";

type Looking = { place: string; miles: number; months: number };
export type EventFinder = {
  form: Looking; setForm(f: Looking): void;
  busy: boolean; error: string | null; result: FindEventsResult | null;
  search(): Promise<void>;
};

/** One search at a time, and its results, for as long as the Events page is open. */
export function useEventFinder(businessId: string): EventFinder {
  const [form, setForm] = useState<Looking>({ place: "", miles: 25, months: 3 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FindEventsResult | null>(null);
  const running = useRef(false);
  async function search() {
    if (running.current) return;
    running.current = true;
    setBusy(true); setError(null); setResult(null);
    try { setResult(await findEvents({ businessId, ...form, place: form.place.trim() })); }
    catch (e) { setError(askFailure(e)); }
    finally { running.current = false; setBusy(false); }
  }
  return { form, setForm, busy, error, result, search };
}

const shortDay = (day: string) => dayToDate(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
function clock(time: string) {
  const [h, m] = time.split(":").map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
function foundWhen(f: FoundEvent): string {
  if (!f.startDay) return f.dateNote ?? "Date not announced";
  const days = f.endDay ? `${shortDay(f.startDay)} – ${shortDay(f.endDay)}` : shortDay(f.startDay);
  return f.startTime ? `${days}, ${clock(f.startTime)}${f.endTime ? ` – ${clock(f.endTime)}` : ""}` : days;
}

/** Search the web, through the assistant, for places to sell near a zip code or town, and add the ones that suit. */
export function FindEvents({ finder, events }: { finder: EventFinder; events: Pick<ShopEvent, "name" | "startsAt">[] }) {
  const { business } = useBusiness();
  const { form, setForm, busy, error, result } = finder;
  const [short, setShort] = useState(false);
  const name = business.assistant?.name || "The assistant";

  function submit(e: FormEvent) {
    e.preventDefault();
    const ok = form.place.trim().length >= 2;
    setShort(!ok);
    if (ok) void finder.search();
  }

  return (
    <>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="Zip code or town" error={short ? "Enter a zip code or a town" : null}>
          <input value={form.place} maxLength={100} autoFocus disabled={busy} placeholder="e.g. 97201 or Portland, OR" onChange={(e) => setForm({ ...form, place: e.target.value })} />
        </Field>
        <div className="form-grid">
          <Field label="Within">
            <Select value={String(form.miles)} disabled={busy} onChange={(e) => setForm({ ...form, miles: Number(e.target.value) })}>
              {FIND_MILES.map((n) => <option key={n} value={n}>{n} miles</option>)}
            </Select>
          </Field>
          <Field label="Happening in">
            <Select value={String(form.months)} disabled={busy} onChange={(e) => setForm({ ...form, months: Number(e.target.value) })}>
              {FIND_MONTHS.map((n) => <option key={n} value={n}>{n === 1 ? "The next month" : `The next ${n} months`}</option>)}
            </Select>
          </Field>
        </div>
        <div className="form-foot">
          <p className="muted small">{name} searches the web for craft fairs, markets and festivals. Each search counts as one of your monthly questions.</p>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Searching…" : "Search"}</button>
        </div>
      </form>
      {busy && <p className="muted" role="status">Searching the web. This can take a minute or two; you can close this and come back, as long as you stay on the Events page.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {result && (result.events.length === 0 ? (
        <p role="status">Nothing found around {result.place}. Try a wider distance or a longer time.</p>
      ) : (
        <>
          <p role="status"><strong>{result.events.length}</strong> found around {result.place}. Check the details on each event's own page before you apply or travel.</p>
          <ul className="found-list">
            {result.events.map((f) => <Found key={`${f.url} ${f.name} ${f.startDay}`} found={f} added={alreadyAdded(f, events, toDate)} />)}
          </ul>
        </>
      ))}
    </>
  );
}

function Found({ found: f, added }: { found: FoundEvent; added: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function add() {
    setBusy(true); setError(null);
    try { await createEvent(businessId, user.uid, foundToInput(f)); }
    catch (e) { setError(explain(e, "Couldn't add it. Try again.")); }
    finally { setBusy(false); }
  }
  const facts = [
    f.vendors === "open" ? "Taking vendors" : f.vendors === "closed" ? "Vendor applications closed" : null,
    f.boothFee && `Booth ${f.boothFee}`,
    f.applyBy && `Apply by ${shortDay(f.applyBy)}`,
  ].filter(Boolean);
  return (
    <li className="found-event">
      <div>
        <strong>{f.name}</strong>
        <span className="event-card-when">{foundWhen(f)}</span>
        {f.location && <span className="event-card-where"><MapPin size={12} aria-hidden /> {f.location}</span>}
        {facts.length > 0 && <span className="small">{facts.join(" · ")}</span>}
        {f.summary && <p className="muted small">{f.summary}</p>}
        <a className="small" href={f.url} target="_blank" rel="noreferrer" aria-label={`${f.name}: open the page it was found on`}>{new URL(f.url).hostname.replace(/^www\./, "")}</a>
        {error && <p className="form-error small" role="alert">{error}</p>}
      </div>
      <button type="button" className="btn btn-small" onClick={add} disabled={busy || added} aria-label={added ? `${f.name} is in your events` : `Add ${f.name}`}>{added ? "Added" : busy ? "Adding…" : "Add"}</button>
    </li>
  );
}
