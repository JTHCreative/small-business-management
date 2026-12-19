import { useState } from "react";
import { GoogleAuthProvider, signInWithPopup } from "firebase/auth";
import { auth } from "../lib/firebase";
import { desktopCallbackUrl, readDesktopRequest } from "../lib/desktop";
import { friendlyGoogle, GoogleMark } from "./SignIn";

/**
 * Opened in the person's own browser by the Windows program (apps/desktop),
 * because Google won't sign anyone in inside a program's built-in window.
 * Signs in with Google here, then hands Google's tokens back to the program,
 * which is listening on this computer only.
 */
export function DesktopSignIn() {
  const [request] = useState(() => readDesktopRequest(location.search));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!request) {
    return (
      <main className="signin">
        <div className="signin-card">
          <h1>Sign-in link expired</h1>
          <p className="muted">Go back to the program and choose "Continue with Google" again.</p>
        </div>
      </main>
    );
  }

  async function google() {
    setBusy(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const result = await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.idToken) throw Object.assign(new Error("No Google token"), { code: "auth/internal-error" });
      location.replace(desktopCallbackUrl(request!, { idToken: credential.idToken, accessToken: credential.accessToken }));
    } catch (err) {
      setError(friendlyGoogle(err));
      setBusy(false);
    }
  }

  return (
    <main className="signin">
      <div className="signin-card">
        <span className="luna-chip luna-chip-lg"><img src="/luna.svg" alt="" /></span>
        <h1>Sign in to the program</h1>
        <p className="muted">Choose your Google account. You'll then go straight back to Small Business Management.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button type="button" className="btn btn-google" onClick={google} disabled={busy}>
          <GoogleMark />
          {busy ? "Signing in…" : "Continue with Google"}
        </button>
        <button type="button" className="linklike" style={{ justifySelf: "center" }} disabled={busy}
          onClick={() => location.replace(desktopCallbackUrl(request, { error: "cancelled" }))}>
          Cancel
        </button>
      </div>
    </main>
  );
}
