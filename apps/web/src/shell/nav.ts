import {
  CalendarDays, Handshake, House, Package, Palette, Plug, Scale, Settings, ShoppingBag, Users, Wallet, type LucideIcon,
} from "lucide-react";

export type NavItem = { path: string; label: string; icon: LucideIcon; /** Shown in the phone tab bar. */ primary?: boolean };

export const NAV: NavItem[] = [
  { path: "/", label: "Home", icon: House, primary: true },
  { path: "/orders", label: "Orders", icon: ShoppingBag, primary: true },
  { path: "/inventory", label: "Inventory", icon: Package, primary: true },
  { path: "/money", label: "Money", icon: Wallet, primary: true },
  { path: "/clients", label: "Clients", icon: Users },
  { path: "/partners", label: "Partners", icon: Handshake },
  { path: "/social", label: "Social", icon: CalendarDays },
  { path: "/brand", label: "Brand & Media", icon: Palette },
  { path: "/legal", label: "Legal", icon: Scale },
  { path: "/connections", label: "Connections", icon: Plug },
  { path: "/settings", label: "Settings", icon: Settings },
];

export const PRIMARY = NAV.filter((n) => n.primary);
export const SECONDARY = NAV.filter((n) => !n.primary);
