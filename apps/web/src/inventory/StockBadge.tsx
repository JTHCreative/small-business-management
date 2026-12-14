import { AlertTriangle, CircleAlert } from "lucide-react";
import type { StockState } from "../data/inventory";

export function StockBadge({ state }: { state: StockState }) {
  if (state === "out") return <span className="status status-critical"><CircleAlert size={14} aria-hidden /> Out of stock</span>;
  if (state === "low") return <span className="status status-warning"><AlertTriangle size={14} aria-hidden /> Low</span>;
  return <span className="muted small">In stock</span>;
}
