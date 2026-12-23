import { useMemo, useState, type FormEvent } from "react";
import { AlertTriangle, CircleAlert, FileText, Plus } from "lucide-react";
import { LEGAL_TYPES, type LegalDoc } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import type { WithId } from "../data/common";
import { uploadProblem, useDownloadUrl } from "../data/files";
import { DEFAULT_REMINDER_DAYS, deleteLegalDoc, legalState, saveLegalDoc, sortLegal, useLegalDocs } from "../data/legal";
import { parseDay, relativeDay, shortDate, titleCase } from "../lib/format";
import { parseCount } from "../lib/money";
import { Field, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";
import { Select } from "../ui/Select";

type Doc = WithId<LegalDoc> & { fileName?: string };
const longDate = (day: string) => parseDay(day).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function State({ doc }: { doc: Doc }) {
  const s = legalState(doc);
  if (s === "expired") return <span className="status status-critical"><CircleAlert size={14} aria-hidden /> Expired {relativeDay(doc.expiresOn!)}</span>;
  if (s === "soon") return <span className="status status-warning"><AlertTriangle size={14} aria-hidden /> Expires {relativeDay(doc.expiresOn!)}</span>;
  if (s === "ok") return <span className="row-sub">Expires {shortDate(parseDay(doc.expiresOn!))}, {relativeDay(doc.expiresOn!)}</span>;
  return <span className="row-sub">No expiry</span>;
}

export function LegalPage() {
  const { businessId, role } = useBusiness();
  const state = useLegalDocs(businessId);
  const canEdit = hasRole(role, "owner");
  const [editing, setEditing] = useState<Doc | "new" | null>(null);
  const view = useMemo(() => (state.status === "ready" ? { status: "ready" as const, data: sortLegal(state.data.filter((d) => !d.deletedAt)) as Doc[] } : state), [state]);
  // Types chosen in the chips; none chosen means every type. Several can be on at once.
  const [types, setTypes] = useState<LegalDoc["type"][]>([]);
  const toggleType = (t: LegalDoc["type"]) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  return (
    <section className="page page-wide">
      <div className="page-head">
        <h1>Legal</h1>
        <div className="spacer" />
        {canEdit && <button className="btn btn-primary" onClick={() => setEditing("new")}><Plus size={16} aria-hidden /> Add document</button>}
      </div>
      <p className="lede">Contracts, licences, permits and policies, with the ones needing attention first.</p>
      <PageData state={view}>
        {(all) => {
          const used = LEGAL_TYPES.filter((t) => all.some((d) => d.type === t));
          const on = types.filter((t) => used.includes(t));
          const docs = on.length ? all.filter((d) => on.includes(d.type)) : all;
          return all.length === 0 ? <div className="card empty"><p>No documents yet.{canEdit ? " Add your permits and contracts to get renewal reminders." : ""}</p></div> : (
          <>
          {used.length > 1 && (
            <div className="chip-row" role="group" aria-label="Type">
              <button type="button" className={`chip${on.length === 0 ? " chip-on" : ""}`} aria-pressed={on.length === 0} onClick={() => setTypes([])}>All ({all.length})</button>
              {used.map((t) => (
                <button key={t} type="button" className={`chip${on.includes(t) ? " chip-on" : ""}`} aria-pressed={on.includes(t)} onClick={() => toggleType(t)}>
                  {titleCase(t)} ({all.filter((d) => d.type === t).length})
                </button>
              ))}
            </div>
          )}
          <div className="card table-card">
            <table className="table">
              <thead><tr><th>Document</th><th>Type</th><th>Status</th><th>File</th>{canEdit && <th className="narrow" />}</tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td data-label="Name" className="primary">
                      <span>{d.title}</span>
                      {(d.parties ?? []).length > 0 && <span className="row-sub block">{d.parties!.join(", ")}</span>}
                    </td>
                    <td data-label="Type">{titleCase(d.type)}</td>
                    <td data-label="Status"><State doc={d} /></td>
                    <td data-label="File">{d.storagePath ? <FileLink path={d.storagePath} name={d.fileName} /> : <span className="muted">–</span>}</td>
                    {canEdit && <td data-label="Action" className="narrow right"><button className="btn btn-sm" onClick={() => setEditing(d)}>Edit</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
          );
        }}
      </PageData>
      {!canEdit && <p className="muted small">Only an owner can add or change legal documents.</p>}
      {editing && <LegalDialog doc={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function FileLink({ path, name }: { path: string; name?: string }) {
  const url = useDownloadUrl(path);
  if (!url) return <span className="muted">Loading…</span>;
  return <a href={url} target="_blank" rel="noreferrer" className="file-link"><FileText size={14} aria-hidden /> {name || "Open file"}</a>;
}

function LegalDialog({ doc, onClose }: { doc?: Doc; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const [title, setTitle] = useState(doc?.title ?? "");
  const [type, setType] = useState<LegalDoc["type"]>(doc?.type ?? "contract");
  const [parties, setParties] = useState((doc?.parties ?? []).join(", "));
  const [effectiveOn, setEffective] = useState(doc?.effectiveOn ?? "");
  const [expiresOn, setExpires] = useState(doc?.expiresOn ?? "");
  const [reminder, setReminder] = useState(doc?.reminderDays !== undefined ? String(doc.reminderDays) : "");
  const [file, setFile] = useState<File | null>(null);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const days = reminder.trim() === "" ? undefined : parseCount(reminder);
  const errors = {
    title: title.trim() ? null : "Give the document a name",
    dates: effectiveOn && expiresOn && expiresOn < effectiveOn ? "The expiry date is before the start date" : null,
    reminder: days === null || (days !== undefined && days > 365) ? "A number of days, 0 to 365" : null,
    file: file ? uploadProblem(file, ["image", "document"]) : null,
  };
  const valid = Object.values(errors).every((e) => !e);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await saveLegalDoc(businessId, user.uid, doc?.id ?? null, {
        title: title.trim(), type, parties: parties.split(",").map((p) => p.trim()).filter(Boolean).slice(0, 10),
        effectiveOn, expiresOn, reminderDays: days ?? undefined,
      }, file);
      onClose();
    } catch (err) { setError(explain(err, "Couldn't save. Nothing was changed; try again.")); setBusy(false); }
  }

  if (confirming && doc) {
    return (
      <Dialog title="Delete this document?" onClose={onClose}>
        <p>“{doc.title}” will be removed from your list. This can't be undone.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
          <button className="btn btn-primary" disabled={busy} onClick={async () => {
            setBusy(true);
            try { await deleteLegalDoc(businessId, doc.id); onClose(); } catch (err) { setError(explain(err, "Couldn't delete. Try again.")); setBusy(false); }
          }}>{busy ? "Deleting…" : "Delete document"}</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={doc ? "Edit document" : "Add a document"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        <div className="form-grid">
          <Field label="Name" error={show ? errors.title : null}><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="Seller's permit" autoFocus /></Field>
          <Field label="Type"><Select value={type} onChange={(e) => setType(e.target.value as LegalDoc["type"])}>{LEGAL_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select></Field>
        </div>
        <Field label="Who it's between" hint="Optional. Separate names with commas."><input value={parties} onChange={(e) => setParties(e.target.value)} maxLength={400} /></Field>
        <div className="form-grid">
          <Field label="Starts" hint="Optional"><input type="date" value={effectiveOn} onChange={(e) => setEffective(e.target.value)} /></Field>
          <Field label="Expires" hint="Optional" error={show ? errors.dates : null}><input type="date" value={expiresOn} onChange={(e) => setExpires(e.target.value)} /></Field>
          <Field label="Remind me this many days before" hint={`Optional. ${DEFAULT_REMINDER_DAYS} if left blank.`} error={show ? errors.reminder : null}>
            <input inputMode="numeric" value={reminder} onChange={(e) => setReminder(e.target.value)} />
          </Field>
        </div>
        <Field label={doc?.storagePath ? "Replace the file" : "File"} hint={doc?.storagePath ? `Current: ${doc.fileName ?? "a file is attached"}` : "Optional. A PDF, document or photo, up to 25 MB."} error={errors.file}>
          <input type="file" accept=".pdf,.doc,.docx,.txt,image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {doc && <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy}>Delete</button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}
