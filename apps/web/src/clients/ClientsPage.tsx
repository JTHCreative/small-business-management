import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { Customer } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { createCustomer, parseTags, updateCustomer, useCustomer, useCustomerOrders, useCustomers, type CustomerInput } from "../data/clients";
import type { WithId } from "../data/common";
import { money, shortDate, titleCase, toDate } from "../lib/format";
import { StatusBadge } from "../orders/StatusBadge";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

type Sort = "name" | "spend" | "orders";

export function ClientsPage() {
  const { businessId, business, role } = useBusiness();
  const navigate = useNavigate();
  const state = useCustomers(businessId);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("spend");
  const [adding, setAdding] = useState(false);
  const showMoney = hasRole(role, "staff");

  const view = useMemo(() => {
    if (state.status !== "ready") return state;
    const term = search.trim().toLowerCase();
    const rows = state.data.filter((c) => !c.deletedAt && (!term || `${c.name} ${c.email ?? ""} ${(c.tags ?? []).join(" ")}`.toLowerCase().includes(term)));
    rows.sort((a, b) => sort === "name" ? a.name.localeCompare(b.name)
      : sort === "orders" ? (b.orderCount ?? 0) - (a.orderCount ?? 0) || a.name.localeCompare(b.name)
      : (b.lifetimeSpend ?? 0) - (a.lifetimeSpend ?? 0) || a.name.localeCompare(b.name));
    return { status: "ready" as const, data: { rows, total: state.data.filter((c) => !c.deletedAt).length } };
  }, [state, search, sort]);

  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Clients</h1>
        <div className="spacer" />
        {hasRole(role, "staff") && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New client</button>}
      </div>
      <div className="filter-row">
        <label className="search"><Search size={16} aria-hidden />
          <input type="search" placeholder="Search by name, email or tag" aria-label="Search clients" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          {showMoney && <option value="spend">Biggest spenders first</option>}
          <option value="orders">Most orders first</option>
          <option value="name">Name, A to Z</option>
        </Select>
      </div>
      <PageData state={view}>
        {({ rows, total }) => rows.length === 0 ? (
          <div className="card empty"><p>{total === 0 ? "No clients yet. They appear here as orders come in, or you can add one." : "No clients match that search."}</p></div>
        ) : (
          <div className="card table-card">
            <table className="table">
              <thead><tr><th>Name</th><th>Email</th><th>Tags</th><th className="right">Orders</th>{showMoney && <th className="right">Spent</th>}</tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id} className="clickable" onClick={() => navigate(`/clients/${c.id}`)}>
                    <td data-label="Name" className="primary"><Link to={`/clients/${c.id}`} onClick={(e) => e.stopPropagation()}>{c.name}</Link></td>
                    <td data-label="Email">{c.email || <span className="muted">–</span>}</td>
                    <td data-label="Tags">{(c.tags ?? []).map((t) => <span key={t} className="tag">{t}</span>)}</td>
                    <td data-label="Orders" className="right num">{c.orderCount ?? 0}</td>
                    {showMoney && <td data-label="Total" className="right num">{money(c.lifetimeSpend ?? 0, business.currency)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageData>
      {adding && <ClientDialog onClose={() => setAdding(false)} onSaved={(id) => navigate(`/clients/${id}`)} />}
    </section>
  );
}

export function ClientPage() {
  const { clientId = "" } = useParams();
  const { businessId, business, role } = useBusiness();
  const client = useCustomer(businessId, clientId);
  const orders = useCustomerOrders(businessId, clientId);
  const [editing, setEditing] = useState(false);
  const showMoney = hasRole(role, "staff");

  return (
    <section className="page">
      <BackLink to="/clients">Clients</BackLink>
      <PageData state={client} missing="This client doesn't exist, or was removed.">
        {(c) => (
          <>
            <div className="page-head">
              <h1 className="keep-case">{c.name}</h1>
              <div className="spacer" />
              {hasRole(role, "staff") && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
            </div>
            <div className="card">
              <dl className="facts">
                <div><dt>Orders</dt><dd className="num">{c.orderCount ?? 0}</dd></div>
                {showMoney && <div><dt>Spent</dt><dd className="num">{money(c.lifetimeSpend ?? 0, business.currency)}</dd></div>}
                <div><dt>Email</dt><dd>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : "–"}</dd></div>
                <div><dt>Phone</dt><dd>{c.phone || "–"}</dd></div>
              </dl>
              {(c.tags ?? []).length > 0 && <div className="chip-row">{c.tags!.map((t) => <span key={t} className="tag tag-lg">{t}</span>)}</div>}
              {c.notes && <p className="prewrap">{c.notes}</p>}
            </div>
            <h2>Orders</h2>
            <PageData state={orders}>
              {(list) => list.length === 0 ? <div className="card empty"><p>No orders linked to this client yet.</p></div> : (
                <div className="card table-card">
                  <table className="table">
                    <thead><tr><th>Date</th><th>Channel</th><th>Status</th><th className="right">Total</th></tr></thead>
                    <tbody>
                      {list.filter((o) => !o.deletedAt).map((o) => (
                        <tr key={o.id}>
                          <td data-label="Date" className="primary"><Link to={`/orders/${o.id}`}>{shortDate(toDate(o.placedAt))}</Link></td>
                          <td data-label="Channel">{titleCase(o.channel)}</td>
                          <td data-label="Status"><StatusBadge status={o.status} /></td>
                          <td data-label="Total" className="right num">{money(o.total, o.currency || business.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </PageData>
            {editing && <ClientDialog client={c} onClose={() => setEditing(false)} />}
          </>
        )}
      </PageData>
    </section>
  );
}

function ClientDialog({ client, onClose, onSaved }: { client?: WithId<Customer>; onClose(): void; onSaved?(id: string): void }) {
  return (
    <Dialog title={client ? "Edit client" : "New client"} onClose={onClose}>
      <ClientForm client={client} onCancel={onClose} onSaved={(id) => { onSaved?.(id); onClose(); }} autoFocus />
    </Dialog>
  );
}

/** The client form: in the dialog above, and on its own page (/clients/new). */
export function ClientForm({ client, onCancel, onSaved, autoFocus }: {
  client?: WithId<Customer>; onCancel(): void; onSaved(id: string, name: string): void | Promise<void>; autoFocus?: boolean;
}) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState(client?.name ?? "");
  const [email, setEmail] = useState(client?.email ?? "");
  const [phone, setPhone] = useState(client?.phone ?? "");
  const [tags, setTags] = useState((client?.tags ?? []).join(", "));
  const [notes, setNotes] = useState(client?.notes ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errors = {
    name: name.trim() ? null : "Give them a name",
    email: !email.trim() || /^\S+@\S+\.\S+$/.test(email.trim()) ? null : "That doesn't look like an email address",
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (errors.name || errors.email) return;
    setBusy(true);
    setError(null);
    const input: CustomerInput = { name: name.trim(), email: email.trim(), phone: phone.trim(), notes: notes.trim(), tags: parseTags(tags) };
    try {
      if (client) {
        await updateCustomer(businessId, user.uid, client.id, input);
        await onSaved(client.id, input.name);
      } else {
        await onSaved(await createCustomer(businessId, user.uid, input), input.name);
      }
    } catch (err) {
      setError(explain(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit} noValidate>
      <Field label="Name" error={show ? errors.name : null}><input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus={autoFocus} /></Field>
      <div className="form-grid">
        <Field label="Email" hint="Optional" error={show ? errors.email : null}><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={200} /></Field>
        <Field label="Phone" hint="Optional"><input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} /></Field>
      </div>
      <Field label="Tags" hint="Optional. Separate with commas, e.g. wholesale, local"><input value={tags} onChange={(e) => setTags(e.target.value)} maxLength={300} /></Field>
      <Field label="Notes" hint="Optional. Only your team sees these."><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></Field>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  );
}
