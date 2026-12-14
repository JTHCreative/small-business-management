import { Monitor, Moon, Sun } from "lucide-react";
import { useAuth, useUser } from "../auth/AuthProvider";
import { useBusiness } from "../business/BusinessProvider";
import { useTheme, type ThemePref } from "../theme/ThemeProvider";
import { titleCase } from "../lib/format";

const THEMES: { value: ThemePref; label: string; icon: typeof Sun }[] = [
  { value: "system", label: "Match device", icon: Monitor },
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
];

export function Settings() {
  const user = useUser();
  const { signOut } = useAuth();
  const { pref, setPref } = useTheme();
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
        <p className="muted small">Saved to your account, so it follows you to your other devices.</p>
      </div>

      <div className="card">
        <h2>Business</h2>
        {memberships.length > 1 ? (
          <label className="field">
            <span>Current business</span>
            <select value={businessId} onChange={(e) => switchBusiness(e.target.value)}>
              {memberships.map((m) => <option key={m.businessId} value={m.businessId}>{m.businessName}</option>)}
            </select>
          </label>
        ) : (
          <p>{memberships[0]?.businessName}</p>
        )}
        <p className="muted small">Your role: {titleCase(role)}</p>
      </div>

      <div className="card">
        <h2>Account</h2>
        <p>{user.displayName || user.email}</p>
        {user.displayName && <p className="muted small">{user.email}</p>}
        <button className="btn" onClick={() => signOut()}>Sign out</button>
      </div>
    </section>
  );
}
