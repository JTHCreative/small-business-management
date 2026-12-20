import { useMemo, useState, type FormEvent } from "react";
import { CircleAlert, Plus } from "lucide-react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { PARTNER_TYPES, PARTNERSHIP_STATUSES, type Partner, type Partnership } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import {
  addDeliverable, createPartner, saveAgreement, setDeliverableDone, updatePartner, useDeliverables, usePartners, usePartnerships,
  type DeliverableRow,
} from "../data/partners";
import { daysUntil, money, parseDay, relativeDay, shortDate, titleCase } from "../lib/format";
import { moneyInput, parseMoney } from "../lib/money";
import { BackLink, Field, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

function usePartnerData() {
  const { businessId } = useBusiness();
  const partners = usePartners(businessId);
  const agreements = usePartnerships(businessId);
  const deliverables = useDeliverables(businessId);
  return useMemo(() => {
    const failed = [partners, agreements, deliverables].find((s) => s.status === "error");
    if (failed?.status === "error") return failed;
    if (partners.status !== "ready" || agreements.status !== "ready" || deliverables.status !== "ready") return { status: "loading" } as const;
    return { status: "ready", data: {
      partners: partners.data.filter((p) => !p.deletedAt).sort((a, b) => a.name.localeCompare(b.name)),
      agreements: agreements.data.filter((a) => !a.deletedAt),
      deliverables: deliverables.data.filter((d) => !d.deletedAt),
    } } as const;
  }, [partners, agreements, deliverables]);
}

function Due({ d }: { d: DeliverableRow }) {
  const overdue = !d.done && daysUntil(d.dueOn) < 0;
  return overdue
    ? <span className="status status-critical"><CircleAlert size={14} aria-hidden /> Overdue, {shortDate(parseDay(d.dueOn))}</span>
    : <span className="row-sub">{shortDate(parseDay(d.dueOn))}{d.done ? "" : `, ${relativeDay(d.dueOn)}`}</span>;
}

export function PartnersPage() {
  const { role } = useBusiness();
  const navigate = useNavigate();
  const data = usePartnerData();
  const [adding, setAdding] = useState(false);
  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Partners</h1>
        <div className="spacer" />
        {hasRole(role, "staff") && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden /> New partner</button>}
      </div>
      <PageData state={data}>
        {({ partners, agreements, deliverables }) => {
          const open = deliverables.filter((d) => !d.done);
          const partnerOf = (d: DeliverableRow) => partners.find((p) => p.id === agreements.find((a) => a.id === d.partnershipId)?.partnerId);
          return (
            <>
              {open.length > 0 && (
                <div className="card">
                  <h2>Coming up</h2>
                  <ul className="rows">
                    {open.slice(0, 6).map((d) => {
                      const p = partnerOf(d);
                      return (
                        <li className="row" key={d.id}>
                          <div className="row-main">
                            <span className="row-title">{d.title}</span>
                            <span className="row-sub">{d.owedBy === "us" ? "You owe this" : "Partner owes this"}{p ? <> · <Link to={`/partners/${p.id}`}>{p.name}</Link></> : null}</span>
                          </div>
                          <Due d={d} />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {partners.length === 0 ? <div className="card empty"><p>No partners yet. Add sponsors, charities, wholesalers or collaborators you work with.</p></div> : (
                <div className="card table-card">
                  <table className="table">
                    <thead><tr><th>Partner</th><th>Type</th><th>Contact</th><th className="right">Active agreements</th><th className="right">Open tasks</th></tr></thead>
                    <tbody>
                      {partners.map((p) => {
                        const mine = agreements.filter((a) => a.partnerId === p.id);
                        const tasks = open.filter((d) => mine.some((a) => a.id === d.partnershipId)).length;
                        return (
                          <tr key={p.id} className="clickable" onClick={() => navigate(`/partners/${p.id}`)}>
                            <td data-label="Name" className="primary"><Link to={`/partners/${p.id}`} onClick={(e) => e.stopPropagation()}>{p.name}</Link></td>
                            <td data-label="Type">{titleCase(p.type)}</td>
                            <td data-label="Contact">{p.contactName || <span className="muted">–</span>}</td>
                            <td data-label="Agreements" className="right num">{mine.filter((a) => a.status === "active").length}</td>
                            <td data-label="Open tasks" className="right num">{tasks}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          );
        }}
      </PageData>
      {adding && <PartnerDialog onClose={() => setAdding(false)} onSaved={(id) => navigate(`/partners/${id}`)} />}
    </section>
  );
}

export function PartnerPage() {
  const { partnerId = "" } = useParams();
  const { role, business } = useBusiness();
  const data = usePartnerData();
  const canEdit = hasRole(role, "staff");
  const [editing, setEditing] = useState(false);
  const [agreement, setAgreement] = useState<WithId<Partnership> | "new" | null>(null);

  return (
    <section className="page">
      <BackLink to="/partners">Partners</BackLink>
      <PageData state={data}>
        {({ partners, agreements, deliverables }) => {
          const p = partners.find((x) => x.id === partnerId);
          if (!p) return <p className="muted">This partner doesn't exist, or was removed.</p>;
          const mine = agreements.filter((a) => a.partnerId === p.id).sort((a, b) => (b.startsOn ?? "").localeCompare(a.startsOn ?? ""));
          return (
            <>
              <div className="page-head">
                <h1 className="keep-case">{p.name}</h1>
                <span className="tag tag-lg">{titleCase(p.type)}</span>
                <div className="spacer" />
                {canEdit && <button className="btn" onClick={() => setEditing(true)}>Edit</button>}
              </div>
              {(p.contactName || p.contactEmail || p.notes) && (
                <div className="card">
                  <dl className="facts">
                    <div><dt>Contact</dt><dd>{p.contactName || "–"}</dd></div>
                    <div><dt>Email</dt><dd>{p.contactEmail ? <a href={`mailto:${p.contactEmail}`}>{p.contactEmail}</a> : "–"}</dd></div>
                  </dl>
                  {p.notes && <p className="prewrap">{p.notes}</p>}
                </div>
              )}
              <div className="page-head">
                <h2>Agreements</h2>
                <div className="spacer" />
                {canEdit && <button className="btn" onClick={() => setAgreement("new")}><Plus size={16} aria-hidden /> New agreement</button>}
              </div>
              {mine.length === 0 && <div className="card empty"><p>No agreements with this partner yet.</p></div>}
              {mine.map((a) => (
                <div className="card" key={a.id}>
                  <div className="card-head">
                    <h2 className="keep-case">{a.title}</h2>
                    <span className={`badge${a.status === "active" ? " badge-action" : ""}`}>{titleCase(a.status)}</span>
                  </div>
                  <p className="row-sub">
                    {[a.startsOn && `From ${shortDate(parseDay(a.startsOn))}`, a.endsOn && `to ${shortDate(parseDay(a.endsOn))}`,
                      a.value !== undefined && `worth ${money(a.value, a.currency || business.currency)}`].filter(Boolean).join(" ") || "No dates set"}
                  </p>
                  {a.terms && <p className="prewrap">{a.terms}</p>}
                  <Deliverables agreementId={a.id} items={deliverables.filter((d) => d.partnershipId === a.id)} canEdit={canEdit} />
                  {canEdit && <button className="btn btn-sm" onClick={() => setAgreement(a)}>Edit agreement</button>}
                </div>
              ))}
              {editing && <PartnerDialog partner={p} onClose={() => setEditing(false)} />}
              {agreement && <AgreementDialog partnerId={p.id} agreement={agreement === "new" ? undefined : agreement} onClose={() => setAgreement(null)} />}
            </>
          );
        }}
      </PageData>
    </section>
  );
}

function Deliverables({ agreementId, items, canEdit }: { agreementId: string; items: DeliverableRow[]; canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [title, setTitle] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [owedBy, setOwedBy] = useState<"us" | "partner">("us");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !isDay(dueOn)) { setError("Give the task a name and a due date."); return; }
    setBusy(true);
    setError(null);
    try { await addDeliverable(businessId, user.uid, agreementId, { title: title.trim(), owedBy, dueOn }); setTitle(""); setDueOn(""); }
    catch (err) { setError(explain(err, "Couldn't add that. Try again.")); }
    finally { setBusy(false); }
  }
  async function toggle(d: DeliverableRow) {
    setError(null);
    try { await setDeliverableDone(businessId, user.uid, agreementId, d.id, !d.done); }
    catch (err) { setError(explain(err, "Couldn't update that. Try again.")); }
  }

  return (
    <div className="deliverables">
      <p className="eyebrow">What's owed</p>
      {items.length === 0 ? <p className="muted small">Nothing listed.</p> : (
        <ul className="rows">
          {items.map((d) => (
            <li className="row" key={d.id}>
              <label className="check">
                <input type="checkbox" checked={d.done} disabled={!canEdit} onChange={() => toggle(d)} />
                <span className={d.done ? "done" : ""}>{d.title}</span>
              </label>
              <span className="row-sub">{d.owedBy === "us" ? "You" : "Partner"}</span>
              <Due d={d} />
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="inline-form" onSubmit={add}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Add a task" aria-label="New task" maxLength={300} />
          <Select value={owedBy} onChange={(e) => setOwedBy(e.target.value as "us" | "partner")} aria-label="Who owes it">
            <option value="us">You owe it</option><option value="partner">Partner owes it</option>
          </Select>
          <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} aria-label="Due date" />
          <button className="btn" disabled={busy}>Add</button>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}

function PartnerDialog({ partner, onClose, onSaved }: { partner?: WithId<Partner>; onClose(): void; onSaved?(id: string): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [name, setName] = useState(partner?.name ?? "");
  const [type, setType] = useState<Partner["type"]>(partner?.type ?? "collaborator");
  const [contactName, setContactName] = useState(partner?.contactName ?? "");
  const [contactEmail, setContactEmail] = useState(partner?.contactEmail ?? "");
  const [notes, setNotes] = useState(partner?.notes ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailError = !contactEmail.trim() || /^\S+@\S+\.\S+$/.test(contactEmail.trim()) ? null : "That doesn't look like an email address";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!name.trim() || emailError) return;
    setBusy(true);
    setError(null);
    const input = { name: name.trim(), type, contactName: contactName.trim(), contactEmail: contactEmail.trim(), notes: notes.trim() };
    try {
      if (partner) await updatePartner(businessId, user.uid, partner.id, input);
      else onSaved?.(await createPartner(businessId, user.uid, input));
      onClose();
    } catch (err) { setError(explain(err, "Couldn't save. Try again.")); setBusy(false); }
  }

  return (
    <Dialog title={partner ? "Edit partner" : "New partner"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Name" error={show && !name.trim() ? "Give them a name" : null}><input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus /></Field>
          <Field label="Type">
            <Select value={type} onChange={(e) => setType(e.target.value as Partner["type"])}>{PARTNER_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select>
          </Field>
          <Field label="Contact person" hint="Optional"><input value={contactName} onChange={(e) => setContactName(e.target.value)} maxLength={200} /></Field>
          <Field label="Contact email" hint="Optional" error={show ? emailError : null}><input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} maxLength={200} /></Field>
        </div>
        <Field label="Notes" hint="Optional"><textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}

function AgreementDialog({ partnerId, agreement, onClose }: { partnerId: string; agreement?: WithId<Partnership>; onClose(): void }) {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const [title, setTitle] = useState(agreement?.title ?? "");
  const [status, setStatus] = useState<Partnership["status"]>(agreement?.status ?? "active");
  const [startsOn, setStartsOn] = useState(agreement?.startsOn ?? "");
  const [endsOn, setEndsOn] = useState(agreement?.endsOn ?? "");
  const [value, setValue] = useState(agreement?.value !== undefined ? moneyInput(agreement.value) : "");
  const [terms, setTerms] = useState(agreement?.terms ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = value.trim() === "" ? undefined : parseMoney(value);
  const errors = {
    title: title.trim() ? null : "Give the agreement a name",
    value: amount === null ? "Enter an amount like 250.00" : null,
    dates: startsOn && endsOn && endsOn < startsOn ? "The end date is before the start date" : null,
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (errors.title || errors.value || errors.dates) return;
    setBusy(true);
    setError(null);
    try {
      await saveAgreement(businessId, user.uid, business.currency, partnerId, agreement?.id ?? null,
        { title: title.trim(), status, terms: terms.trim(), value: amount ?? undefined, startsOn, endsOn });
      onClose();
    } catch (err) { setError(explain(err, "Couldn't save. Try again.")); setBusy(false); }
  }

  return (
    <Dialog title={agreement ? "Edit agreement" : "New agreement"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <Field label="What is it?" error={show ? errors.title : null}><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Holiday market sponsorship" autoFocus /></Field>
        <div className="form-grid">
          <Field label="Status">
            <Select value={status} onChange={(e) => setStatus(e.target.value as Partnership["status"])}>{PARTNERSHIP_STATUSES.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
          </Field>
          <Field label="Worth" hint="Optional" error={show ? errors.value : null}><input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" /></Field>
          <Field label="Starts" hint="Optional"><input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></Field>
          <Field label="Ends" hint="Optional" error={show ? errors.dates : null}><input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} /></Field>
        </div>
        <Field label="Terms" hint="Optional. What each side agreed to."><textarea rows={3} value={terms} onChange={(e) => setTerms(e.target.value)} maxLength={4000} /></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
