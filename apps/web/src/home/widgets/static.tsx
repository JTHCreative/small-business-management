import { Link } from "react-router-dom";
import { useBusiness } from "../../business/BusinessProvider";

export function AssistantNote() {
  const { business } = useBusiness();
  const name = business.assistant?.name || "Your assistant";
  return (
    <div className="assistant-note">
      <span className="luna-chip luna-chip-lg"><img src="/luna.svg" alt="" /></span>
      <div>
        <p>{name}'s daily note will appear here: what sold, what needs attention, and what's coming up.</p>
        <p className="muted small">Not connected yet.</p>
      </div>
    </div>
  );
}

const ACTIONS = [
  { to: "/orders", label: "Orders" },
  { to: "/inventory", label: "Inventory" },
  { to: "/money", label: "Money" },
  { to: "/social", label: "Plan a post" },
  { to: "/connections", label: "Connections" },
];

export function QuickActions() {
  return (
    <div className="chip-row">
      {ACTIONS.map((a) => <Link key={a.to} to={a.to} className="chip">{a.label}</Link>)}
    </div>
  );
}
