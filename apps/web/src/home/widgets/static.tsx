import { Link } from "react-router-dom";
import { useBusiness } from "../../business/BusinessProvider";
import { useAssistant } from "../../shell/AssistantContext";

const ASK = ["What needs my attention today?", "What's running low?"];

export function AssistantNote() {
  const { business } = useBusiness();
  const assistant = useAssistant();
  const name = business.assistant?.name || "Your assistant";
  return (
    <div className="assistant-note">
      <span className="luna-chip luna-chip-lg"><img src="/luna.svg" alt="" /></span>
      <div>
        <p>Ask {name} about your orders, stock or what's coming up.</p>
        <div className="chip-row">
          {ASK.map((q) => <button key={q} type="button" className="chip" onClick={() => assistant.open(q)}>{q}</button>)}
        </div>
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
