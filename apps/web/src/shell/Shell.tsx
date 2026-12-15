import { useCallback, useEffect, useMemo, useState } from "react";
import { Ellipsis, Moon, Sun, X } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useTheme } from "../theme/ThemeProvider";
import { NAV } from "./nav";
import { AssistantContext } from "./AssistantContext";
import { AssistantPanel } from "./AssistantPanel";

export function Shell() {
  const { business, role } = useBusiness();
  const nav = NAV.filter((n) => !n.minRole || hasRole(role, n.minRole));
  const PRIMARY = nav.filter((n) => n.primary);
  const SECONDARY = nav.filter((n) => !n.primary);
  const { resolved, setPref } = useTheme();
  const location = useLocation();
  const assistantName = business.assistant?.name || "Assistant";
  // undefined: closed. A string (possibly empty) is the question to start with.
  const [assistantOpen, setAssistantOpen] = useState<{ question: string; n: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const openAssistant = useCallback((question = "") => setAssistantOpen((cur) => ({ question, n: (cur?.n ?? 0) + 1 })), []);
  const closeAssistant = useCallback(() => setAssistantOpen(null), []);
  const controls = useMemo(() => ({ name: assistantName, open: openAssistant }), [assistantName, openAssistant]);

  useEffect(() => { setMoreOpen(false); }, [location.pathname]);
  const inMore = SECONDARY.some((n) => location.pathname.startsWith(n.path));

  return (
    <AssistantContext.Provider value={controls}>
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>

      <aside className="sidebar" aria-label="Sections">
        <div className="brandmark">{business.name}</div>
        <nav>
          {nav.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} end={path === "/"} className="navlink">
              <Icon size={18} aria-hidden /> <span>{label}</span>
            </NavLink>
          ))}
        </nav>
      </aside>

      <header className="topbar">
        <div className="brandmark topbar-brand">{business.name}</div>
        <div className="spacer" />
        <button
          className="icon-btn"
          onClick={() => setPref(resolved === "dark" ? "light" : "dark")}
          aria-label={resolved === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title={resolved === "dark" ? "Light mode" : "Dark mode"}
        >
          {resolved === "dark" ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
        </button>
      </header>

      <main id="main" className="content" tabIndex={-1}>
        <Outlet />
      </main>

      <nav className="tabbar" aria-label="Sections" style={{ gridTemplateColumns: `repeat(${PRIMARY.length + 1}, 1fr)` }}>
        {PRIMARY.map(({ path, label, icon: Icon }) => (
          <NavLink key={path} to={path} end={path === "/"} className="tab">
            <Icon size={20} aria-hidden /> <span>{label}</span>
          </NavLink>
        ))}
        <button className={`tab${inMore || moreOpen ? " active" : ""}`} onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
          <Ellipsis size={20} aria-hidden /> <span>More</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="sheet-backdrop" onClick={() => setMoreOpen(false)}>
          <div className="sheet" role="dialog" aria-label="More sections" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2>More</h2>
              <button className="icon-btn" onClick={() => setMoreOpen(false)} aria-label="Close"><X size={18} aria-hidden /></button>
            </div>
            {SECONDARY.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} className="navlink">
                <Icon size={18} aria-hidden /> <span>{label}</span>
              </NavLink>
            ))}
          </div>
        </div>
      )}

      {!assistantOpen && (
        <button className="assistant-fab" onClick={() => openAssistant()} aria-label={`Chat with ${assistantName}`} title={`Chat with ${assistantName}`}>
          <span className="luna-chip"><img src="/luna.svg" alt="" /></span>
        </button>
      )}
      {assistantOpen && (
        <AssistantPanel key={assistantOpen.question ? assistantOpen.n : "chat"} name={assistantName} initialQuestion={assistantOpen.question || undefined} onClose={closeAssistant} />
      )}
    </div>
    </AssistantContext.Provider>
  );
}
