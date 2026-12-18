import { AlertTriangle, Check, CircleSlash } from "lucide-react";
import type { StockState } from "../data/inventory";

/** Stock as an icon plus a word, never colour alone. Low asks for action (honey); out is the dark badge. */
export function StockBadge({ state }: { state: StockState }) {
  if (state === "out") return <span className="badge badge-out"><CircleSlash size={14} aria-hidden /> Out of stock</span>;
  if (state === "low") return <span className="badge badge-action"><AlertTriangle size={14} aria-hidden /> Running low</span>;
  return <span className="badge badge-ok"><Check size={14} aria-hidden /> In stock</span>;
}
