import type { ComponentType } from "react";
import type { Role } from "@sbm/schema";
import { hasRole } from "../business/BusinessProvider";
import type { SizeLookup, WidgetSize } from "./layout";
import { CashSnapshot, LegalRenewals, LowStock, OrdersToShip, PartnerDeadlines, SalesByChannel, UpcomingPosts } from "./widgets/data";
import { AssistantNote, QuickActions } from "./widgets/static";

export type WidgetDef = WidgetSize & {
  id: string;
  title: string;
  description: string;
  /** Lowest role allowed to see it; must match what the security rules let that role read. */
  minRole: Role;
  Component: ComponentType;
};

/**
 * Every widget Home can show. To add one: write the component, add an entry
 * here. Nothing else in the dashboard needs to change.
 */
export const WIDGETS: WidgetDef[] = [
  { id: "orders-to-ship", title: "Orders to ship", description: "Paid orders waiting to go out", minRole: "viewer", w: 4, h: 3, minW: 3, minH: 2, Component: OrdersToShip },
  { id: "cash-snapshot", title: "Cash snapshot", description: "Sales, fees and expenses this month", minRole: "staff", w: 4, h: 3, minW: 3, minH: 3, Component: CashSnapshot },
  { id: "low-stock", title: "Low stock", description: "Items at or below their reorder point", minRole: "viewer", w: 4, h: 3, minW: 3, minH: 2, Component: LowStock },
  { id: "sales-by-channel", title: "Sales by channel", description: "Where this month's sales came from", minRole: "staff", w: 8, h: 3, minW: 4, minH: 2, Component: SalesByChannel },
  { id: "assistant-note", title: "Ask your assistant", description: "Quick questions for your assistant", minRole: "viewer", w: 4, h: 3, minW: 3, minH: 2, Component: AssistantNote },
  { id: "upcoming-posts", title: "Upcoming posts", description: "Scheduled social posts", minRole: "viewer", w: 6, h: 3, minW: 3, minH: 2, Component: UpcomingPosts },
  { id: "partner-deadlines", title: "Partner deadlines", description: "Open deliverables, soonest first", minRole: "viewer", w: 6, h: 3, minW: 3, minH: 2, Component: PartnerDeadlines },
  { id: "legal-renewals", title: "Legal renewals", description: "Documents by expiry date", minRole: "staff", w: 6, h: 3, minW: 3, minH: 2, Component: LegalRenewals },
  { id: "quick-actions", title: "Quick actions", description: "Shortcuts to common places", minRole: "viewer", w: 6, h: 2, minW: 3, minH: 2, Component: QuickActions },
];

/** Shown to someone who has never arranged their dashboard. */
const DEFAULT_IDS = ["orders-to-ship", "cash-snapshot", "low-stock", "sales-by-channel", "assistant-note", "upcoming-posts", "partner-deadlines"];

export function widgetsFor(role: Role) {
  const allowed = WIDGETS.filter((w) => hasRole(role, w.minRole));
  const byId = new Map(allowed.map((w) => [w.id, w]));
  const sizeOf: SizeLookup = (id) => byId.get(id);
  return { allowed, byId, sizeOf, defaultIds: DEFAULT_IDS.filter((id) => byId.has(id)) };
}
