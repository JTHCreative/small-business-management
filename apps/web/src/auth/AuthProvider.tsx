import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  GoogleAuthProvider, onAuthStateChanged, sendPasswordResetEmail, signInWithCredential, signInWithEmailAndPassword, signInWithPopup, signOut as fbSignOut, type User,
} from "firebase/auth";
import { auth } from "../lib/firebase";
import { androidGoogleSignIn, isAndroidApp } from "../lib/android";
import { desktopGoogleSignIn, isDesktop } from "../lib/desktop";

type AuthState = {
  /** undefined while the saved session is being restored. */
  user: User | null | undefined;
  signIn(email: string, password: string): Promise<void>;
  /** Opens Google's sign-in window. A Google account the project has not seen gets a new, empty account. */
  signInWithGoogle(): Promise<void>;
  signOut(): Promise<void>;
  /** Email a reset link. Resolves whether or not the address has an account, so it cannot be used to find out who does. */
  resetPassword(email: string): Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  const value = useMemo<AuthState>(() => ({
    user,
    signIn: async (email, password) => { await signInWithEmailAndPassword(auth, email, password); },
    signInWithGoogle: async () => {
      if (isDesktop) {
        // Google refuses sign-ins inside a program's window, so the Windows program
        // signs in through the person's browser and hands Google's tokens back.
        const { idToken, accessToken } = await desktopGoogleSignIn();
        await signInWithCredential(auth, GoogleAuthProvider.credential(idToken, accessToken));
        return;
      }
      if (isAndroidApp) {
        // Google refuses it there too, so the phone's own account picker is used.
        await signInWithCredential(auth, GoogleAuthProvider.credential(await androidGoogleSignIn()));
        return;
      }
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      await signInWithPopup(auth, provider);
    },
    signOut: () => fbSignOut(auth),
    resetPassword: async (email) => {
      try { await sendPasswordResetEmail(auth, email); }
      catch (e) { if ((e as { code?: string }).code !== "auth/user-not-found") throw e; }
    },
  }), [user]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}

/** The signed-in user. Only call beneath the signed-in part of the tree. */
export function useUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error("useUser called while signed out");
  return user;
}
