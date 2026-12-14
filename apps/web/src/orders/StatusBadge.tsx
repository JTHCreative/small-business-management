import { Ban, Check, CircleDollarSign, Package, RotateCcw, Truck, type LucideIcon } from "lucide-react";
import { STATUS_LABEL, type OrderStatus } from "../data/orders";

const ICON: Record<OrderStatus, LucideIcon> = {
  open: CircleDollarSign, paid: Package, shipped: Truck, completed: Check, cancelled: Ban, refunded: RotateCcw,
};

/** Status as an icon plus a word; "needs action" statuses are emphasised, never by colour alone. */
export function StatusBadge({ status }: { status: OrderStatus }) {
  const Icon = ICON[status];
  const needsAction = status === "paid" || status === "open";
  return (
    <span className={`badge${needsAction ? " badge-action" : ""}`}>
      <Icon size={14} aria-hidden /> {STATUS_LABEL[status]}
    </span>
  );
}
