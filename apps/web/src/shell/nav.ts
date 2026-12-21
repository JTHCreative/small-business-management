import type { Role } from "@sbm/schema";
import {
  CalendarDays, Handshake, House, MapPin, Package, Palette, Plug, Scale, ShoppingBag, Users, Wallet, type LucideIcon,
} from "lucide-react";

export type NavItem = { path: string; label: string; icon: LucideIcon; /** Lowest role that sees it. */ minRole?: Role };

/** How many pages the phone tab bar shows before its "More" tab. */
export const PHONE_TABS = 4;

export const NAV: NavItem[] = [
  { path: "/", label: "Home", icon: House },
  { path: "/orders", label: "Orders", icon: ShoppingBag },
  { path: "/inventory", label: "Inventory", icon: Package },
  { path: "/money", label: "Money", icon: Wallet, minRole: "staff" },
  { path: "/events", label: "Events", icon: MapPin },
  { path: "/clients", label: "Clients", icon: Users },
  { path: "/partners", label: "Partners", icon: Handshake },
  { path: "/social", label: "Social", icon: CalendarDays },
  { path: "/brand", label: "Brand & Media", icon: Palette },
  { path: "/legal", label: "Legal", icon: Scale, minRole: "staff" },
  { path: "/connections", label: "Connections", icon: Plug },
];



/** The menu in the person's order. Paths it doesn't know are dropped; pages it leaves out
 *  (new pages, say) keep their usual place after the ones it names. */
export function orderNav<T extends { path: string }>(items: T[], order: readonly string[] | undefined): T[] {
  if (!order?.length) return items;
  const rank = new Map(order.map((p, i) => [p, i]));
  const named = items.filter((n) => rank.has(n.path)).sort((a, b) => rank.get(a.path)! - rank.get(b.path)!);
  return [...named, ...items.filter((n) => !rank.has(n.path))];
}

/** Moves the item at `from` to `to`, for the order editor. */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/** How many links fit in `room` pixels, given each link's width and the gap between them.
 *  When not all fit, room is kept for the "More" button. */
export function fitCount(widths: readonly number[], room: number, gap: number, moreWidth: number): number {
  const total = widths.reduce((s, w) => s + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= room) return widths.length;
  let used = moreWidth;
  let n = 0;
  for (const w of widths) {
    if (used + gap + w > room) break;
    used += gap + w;
    n++;
  }
  return n;
}
