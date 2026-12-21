import { useState } from "react";
import type { ShopEvent } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { setOrderEvent } from "../data/events";
import { shortDate, toDate } from "../lib/format";
import { explain } from "../ui/bits";
import { Select } from "../ui/Select";

/** "Craft fair · Jun 14", for pickers and filters. */
export const eventLabel = (e: WithId<ShopEvent>) => `${e.name} · ${e.startsAt ? shortDate(toDate(e.startsAt)) : "TBD"}`;

/** Which event an order was sold at: a drop-down of events, or "No event". */
export function EventPicker({ order, events, canEdit }: { order: { id: string; eventId?: string }; events: WithId<ShopEvent>[]; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = events.find((e) => e.id === order.eventId);

  if (!canEdit) return <span>{current ? current.name : "No event"}</span>;

  async function change(value: string) {
    setBusy(true); setError(null);
    try {
      await setOrderEvent(businessId, user.uid, order.id, value || null);
    } catch (e) {
      setError(explain(e, "Couldn't change the event."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="client-picker" onClick={(e) => e.stopPropagation()}>
      {/* The pill shows just the name; the list adds each event's date. */}
      <Select look="inline" aria-label="Event" value={current ? current.id : ""} disabled={busy} onChange={(e) => change(e.target.value)} valueLabel={current?.name}>
        <option value="">No event</option>
        {events.map((e) => <option key={e.id} value={e.id}>{eventLabel(e)}</option>)}
      </Select>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </span>
  );
}
