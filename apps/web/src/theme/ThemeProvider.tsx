import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { FONTS, PALETTES, THEMES, type FontChoice, type PaletteChoice } from "@sbm/schema";
import { matchStatusBar } from "../lib/android";
import { db } from "../lib/firebase";
import { useAuth } from "../auth/AuthProvider";

export type ThemePref = (typeof THEMES)[number];
export type { FontChoice, PaletteChoice };
const THEME_KEY = "sbm-theme";
const FONT_KEY = "sbm-font";
const PALETTE_KEY = "sbm-palette";
const NAV_KEY = "sbm-nav-order";
const isTheme = (v: unknown): v is ThemePref => THEMES.includes(v as ThemePref);
const isFont = (v: unknown): v is FontChoice => FONTS.includes(v as FontChoice);
const isPalette = (v: unknown): v is PaletteChoice => PALETTES.includes(v as PaletteChoice);

type ThemeState = {
  pref: ThemePref; resolved: "light" | "dark"; setPref(p: ThemePref): void;
  font: FontChoice; setFont(f: FontChoice): void;
  palette: PaletteChoice; setPalette(p: PaletteChoice): void;
  /** The person's order for the menu, as page paths. Empty: the usual order. */
  navOrder: string[]; setNavOrder(order: string[]): void;
};
const Ctx = createContext<ThemeState | null>(null);

function readLocal<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return ok(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

const isNavOrder = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 30 && v.every((p) => typeof p === "string" && p.length <= 64);

function readNavOrder(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(NAV_KEY) ?? "[]");
    return isNavOrder(v) ? v : [];
  } catch {
    return [];
  }
}

/** Appearance: light or dark, which typeface, which colour theme and the menu's order. All follow the person between devices. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [pref, setPrefState] = useState<ThemePref>(() => readLocal(THEME_KEY, isTheme, "system"));
  const [font, setFontState] = useState<FontChoice>(() => readLocal(FONT_KEY, isFont, "storybook"));
  const [palette, setPaletteState] = useState<PaletteChoice>(() => readLocal(PALETTE_KEY, isPalette, "classic"));
  const [navOrder, setNavOrderState] = useState<string[]>(readNavOrder);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);

  // Follow the device while the preference is "system".
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // The saved profile wins over this device's local copy, so the choices follow the person.
  useEffect(() => {
    if (!user) return;
    let current = true;
    getDoc(doc(db, "users", user.uid)).then((snap) => {
      if (!current) return;
      const theme = snap.get("preferences.theme");
      const savedFont = snap.get("preferences.font");
      if (isTheme(theme)) { setPrefState(theme); localStorage.setItem(THEME_KEY, theme); }
      if (isFont(savedFont)) { setFontState(savedFont); localStorage.setItem(FONT_KEY, savedFont); }
      const savedPalette = snap.get("preferences.palette");
      if (isPalette(savedPalette)) { setPaletteState(savedPalette); localStorage.setItem(PALETTE_KEY, savedPalette); }
      const savedNav = snap.get("preferences.navOrder");
      if (isNavOrder(savedNav)) { setNavOrderState(savedNav); localStorage.setItem(NAV_KEY, JSON.stringify(savedNav)); }
    }).catch(() => { /* keep the local preferences */ });
    return () => { current = false; };
  }, [user]);

  const resolved = pref === "system" ? (systemDark ? "dark" : "light") : pref;
  useEffect(() => { document.documentElement.dataset.theme = resolved; void matchStatusBar(resolved); }, [resolved]);
  useEffect(() => { document.documentElement.dataset.font = font; }, [font]);
  useEffect(() => { document.documentElement.dataset.palette = palette; }, [palette]);

  const save = useCallback((preferences: { theme?: ThemePref; font?: FontChoice; palette?: PaletteChoice; navOrder?: string[] }) => {
    if (user) setDoc(doc(db, "users", user.uid), { preferences }, { merge: true }).catch(() => { /* the local copy still applies */ });
  }, [user]);

  const setPref = useCallback((p: ThemePref) => { setPrefState(p); localStorage.setItem(THEME_KEY, p); save({ theme: p }); }, [save]);
  const setFont = useCallback((f: FontChoice) => { setFontState(f); localStorage.setItem(FONT_KEY, f); save({ font: f }); }, [save]);
  const setPalette = useCallback((p: PaletteChoice) => { setPaletteState(p); localStorage.setItem(PALETTE_KEY, p); save({ palette: p }); }, [save]);

  const setNavOrder = useCallback((o: string[]) => { setNavOrderState(o); localStorage.setItem(NAV_KEY, JSON.stringify(o)); save({ navOrder: o }); }, [save]);

  const value = useMemo(
    () => ({ pref, resolved, setPref, font, setFont, palette, setPalette, navOrder, setNavOrder }),
    [pref, resolved, setPref, font, setFont, palette, setPalette, navOrder, setNavOrder],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme must be used inside ThemeProvider");
  return v;
}
