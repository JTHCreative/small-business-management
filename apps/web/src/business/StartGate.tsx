import { useCallback, useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { sendEmailVerification } from "firebase/auth";
import { useAuth, useUser } from "../auth/AuthProvider";
import { db } from "../lib/firebase";
import { CreateBusiness } from "./CreateBusiness";

type Gate = "checking" | "allowed" | "unconfirmed" | "not-listed" | "error";

/**
 * Shown to a signed-in person who belongs to no business yet. Only addresses on
 * the guest list (allowedEmails), confirmed by their owner, may set one up; the
 * security rules enforce the same thing, this screen only explains it.
 */
export function StartGate() {
  const user = useUser();
  const { signOut } = useAuth();
  const [gate, setGate] = useState<Gate>("checking");
  const [verified, setVerified] = useState(user.emailVerified);
  const [note, setNote] = useState<string | null>(null);
  const email = (user.email ?? "").toLowerCase();

  const check = useCallback(async (isVerified: boolean) => {
    if (!email) { setGate("not-listed"); return; }
    try {
      const listed = (await getDoc(doc(db, "allowedEmails", email))).exists();
      setGate(!listed ? "not-listed" : isVerified ? "allowed" : "unconfirmed");
    } catch {
      setGate("error");
    }
  }, [email]);

  useEffect(() => { void check(verified); }, [check, verified]);

  async function sendLink() {
    setNote(null);
    try {
      await sendEmailVerification(user);
      setNote(`A confirmation link is on its way to ${user.email}. Open it, then come back and press "I've confirmed it".`);
    } catch (e) {
      setNote(/too-many-requests/.test((e as { code?: string }).code ?? "")
        ? "A link was sent a moment ago. Check your inbox, or wait a minute and try again."
        : "Couldn't send the link. Try again in a moment.");
    }
  }

  async function confirmed() {
    setNote(null);
    await user.reload();
    if (!user.emailVerified) { setNote("That address isn't confirmed yet. Open the link in the email first."); return; }
    await user.getIdToken(true); // so the database sees the confirmed address straight away
    setVerified(true);
  }

  if (gate === "allowed") return <CreateBusiness />;

  return (
    <main className="fullpage">
      {gate === "checking" && <h1>Loading…</h1>}
      {gate === "error" && (
        <>
          <h1>Couldn't load your account</h1>
          <p className="muted">Check your connection and reload the page.</p>
        </>
      )}
      {gate === "not-listed" && (
        <>
          <h1>This app is invite-only for now</h1>
          <p className="muted">
            You're signed in as {user.email ?? "an account without an email address"}, but that address hasn't been
            invited. If you were expecting access, ask the business owner to add you.
          </p>
        </>
      )}
      {gate === "unconfirmed" && (
        <>
          <h1>Confirm your email address</h1>
          <p className="muted">Before you set up a business, confirm that {user.email} is yours.</p>
          <div className="chip-row" style={{ justifyContent: "center" }}>
            <button className="btn btn-primary" onClick={sendLink}>Send me a link</button>
            <button className="btn" onClick={confirmed}>I've confirmed it</button>
          </div>
          {note && <p className="muted small" role="status">{note}</p>}
        </>
      )}
      {gate !== "checking" && <button className="btn" onClick={() => signOut()}>Sign out</button>}
    </main>
  );
}
