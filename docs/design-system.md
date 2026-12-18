# Design system

Tokens live in [`design/tokens.css`](../design/tokens.css). Screens reference
only the **semantic roles** (`--surface`, `--ink`, `--accent`, ...) and never a
palette colour directly. That is what lets light and dark mode, the font
choices, and later another business's theme swap in without touching a screen.

## Direction

A storybook look on cream, from the j+k adventures design system and the
VendorsMap-style mockups (Design canvas "j+k adventures app — VendorsMap-style
mockup"): a large lowercase Garamond title on each page, Inter for text and
every figure, soft rounded cards that stand a little off the page, pill-shaped
buttons, filters and menus, and colour used sparingly. Each view has one red
element, its main button; one word of a title can carry the warm honey accent
(`.accent-word`). Brand colours (balloon red, honey, cobalt, cream) are
unchanged.

## Voice: lowercase

Menus, buttons, filters, labels, table headers and headings are lowercase
(`--ui-case: lowercase`), as the brand guide asks. It is done in CSS, so the
source text stays in sentence case and screen readers read it normally. Words
people type keep their own case: headings that show a customer, product,
client, partner or agreement name carry `.keep-case`, and tags (which can hold
category names) are never transformed.

## Layout

- A floating pill menu across the top: the business name with the balloon, the
  primary sections (home, orders, inventory, money), "more" for the rest, the
  light/dark switch, a settings button and an "ask luna" button. On a phone it is a slim top bar
  plus a floating pill tab bar; "more" opens a sheet.
- Pages open with `PageTitle` (`apps/web/src/ui/bits.tsx`): an eyebrow, the
  display title and an optional line under it. Home, Orders, Inventory and
  Money titles are written from live counts ("six to ship, one unpaid.").

## Fonts

Each person picks a font in Settings. The choice is saved to their account
(`users/{uid}.preferences.font`) and follows them between devices.

| Choice | Headings | Text | Figures | Base size |
|---|---|---|---|---|
| **Storybook** (default) | EB Garamond | Inter | Inter | 15px |
| **Modern** | Inter | Inter | Inter | 15px |
| **Classic** | EB Garamond | EB Garamond | Inter | 17px |
| **Friendly** | DM Sans | DM Sans | DM Sans | 15px |

All typefaces are bundled with the app, so nothing is fetched from an outside
font service and they work offline in the desktop and phone apps. A profile
that saved a font explicitly keeps it; only people who never chose one get the
new default.

To add a font: add the family and a `:root[data-font="name"]` block in
`tokens.css`, add the name to `FONTS` in `packages/schema/src/core.ts` and to
the list in the Firestore rules (with a rule test), and add an entry to
`FONT_CHOICES` in Settings.

## Colour themes

Each person also picks a colour theme in Settings, saved at
`users/{uid}.preferences.palette` and applied as `data-palette` on `<html>`.
Every theme has a light and a dark side that follow the light/dark switch.

| Choice | Look |
|---|---|
| **Classic** (default) | Cream, ink and balloon red (the tables below) |
| **Clean** | White and charcoal |
| **Forest** | Deep green on pale sage, gold for needs-action |
| **Ocean** | Deep navy on a cool pale page |
| **Fireplace** | Clean's charcoal with ember red |

The themes only swap the semantic roles below, so screens need no changes.
Each theme's dark block sets every role its light block sets. All text roles
meet 4.5:1 on every surface in both modes.

To add a theme: add light and dark `:root[data-palette="name"]` blocks in
`tokens.css`, add the name to `PALETTES` in `packages/schema/src/core.ts` and
to the list in the Firestore rules (with a rule test), and add an entry to
`PALETTE_CHOICES` in Settings.

## Colour roles

Light is the design system's **cream** theme; dark is its **evening** theme,
a warm cocoa rather than blue-black.

| Role | Light (cream) | Dark (evening) |
|---|---|---|
| `--surface` (page) | cream-50 `#f9f9f7` | cocoa `#231f1c` |
| `--surface-raised` (cards, menu) | cream-100 `#f4f3ef` | `#2e2925` |
| `--surface-sunken` (hover, tags, segmented track) | cream-300 `#eae8e0` | `#1b1815` |
| `--surface-paper` (assistant notes, row hover) | parchment `#efe6dd` | `#332c27` |
| `--ink` | ink-900 `#3a3532` | `#f3ece3` |
| `--ink-soft` | ink-600 `#5d5d5d` | `#d7cdc2` |
| `--ink-muted` | ink-500 `#6a645e` | `#b9afa4` |
| `--line` | cream-400 `#e5e3d9` | `#453d37` |
| `--accent` (the one main button) | balloon-500 `#bf5249` | `#e07a6f` |
| `--accent-text` | balloon-700 `#a8423a` | `#e07a6f` |
| `--honey` (needs-action badges, "ask luna") | honey-400 `#e9a75f` | honey-400 |
| `--honey-text` (eyebrows, accent word) | honey-800 `#8a5a1c` | honey-400 |
| `--link`, `--focus-ring` | cobalt-700 `#10407b` | `#8fb0dd` |
| `--wash-warm`, `--wash-cool` (soft tag fills) | honey-100, cobalt-100 | 16% honey, 16% cobalt |

Text on fills uses `--on-accent`, `--on-honey` and `--on-link` (white or cream
in light mode, cocoa in dark). The evening values are the design system's,
which it lists at AA (4.5:1) for text.

## Data and status colours

| Token | Use | Light | Dark |
|---|---|---|---|
| `--data-1` | Single-series chart marks (bars, columns) | cobalt-700 | `#8fb0dd` |
| `--status-warning` | Needs attention soon (low stock) | honey-800 | honey-400 `#e9a75f` |
| `--status-critical` | Needs attention now (overdue, errors) | balloon-700 | `#e07a6f` |

Stock and order states are badges with an icon and a word: honey for needs
action (to ship, unpaid, running low), the dark ink badge for out of stock, the
cool wash for in stock. Status colours always appear with an icon and a word, never as colour alone,
and are not reused as chart series colours. Chart labels and values use the
normal text colours.

## Theme switching

- Three values: `system` (default), `light`, `dark`, stored at
  `users/{uid}.preferences.theme`.
- Theme and font are mirrored in local storage and applied by a small script
  in `index.html` before the app loads, so the right look paints first.
- The app sets `data-theme` and `data-font` on `<html>`.

## Shape

Corner radii 6 / 12 / 20 px, and pills (999px) for buttons, filters, inputs
that search, the menu and badges. Spacing scale 4, 8, 12, 16, 24, 32, 48, 72
px. Shadows are warm, never black: cards use `--shadow-soft`; floating things
(the "more" menu, dialogs, the chat panel, the phone tab bar) use
`--shadow-card`. The main button puts its icon in a round chip at its end.

## Luna avatar

[`design/assets/luna.svg`](../design/assets/luna.svg), a 1254 x 1254 canvas with
the artwork centred.

- Load it as an image (`<img src>`), not pasted inline: its internal style
  names (`.st0`, `.st1`, ...) are generic and would clash with other
  Illustrator exports on the same page.
- Her outline is near-black, so she always sits on a cream chip
  (`--cream-100`), which keeps her readable in dark mode.
- Minimum size 32 px; below that the eye and patch detail is lost.
