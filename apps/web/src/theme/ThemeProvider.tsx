import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { useAuth } from "../auth/AuthProvider";

export type ThemePref = "system" | "light" | "dark";
const KEY = "sbm-theme";
const isPref = (v: unknown): v is ThemePref => v === "system" || v === "light" || v === "dark";

type ThemeState = { pref: ThemePref; resolved: "light" | "dark"; setPref(p: ThemePref): void };
const Ctx = createContext<ThemeState | null>(null);

function readLocal(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return isPref(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [pref, setPrefState] = useState<ThemePref>(readLocal);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);

  // Follow the device while the preference is "system".
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // The saved profile wins over this device's local copy, so the choice follows the person.
  useEffect(() => {
    if (!user) return;
    let current = true;
    getDoc(doc(db, "users", user.uid)).then((snap) => {
      const saved = snap.get("preferences.theme");
      if (current && isPref(saved)) {
        setPrefState(saved);
        localStorage.setItem(KEY, saved);
      }
    }).catch(() => { /* keep the local preference */ });
    return () => { current = false; };
  }, [user]);

  const resolved = pref === "system" ? (systemDark ? "dark" : "light") : pref;
  useEffect(() => { document.documentElement.dataset.theme = resolved; }, [resolved]);

  const setPref = useCallback((p: ThemePref) => {
    setPrefState(p);
    localStorage.setItem(KEY, p);
    if (user) {
      setDoc(doc(db, "users", user.uid), { preferences: { theme: p } }, { merge: true }).catch(() => { /* local copy still applies */ });
    }
  }, [user]);

  const value = useMemo(() => ({ pref, resolved, setPref }), [pref, resolved, setPref]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme must be used inside ThemeProvider");
  return v;
}
