import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { setOrderClient } from "../data/orders";
import { BackLink, explain } from "../ui/bits";
import { ClientForm } from "./ClientsPage";

/** Only paths inside this app; anything else falls back. */
const safeBack = (v: string | null) => (v && v.startsWith("/") && !v.startsWith("//") ? v : null);

/**
 * A new client on a page of its own. Opened from an order's client picker
 * (?order=…&back=…), it assigns the new client to that order and goes back.
 */
export function NewClientPage() {
  const user = useUser();
  const { businessId } = useBusiness();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const orderId = params.get("order");
  const back = safeBack(params.get("back"));
  const [error, setError] = useState<string | null>(null);

  async function saved(id: string, name: string) {
    if (orderId) {
      try {
        await setOrderClient(businessId, user.uid, orderId, { id, name });
      } catch (e) {
        // The client exists either way; say what did not happen.
        setError(`${name} was saved, but couldn't be added to the order: ${explain(e, "try choosing them from the list")}`);
        return;
      }
    }
    navigate(back ?? `/clients/${id}`);
  }

  return (
    <section className="page">
      <BackLink to={back ?? "/clients"}>{back?.startsWith("/orders") ? "Orders" : "Clients"}</BackLink>
      <h1>New client</h1>
      {orderId && <p className="lede">They'll be added to the order you came from.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="card">
        <ClientForm onCancel={() => navigate(back ?? "/clients")} onSaved={saved} autoFocus />
      </div>
    </section>
  );
}
