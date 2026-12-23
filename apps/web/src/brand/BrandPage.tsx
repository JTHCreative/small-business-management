import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSessionState } from "../lib/useSessionState";
import { ChevronRight, FileText, Film, Plus, Trash2, Upload } from "lucide-react";
import type { Brand } from "@sbm/schema";
import { useUser } from "../auth/AuthProvider";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { parseTags } from "../data/clients";
import type { WithId } from "../data/common";
import { useDownloadUrl } from "../data/files";
import { formatSize, parseHex, removeAsset, saveBrand, updateAsset, uploadAsset, useBrand, useMedia, type Asset } from "../data/media";
import { Field, Filters, PageData, explain } from "../ui/bits";
import { Dialog } from "../ui/Dialog";

type Kind = "all" | Asset["type"];
const KINDS: { value: Kind; label: string }[] = [
  { value: "all", label: "All" }, { value: "image", label: "Images" }, { value: "video", label: "Video" }, { value: "document", label: "Documents" },
];

export function BrandPage() {
  const { businessId, role } = useBusiness();
  const brand = useBrand(businessId);
  const canEdit = hasRole(role, "staff");
  return (
    <section className="page page-wide">
      <h1>Brand &amp; Media</h1>
      <PageData state={brand.status === "ready" ? { status: "ready" as const, data: { brand: brand.data } } : brand}>
        {({ brand: b }) => <BrandCard brand={b} canEdit={canEdit} />}
      </PageData>
      <Library canEdit={canEdit} />
    </section>
  );
}

type Section = "colors" | "fonts" | "voice";

/**
 * The brand guide, in three sections that open and close: colours, fonts and
 * voice. Each shows a short preview while closed and has its own Edit, and
 * which ones are open is remembered for the session.
 */
