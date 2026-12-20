import { useEffect, useState, type FormEvent } from "react";
import { useAuth, useUser } from "../auth/AuthProvider";
import { CURRENCIES, createBusiness } from "../data/business";
import { Field, explain } from "../ui/bits";
import { Select } from "../ui/Select";

function timezones(): string[] {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return all.includes(here) ? all : [here, ...all];
}

/** Shown to a signed-in person who belongs to no business yet. */
export function CreateBusiness() {
  const user = useUser();
  const { signOut } = useAuth();
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState<string>("USD");
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [assistantName, setAssistantName] = useState("");
  const [show, setShow] = useState(false);
  const [state, setState] = useState<"form" | "saving" | "waiting" | "slow">("form");
  const [error, setError] = useState<string | null>(null);

  // Once created, the server lists the business for this person and the app opens by
  // itself. If that hasn't happened after a while, say so instead of spinning forever.
  useEffect(() => {
    if (state !== "waiting") return;
    const t = setTimeout(() => setState("slow"), 20_000);
    return () => clearTimeout(t);
  }, [state]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShow(true);
    if (!name.trim()) return;
    setState("saving");
    setError(null);
    try {
      await createBusiness(user.uid, { name: user.displayName, email: user.email }, { name: name.trim(), currency, timezone, assistantName: assistantName.trim() });
      setState("waiting");
    } catch (err) {
      setError(explain(err, "Couldn't create the business. Try again."));
      setState("form");
    }
  }

  if (state === "waiting" || state === "slow") {
    return (
      <main className="fullpage">
        <h1>Setting up {name.trim()}…</h1>
        {state === "slow"
          ? <p role="alert">This is taking longer than it should. Reload the page; if you still see this, the app's server functions may not be running.</p>
          : <p className="muted">This takes a few seconds.</p>}
      </main>
    );
  }

  return (
    <main className="signin">
      <form className="signin-card" onSubmit={submit} noValidate>
        <h1>Set up your business</h1>
        <p className="muted">You'll be its owner. You can change these later.</p>
        <Field label="Business name" error={show && !name.trim() ? "Give your business a name" : null}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} autoFocus />
        </Field>
        <Field label="Currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}</Select>
        </Field>
        <Field label="Time zone" hint="Decides which day a sale counts towards.">
          <Select value={timezone} onChange={(e) => setTimezone(e.target.value)}>{timezones().map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}</Select>
        </Field>
        <Field label="Assistant's name" hint="Optional. What to call your built-in assistant.">
          <input value={assistantName} onChange={(e) => setAssistantName(e.target.value)} maxLength={40} placeholder="Luna" />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={state === "saving"}>{state === "saving" ? "Creating…" : "Create business"}</button>
        <button type="button" className="linklike" onClick={() => signOut()}>Sign out</button>
      </form>
    </main>
  );
}
