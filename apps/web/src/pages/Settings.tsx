import { Monitor, Moon, Sun } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ASSISTANT_DEFAULT_MONTHLY_LIMIT, estimateAssistantCostCents } from "@sbm/schema";
import { useAuth, useUser } from "../auth/AuthProvider";
import { hasRole } from "../business/BusinessProvider";
import { setMonthlyLimit, useUsage } from "../data/assistant";
import { money, monthKey } from "../lib/format";
import { parseCount } from "../lib/money";
import { explain } from "../ui/bits";
import { useBusiness } from "../business/BusinessProvider";
import { useTheme, type FontChoice, type PaletteChoice, type ThemePref } from "../theme/ThemeProvider";
import { titleCase } from "../lib/format";
import { Select } from "../ui/Select";

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "system", label: "Match device", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

const FONT_CHOICES: { value: FontChoice; label: string; note: string; heading: string; figures: string }[] = [
  { value: "storybook", label: "Storybook", note: "Garamond headings, Inter text and figures", heading: "var(--font-serif)", figures: "var(--font-sans)" },
  { value: "modern", label: "Modern", note: "Inter throughout", heading: "var(--font-sans)", figures: "var(--font-sans)" },
  { value: "classic", label: "Classic", note: "Garamond with Inter figures", heading: "var(--font-serif)", figures: "var(--font-sans)" },
  { value: "friendly", label: "Friendly", note: "DM Sans throughout", heading: "var(--font-friendly)", figures: "var(--font-friendly)" },
];

/** Swatches are the light side of each theme, fixed so every choice previews as itself. */
const PALETTE_CHOICES: { value: PaletteChoice; label: string; note: string; swatch: [string, string, string] }[] = [
  { value: "classic", label: "Classic", note: "Cream, ink and balloon red", swatch: ["#f9f9f7", "#3a3532", "#bf5249"] },
  { value: "clean", label: "Clean", note: "White and charcoal", swatch: ["#ffffff", "#222326", "#3a3c41"] },
  { value: "forest", label: "Forest", note: "Deep green with gold", swatch: ["#f6f7f2", "#23302a", "#2f5d44"] },
  { value: "ocean", label: "Ocean", note: "Deep blue and slate", swatch: ["#f5f7fa", "#1f2a37", "#1d4e89"] },
  { value: "fireplace", label: "Fireplace", note: "Charcoal and ember red", swatch: ["#f7f5f3", "#222326", "#a3271f"] },
];

export function Settings() {
  const user = useUser();
  const { signOut } = useAuth();
  const { pref, setPref, font, setFont, palette, setPalette } = useTheme();
  const { businessId, role, memberships, switchBusiness } = useBusiness();

  return (
    <section className="page">
      <h1>Settings</h1>

      <div className="card">
        <h2>Appearance</h2>
        <div className="segmented" role="radiogroup" aria-label="Theme">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <button key={value} role="radio" aria-checked={pref === value} className={pref === value ? "on" : ""} onClick={() => setPref(value)}>
              <Icon size={16} aria-hidden /> {label}
            </button>
          ))}
        </div>
        <h2>Font</h2>
        <div className="font-options" role="radiogroup" aria-label="Font">
          {FONT_CHOICES.map((f) => (
            <button key={f.value} type="button" role="radio" aria-checked={font === f.value} className={`font-option${font === f.value ? " on" : ""}`} onClick={() => setFont(f.value)}>
              <span className="sample" style={{ fontFamily: f.heading }}>{f.label}</span>
              <span className="sample-fig" style={{ fontFamily: f.figures }}>$1,372.92 · 30 orders</span>
              <small>{f.note}</small>
            </button>
          ))}
        </div>
        <h2>Colour theme</h2>
        <div className="font-options" role="radiogroup" aria-label="Colour theme">
          {PALETTE_CHOICES.map((p) => (
            <button key={p.value} type="button" role="radio" aria-checked={palette === p.value} className={`font-option palette-option${palette === p.value ? " on" : ""}`} onClick={() => setPalette(p.value)}>
              <span className="swatches" aria-hidden>
                {p.swatch.map((c) => <span key={c} style={{ background: c }} />)}
              </span>
              <span className="sample">{p.label}</span>
              <small>{p.note}</small>
            </button>
          ))}
        </div>
        <p className="muted small">Each colour theme has a light and a dark side, which follow the light/dark switch.</p>
        <p className="muted small">Saved to your account, so it follows you to your other devices.</p>
      </div>

      <div className="card">
        <h2>Business</h2>
        {memberships.length > 1 ? (
          <label className="field">
            <span>Current business</span>
            <Select value={businessId} onChange={(e) => switchBusiness(e.target.value)}>
              {memberships.map((m) => <option key={m.businessId} value={m.businessId}>{m.businessName}</option>)}
            </Select>
          </label>
        ) : (
          <p>{memberships[0]?.businessName}</p>
        )}
        <p className="muted small">Your role: {titleCase(role)}</p>
      </div>

      {hasRole(role, "owner") && <AssistantCard />}

      <div className="card">
        <h2>Account</h2>
        <p>{user.displayName || user.email}</p>
        {user.displayName && <p className="muted small">{user.email}</p>}
        <button className="btn" onClick={() => signOut()}>Sign out</button>
      </div>
    </section>
  );
}

function AssistantCard() {
  const user = useUser();
  const { businessId, business } = useBusiness();
  const name = business.assistant?.name || "The assistant";
  const usage = useUsage(businessId, monthKey());
  const saved = business.assistant?.monthlyQuestionLimit ?? ASSISTANT_DEFAULT_MONTHLY_LIMIT;
  const [value, setValue] = useState(String(saved));
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);
  const u = usage.status === "ready" ? usage.data : null;
  const asked = u?.questions ?? 0;
  const parsed = parseCount(value);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (parsed === null || parsed > 100000) { setError("Enter a whole number, 0 to 100,000."); return; }
    setState("saving");
    setError(null);
    try { await setMonthlyLimit(businessId, user.uid, parsed); setState("saved"); }
    catch (err) { setError(explain(err, "Couldn't save. Try again.")); setState("idle"); }
  }

  return (
    <div className="card">
      <h2>{name}</h2>
      <dl className="facts">
        <div><dt>Questions this month</dt><dd className="num">{usage.status === "loading" ? "…" : asked}</dd></div>
        <div><dt>Estimated cost</dt><dd className="num">{u ? money(estimateAssistantCostCents(u), "USD") : money(0, "USD")}</dd></div>
      </dl>
      <p className="muted small">The cost is an estimate from the amount of text read and written, at published prices. Your Anthropic account shows the real charge.</p>
      <form className="inline-form" onSubmit={submit}>
        <label className="field"><span>Monthly question limit</span>
          <input inputMode="numeric" value={value} onChange={(e) => { setValue(e.target.value); setState("idle"); setError(null); }} />
        </label>
        <button className="btn" disabled={state === "saving" || parsed === saved}>{state === "saving" ? "Saving…" : "Save limit"}</button>
        {state === "saved" && <span className="muted small" role="status">Saved</span>}
      </form>
      <p className="muted small">Once the limit is reached, {name} stops answering until next month. Set it to 0 to switch {name} off.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
