import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { Customer } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { setOrderClient } from "../data/orders";
import { explain } from "../ui/bits";
import { Select } from "../ui/Select";

const NEW = "__new__";
const NONE = "";

/**
 * Which client an order belongs to: a drop-down of saved clients, "no client",
 * and "Create new client…", which opens the new-client page and comes back
 * here with the new client assigned.
 */
export function ClientPicker({ order, clients, canEdit }: {
  order: { id: string; customerId?: string; customerName?: string };
  clients: WithId<Customer>[];
  canEdit: boolean;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canEdit) return <span>{order.customerName || "Walk-up sale"}</span>;

  // A name typed on an older order, without a saved client, still shows.
  const known = order.customerId && clients.some((c) => c.id === order.customerId);
  async function change(value: string) {
    if (value === NEW) {
      navigate(`/clients/new?order=${encodeURIComponent(order.id)}&back=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    setBusy(true); setError(null);
    try {
      const client = clients.find((c) => c.id === value);
      await setOrderClient(businessId, user.uid, order.id, client ? { id: client.id, name: client.name } : null);
    } catch (e) {
      setError(explain(e, "Couldn't change the client."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="client-picker" onClick={(e) => e.stopPropagation()}>
      <Select look="inline" aria-label="Client" value={order.customerId ?? NONE} disabled={busy} onChange={(e) => change(e.target.value)}>
        <option value={NONE}>{!order.customerId && order.customerName ? `${order.customerName} (not saved)` : "Walk-up sale"}</option>
        {order.customerId && !known && <option value={order.customerId}>{order.customerName ?? "Client"}</option>}
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value={NEW}>+ Create new client…</option>
      </Select>
      {error && <span className="form-error small" role="alert">{error}</span>}
    </span>
  );
}
