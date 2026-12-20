import {
  BookOpen, Brush, Camera, Candy, Coffee, Cookie, Flower2, Gamepad2, Gem, Gift, Hammer, Heart, Layers, Leaf, Music, Package,
  Palette, PawPrint, Pin, Scissors, Shirt, Sparkles, Star, Sticker, Tag, type LucideIcon,
} from "lucide-react";
import { GROUP_ICONS, type GroupIcon } from "@sbm/schema";

/** What each icon name draws, and what a screen reader calls it. Typed so a new name in the schema cannot be left out here. */
export const GROUP_ICON_INFO: Record<GroupIcon, { icon: LucideIcon; label: string }> = {
  package: { icon: Package, label: "Box" }, tag: { icon: Tag, label: "Tag" }, pin: { icon: Pin, label: "Pin" },
  sticker: { icon: Sticker, label: "Sticker" }, layers: { icon: Layers, label: "Boards" }, shirt: { icon: Shirt, label: "Clothing" },
  gem: { icon: Gem, label: "Jewellery" }, palette: { icon: Palette, label: "Palette" }, brush: { icon: Brush, label: "Brush" },
  scissors: { icon: Scissors, label: "Scissors" }, coffee: { icon: Coffee, label: "Coffee" }, cookie: { icon: Cookie, label: "Baked goods" },
  flower: { icon: Flower2, label: "Flower" }, gift: { icon: Gift, label: "Gift" }, heart: { icon: Heart, label: "Heart" },
  star: { icon: Star, label: "Star" }, book: { icon: BookOpen, label: "Book" }, candy: { icon: Candy, label: "Sweets" },
  paw: { icon: PawPrint, label: "Pets" }, leaf: { icon: Leaf, label: "Plants" }, music: { icon: Music, label: "Music" },
  camera: { icon: Camera, label: "Camera" }, gamepad: { icon: Gamepad2, label: "Games" }, hammer: { icon: Hammer, label: "Tools" },
  sparkles: { icon: Sparkles, label: "Sparkles" },
};

export const ICON_CHOICES = GROUP_ICONS;

/** A group's icon, with a plain tag if the name is one this version does not know. */
export function GroupGlyph({ icon, size = 16 }: { icon: string; size?: number }) {
  const Icon = (GROUP_ICON_INFO[icon as GroupIcon] ?? GROUP_ICON_INFO.tag).icon;
  return <Icon size={size} aria-hidden />;
}
