import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Ellipsis, Moon, Settings, Sun, X } from "lucide-react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { hasRole, useBusiness } from "../business/BusinessProvider";
import { useTheme } from "../theme/ThemeProvider";
import { NAV } from "./nav";
import { AssistantContext } from "./AssistantContext";
import { AssistantPanel } from "./AssistantPanel";

/** The brand's balloon: one fine pen line round a red fill. Decoration only. */
function Balloon() {
  return (
    <svg className="balloon" width="20" height="28" viewBox="0 0 22 30" aria-hidden="true">
      <ellipse cx="11" cy="11" rx="9" ry="10" fill="var(--accent)" stroke="var(--ink)" strokeWidth="1.5" />
      <path d="M11 21c-1 3 2 4 0 8" fill="none" stroke="var(--ink)" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function Shell() {
  const { business, role } = useBusiness();
  const nav = NAV.filter((n) => !n.minRole || hasRole(role, n.minRole));
  const PRIMARY = nav.filter((n) => n.primary);
  const SECONDARY = nav.filter((n) => !n.primary);
  const { resolved, setPref } = useTheme();
  const location = useLocation();
  const assistantName = business.assistant?.name || "Assistant";
  // null: closed. A string (possibly empty) is the question to start with.
  const [assistantOpen, setAssistantOpen] = useState<{ question: string; n: number } | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  const openAssistant = useCallback((question = "") => setAssistantOpen((cur) => ({ question, n: (cur?.n ?? 0) + 1 })), []);
  const closeAssistant = useCallback(() => setAssistantOpen(null), []);
  const controls = useMemo(() => ({ name: assistantName, open: openAssistant }), [assistantName, openAssistant]);

  useEffect(() => { setMoreOpen(false); }, [location.pathname]);
  // The "more" menu closes on Escape or a click outside it, like any menu.
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMoreOpen(false); };
    // Only the desktop menu closes on an outside click; the phone sheet has its own backdrop.
    const onClick = (e: MouseEvent) => {
      if (!matchMedia("(min-width: 761px)").matches) return;
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onClick); };
  }, [moreOpen]);
  const inMore = SECONDARY.some((n) => location.pathname.startsWith(n.path));
  const themeLabel = resolved === "dark" ? "Switch to light mode" : "Switch to dark mode";

  return (
    <AssistantContext.Provider value={controls}>
    <div className="shell">
      <a className="skip-link" href="#main">Skip to content</a>

      <header className="topnav">
        <div className="topnav-pill">
          <Link to="/" className="brandmark"><Balloon /> <span>{business.name}</span></Link>
          <nav className="topnav-links" aria-label="Sections">
            {PRIMARY.map(({ path, label }) => (
              <NavLink key={path} to={path} end={path === "/"} className="navlink">{label}</NavLink>
            ))}
            <div className="more" ref={moreRef}>
              <button type="button" className={`navlink${inMore ? " active" : ""}`} onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} aria-haspopup="true">
                More <ChevronDown size={14} aria-hidden />
              </button>
              {moreOpen && (
                <div className="more-menu">
                  {SECONDARY.map(({ path, label, icon: Icon }) => (
                    <NavLink key={path} to={path} className="navlink"><Icon size={18} aria-hidden /> <span>{label}</span></NavLink>
                  ))}
                </div>
              )}
            </div>
          </nav>
          <div className="topnav-end">
            <button className="icon-btn round" onClick={() => setPref(resolved === "dark" ? "light" : "dark")} aria-label={themeLabel} title={themeLabel}>
              {resolved === "dark" ? <Sun size={18} aria-hidden /> : <Moon size={18} aria-hidden />}
            </button>
            <NavLink to="/settings" className="icon-btn round" aria-label="Settings" title="Settings">
              <Settings size={18} aria-hidden />
            </NavLink>
            <button type="button" className="btn btn-honey ask" onClick={() => openAssistant()} aria-label={`Ask ${assistantName}`}>
              <span className="luna-chip"><img src="/luna.svg" alt="" /></span>
              <span className="ask-label">Ask {assistantName}</span>
            </button>
          </div>
        </div>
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

      {assistantOpen && (
        <AssistantPanel key={assistantOpen.question ? assistantOpen.n : "chat"} name={assistantName} initialQuestion={assistantOpen.question || undefined} onClose={closeAssistant} />
      )}
    </div>
    </AssistantContext.Provider>
  );
}