function BrandCard({ brand, canEdit }: { brand: WithId<Brand> | null; canEdit: boolean }) {
  const { businessId } = useBusiness();
  const [editing, setEditing] = useState<Section | "all" | null>(null);
  const [open, setOpen] = useSessionState<Section[]>(`sbm.brand.open.${businessId}`, ["colors"]);
  const colors = Object.entries(brand?.colors ?? {});
  const fonts = Object.entries(brand?.fonts ?? {});
  const voice = brand?.voice ?? "";
  const empty = colors.length === 0 && fonts.length === 0 && !voice;
  const toggle = (s: Section, isOpen: boolean) => setOpen((cur) => (isOpen ? [...new Set([...cur, s])] : cur.filter((x) => x !== s)));

  const section = (id: Section, title: string, preview: ReactNode, body: ReactNode, count?: number) => (
    <details className="brand-section" open={open.includes(id)} onToggle={(e) => toggle(id, (e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <ChevronRight size={16} aria-hidden className="brand-chevron" />
        <span className="brand-section-title">{title}{count !== undefined && <span className="muted"> ({count})</span>}</span>
        <span className="brand-preview">{preview}</span>
        {canEdit && <button type="button" className="btn btn-sm" onClick={(e) => { e.preventDefault(); setEditing(id); }}>Edit</button>}
      </summary>
      <div className="brand-section-body">{body}</div>
    </details>
  );

  return (
    <div className="card brand-card">
      <div className="card-head">
        <h2>Brand guide</h2>
        {canEdit && empty && <button className="btn btn-sm" onClick={() => setEditing("all")}>Set up</button>}
      </div>
      {empty ? <p className="muted">Record your colours, fonts and voice so everyone uses the same ones.</p> : (
        <div className="brand-sections">
          {section("colors", "Colours",
            colors.length ? colors.slice(0, 8).map(([name, hex]) => <span key={name} className="swatch-dot" style={{ background: hex }} title={`${name} ${hex}`} />) : <span className="muted small">None yet</span>,
            colors.length === 0 ? <p className="muted">No colours yet.</p> : (
              <div className="swatches">
                {colors.map(([name, hex]) => (
                  <div key={name} className="swatch">
                    <span className="swatch-chip" style={{ background: hex }} />
                    <span className="swatch-name">{name}</span>
                    <span className="row-sub num">{hex}</span>
                  </div>
                ))}
              </div>
            ), colors.length)}
          {section("fonts", "Fonts",
            fonts.length ? <span className="muted small">{fonts.map(([, family]) => family).join(" · ")}</span> : <span className="muted small">None yet</span>,
            fonts.length === 0 ? <p className="muted">No fonts yet.</p> : (
              <dl className="facts brand-fonts">
                {fonts.map(([use, family]) => (
                  <div key={use}><dt>{use}</dt><dd style={{ fontFamily: `"${family}", var(--font-body)` }}>{family}</dd></div>
                ))}
              </dl>
            ), fonts.length)}
          {section("voice", "Voice",
            voice ? <span className="muted small brand-voice-line">{voice.split("\n")[0]}</span> : <span className="muted small">Not written yet</span>,
            voice ? <p className="prewrap">{voice}</p> : <p className="muted">How your brand sounds: words you use, words you don't, the feeling you're after.</p>)}
        </div>
      )}
      {editing && <BrandDialog brand={brand} only={editing === "all" ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** Edit the brand guide, or (with `only`) just one of its sections; the others are kept as they are. */
function BrandDialog({ brand, only, onClose }: { brand: WithId<Brand> | null; only?: Section; onClose(): void }) {
  const showing = (s: Section) => !only || only === s;
  const user = useUser();
  const { businessId } = useBusiness();
  const [colors, setColors] = useState(() => Object.entries(brand?.colors ?? {}).map(([name, hex], i) => ({ key: i, name, hex })));
  const [fonts, setFonts] = useState(() => Object.entries(brand?.fonts ?? {}).map(([use, family]) => `${use}: ${family}`).join("\n"));
  const [voice, setVoice] = useState(brand?.voice ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const next = useRef(colors.length);
  const patch = (key: number, change: object) => setColors((cs) => cs.map((c) => (c.key === key ? { ...c, ...change } : c)));
  const filled = colors.filter((c) => c.name.trim() || c.hex.trim());
  const bad = filled.filter((c) => !c.name.trim() || !parseHex(c.hex));
  const names = filled.map((c) => c.name.trim().toLowerCase());
  const duplicate = names.some((n, i) => names.indexOf(n) !== i);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (bad.length > 0 || duplicate) return;
    setBusy(true);
    setError(null);
    const fontMap: Record<string, string> = {};
    for (const line of fonts.split("\n")) {
      const [use, ...rest] = line.split(":");
      if (use.trim() && rest.join(":").trim()) fontMap[use.trim().slice(0, 40)] = rest.join(":").trim().slice(0, 100);
    }
    try {
      await saveBrand(businessId, user.uid, { colors: Object.fromEntries(filled.map((c) => [c.name.trim(), parseHex(c.hex)!])), fonts: fontMap, voice: voice.trim() });
      onClose();
    } catch (err) { setError(explain(err, "Couldn't save. Try again.")); setBusy(false); }
  }

  return (
    <Dialog title={only === "colors" ? "Brand colours" : only === "fonts" ? "Brand fonts" : only === "voice" ? "Brand voice" : "Brand guide"} onClose={onClose}>
      <form className="form" onSubmit={submit} noValidate>
        {showing("colors") && <div className="form">
          <p className="eyebrow">Colours</p>
          {colors.map((c) => (
            <div className="color-row" key={c.key}>
              <span className="swatch-chip" style={{ background: parseHex(c.hex) ?? "transparent" }} />
              <input value={c.name} onChange={(e) => patch(c.key, { name: e.target.value })} placeholder="Name, e.g. accent" aria-label="Colour name" maxLength={40} />
              <input value={c.hex} onChange={(e) => patch(c.key, { hex: e.target.value })} placeholder="#bf5249" aria-label="Hex value" maxLength={7} className="num" />
              <button type="button" className="icon-btn" aria-label={`Remove ${c.name || "colour"}`} onClick={() => setColors((cs) => cs.filter((x) => x.key !== c.key))}><Trash2 size={16} aria-hidden /></button>
            </div>
          ))}
          <button type="button" className="btn btn-sm" onClick={() => setColors((cs) => [...cs, { key: next.current++, name: "", hex: "" }])}><Plus size={14} aria-hidden /> Add a colour</button>
          {show && bad.length > 0 && <p className="form-error" role="alert">Each colour needs a name and a hex value like #bf5249.</p>}
          {show && duplicate && <p className="form-error" role="alert">Two colours have the same name.</p>}
        </div>}
        {showing("fonts") && <Field label="Fonts" hint="One per line, e.g. Headings: EB Garamond"><textarea rows={4} value={fonts} onChange={(e) => setFonts(e.target.value)} maxLength={600} autoFocus={only === "fonts"} /></Field>}
        {showing("voice") && <Field label="Voice" hint="How your brand sounds."><textarea rows={only === "voice" ? 8 : 3} value={voice} onChange={(e) => setVoice(e.target.value)} maxLength={2000} autoFocus={only === "voice"} /></Field>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}

function Library({ canEdit }: { canEdit: boolean }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const state = useMedia(businessId);
  const [kind, setKind] = useState<Kind>("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<WithId<Asset> | null>(null);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const view = useMemo(() => {
    if (state.status !== "ready") return state;
    const term = search.trim().toLowerCase();
    const all = state.data.filter((a) => !a.deletedAt);
    const items = all.filter((a) => (kind === "all" || a.type === kind) && (!term || `${a.name ?? ""} ${(a.tags ?? []).join(" ")}`.toLowerCase().includes(term)));
    return { status: "ready" as const, data: { items, total: all.length } };
  }, [state, kind, search]);

  // Keep the open file's details in step if someone else edits it.
  useEffect(() => {
    if (open && state.status === "ready") setOpen(state.data.find((a) => a.id === open.id && !a.deletedAt) ?? null);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  async function upload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const list = [...files].slice(0, 20);
    setProblems(files.length > 20 ? ["Only the first 20 files were uploaded. Add the rest in another batch."] : []);
    setUploading({ done: 0, total: list.length });
    for (const [i, file] of list.entries()) {
      try { await uploadAsset(businessId, user.uid, file); }
      catch (err) { setProblems((p) => [...p, `${file.name}: ${explain(err, "couldn't be uploaded.")}`]); }
      setUploading({ done: i + 1, total: list.length });
    }
    setUploading(null);
    if (input.current) input.current.value = "";
  }

  return (
    <>
      <div className="page-head ledger-head">
        <h2>Media library</h2>
        <div className="spacer" />
        {canEdit && (
          <>
            <input ref={input} type="file" multiple hidden accept="image/*,video/mp4,video/quicktime,video/webm,.pdf,.doc,.docx,.txt,.csv,.xls,.xlsx" onChange={(e) => upload(e.target.files)} />
            <button className="btn btn-primary" disabled={Boolean(uploading)} onClick={() => input.current?.click()}>
              <Upload size={16} aria-hidden /> {uploading ? `Uploading ${uploading.done + 1 > uploading.total ? uploading.total : uploading.done + 1} of ${uploading.total}…` : "Upload"}
            </button>
          </>
        )}
      </div>
      {problems.length > 0 && <div className="notice" role="alert"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
      <div className="filter-bar">
        <Filters<Kind> label="Kind" value={kind} options={KINDS} onChange={setKind} />
        <label className="search"><input type="search" placeholder="Search by name or tag" aria-label="Search media" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      </div>
      <PageData state={view}>
        {({ items, total }) => items.length === 0 ? (
          <div className="card empty"><p>{total === 0 ? "Nothing in your library yet. Upload logos, product photos and brand files." : "Nothing matches."}</p></div>
        ) : (
          <div className="media-grid">
            {items.map((a) => <Tile key={a.id} asset={a} onOpen={() => setOpen(a)} />)}
          </div>
        )}
      </PageData>
      {open && <AssetDialog asset={open} canEdit={canEdit} onClose={() => setOpen(null)} />}
    </>
  );
}

function Tile({ asset, onOpen }: { asset: WithId<Asset>; onOpen(): void }) {
  const url = useDownloadUrl(asset.type === "image" ? asset.storagePath : undefined);
  return (
    <button className="media-tile" onClick={onOpen} title={asset.name}>
      <span className="media-thumb">
        {asset.type === "image" ? (url ? <img src={url} alt="" loading="lazy" /> : null) : asset.type === "video" ? <Film size={28} aria-hidden /> : <FileText size={28} aria-hidden />}
      </span>
      <span className="media-name">{asset.name || "Untitled"}</span>
    </button>
  );
}

function AssetDialog({ asset, canEdit, onClose }: { asset: WithId<Asset>; canEdit: boolean; onClose(): void }) {
  const user = useUser();
  const { businessId } = useBusiness();
  const url = useDownloadUrl(asset.storagePath);
  const [name, setName] = useState(asset.name ?? "");
  const [tags, setTags] = useState((asset.tags ?? []).join(", "));
  const [rights, setRights] = useState(asset.usageRights ?? "");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await action(); onClose(); } catch (err) { setError(explain(err, "Couldn't save. Try again.")); setBusy(false); }
  }

  return (
    <Dialog title={confirming ? "Remove this file?" : asset.name || "File"} onClose={onClose}>
      {confirming ? (
        <>
          <p>“{asset.name}” will be taken out of your library.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="dialog-actions">
            <button className="btn" onClick={() => setConfirming(false)} disabled={busy}>Keep it</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => removeAsset(businessId, user.uid, asset.id))}>{busy ? "Removing…" : "Remove file"}</button>
          </div>
        </>
      ) : (
        <form className="form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void run(() => updateAsset(businessId, user.uid, asset.id, { name: name.trim(), tags: parseTags(tags), usageRights: rights.trim() })); }}>
          <div className="media-preview">
            {asset.type === "image" && url && <img src={url} alt={asset.name ?? ""} />}
            {asset.type === "video" && url && <video src={url} controls />}
            {asset.type === "document" && <FileText size={48} aria-hidden />}
          </div>
          <p className="row-sub">{[asset.contentType, formatSize(asset.size)].filter(Boolean).join(" · ")} {url && <>· <a href={url} target="_blank" rel="noreferrer">Open original</a></>}</p>
          {canEdit ? (
            <>
              <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required /></Field>
              <Field label="Tags" hint="Separate with commas, e.g. logo, holiday"><input value={tags} onChange={(e) => setTags(e.target.value)} maxLength={300} /></Field>
              <Field label="Usage rights" hint="Optional. Who made it and where you may use it."><input value={rights} onChange={(e) => setRights(e.target.value)} maxLength={300} /></Field>
            </>
          ) : (
            <>
              {(asset.tags ?? []).length > 0 && <div className="chip-row">{asset.tags!.map((t) => <span key={t} className="tag tag-lg">{t}</span>)}</div>}
              {asset.usageRights && <p>{asset.usageRights}</p>}
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          {canEdit && (
            <div className="dialog-actions">
              <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy}>Remove</button>
              <div className="spacer" />
              <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
            </div>
          )}
        </form>
      )}
    </Dialog>
  );
}
