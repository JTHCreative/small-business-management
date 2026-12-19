import { useState, type FormEvent } from "react";
import { useAuth } from "./AuthProvider";
import { usingEmulators } from "../lib/firebase";
import { isDesktop } from "../lib/desktop";

const SAMPLE = [
  { email: "olive.owner@example.com", label: "Owner" },
  { email: "sid.staff@example.com", label: "Staff" },
  { email: "vera.viewer@example.com", label: "Viewer" },
  { email: "tao.owner@example.com", label: "Other business" },
  { email: "new.owner@example.com", label: "Invited, no business" },
  { email: "outsider@example.com", label: "Not invited" },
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

/** Null when there is nothing to say (the person closed Google's window themselves). */
export function friendlyGoogle(error: unknown): string | null {
  const code = (error as { code?: string }).code ?? "";
  if (/popup-closed-by-user|cancelled-popup-request|user-cancelled/.test(code)) return null;
  if (/popup-blocked/.test(code)) return "Your browser blocked Google's sign-in window. Allow pop-ups for this site and try again.";
  if (/operation-not-allowed/.test(code)) return "Google sign-in isn't switched on for this app yet.";
  if (/unauthorized-domain/.test(code)) return "Google sign-in isn't allowed from this web address.";
  if (/account-exists-with-different-credential/.test(code)) return "This email already signs in with a password. Use your password instead.";
  if (/network-request-failed/.test(code)) return "Can't reach the sign-in service. Check your connection.";
  return "Google sign-in failed. Please try again.";
}

export function SignIn() {
  const { signIn, signInWithGoogle, resetPassword } = useAuth();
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

  async function google() {
    setBusy(true);
    setError(null);
    setNotice(isDesktop ? "Finish signing in with Google in your browser, then come back here." : null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(friendlyGoogle(err));
      setNotice(null);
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
        <OutpostLogo />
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

        <p className="signin-or muted small"><span>or</span></p>
        <button type="button" className="btn btn-google" onClick={google} disabled={busy}>
          <GoogleMark />
          Continue with Google
        </button>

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

/** Google's "G", drawn inline so no image has to load. */
export function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z" />
      <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}

/** The Outpost logo: dark lettering on the cream theme, the original pale artwork on the dark theme. */
export function OutpostLogo() {
  return (
    <span className="outpost-logo" role="img" aria-label="outpost, small business manager">
      <img className="on-light" src="/outpost-logo-ink.png" alt="" />
      <img className="on-dark" src="/outpost-logo-light.png" alt="" />
    </span>
  );
}
