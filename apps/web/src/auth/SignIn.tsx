import { useState, type FormEvent } from "react";
import { useAuth } from "./AuthProvider";
import { usingEmulators } from "../lib/firebase";

const SAMPLE = [
  { email: "olive.owner@example.com", label: "Owner" },
  { email: "sid.staff@example.com", label: "Staff" },
  { email: "vera.viewer@example.com", label: "Viewer" },
  { email: "tao.owner@example.com", label: "Other business" },
];
const SAMPLE_PASSWORD = "local-emulator-only";

function friendly(error: unknown): string {
  const code = (error as { code?: string }).code ?? "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(code)) return "That email and password don't match.";
  if (/too-many-requests/.test(code)) return "Too many attempts. Wait a minute and try again.";
  if (/network-request-failed/.test(code)) {
    return usingEmulators ? "Can't reach the sign-in emulator. Start it with: npm run dev" : "Can't reach the sign-in service. Check your connection.";
  }
  return "Sign-in failed. Please try again.";
}

export function SignIn() {
  const { signIn, resetPassword } = useAuth();
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      setError(friendly(err));
      setBusy(false);
    }
  }

  async function forgot() {
    setError(null);
    setNotice(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError("Enter your email address above first."); return; }
    try {
      await resetPassword(email.trim());
      setNotice("If that address has an account, a reset link is on its way.");
    } catch {
      setError("Couldn't send the reset email. Try again in a moment.");
    }
  }

  return (
    <main className="signin">
      <form className="signin-card" onSubmit={submit}>
        <span className="luna-chip luna-chip-lg"><img src="/luna.svg" alt="" /></span>
        <h1>Welcome back</h1>
        <p className="muted">Sign in to see your business.</p>

        <label className="field">
          <span>Email</span>
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="muted small" role="status">{notice}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <button type="button" className="linklike" style={{ justifySelf: "center" }} onClick={forgot} disabled={busy}>Forgot your password?</button>

        {usingEmulators && (
          <div className="signin-samples">
            <p className="muted small">Local sample accounts</p>
            <div className="chip-row">
              {SAMPLE.map((s) => (
                <button key={s.email} type="button" className="chip" onClick={() => { setEmail(s.email); setPassword(SAMPLE_PASSWORD); }}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </main>
  );
}
