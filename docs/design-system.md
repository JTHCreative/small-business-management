# Design system

Tokens live in [`design/tokens.css`](../design/tokens.css). Screens reference
only the **semantic roles** (`--surface`, `--ink`, `--accent`, ...) and never a
palette colour directly. That is what lets light and dark mode, the font
choices, and later another business's theme swap in without touching a screen.

## Direction

A dense, modern app look: flat cards with hairline borders, neutral surfaces,
small corner radii, a sans-serif interface, and colour used sparingly for
action and status. The brand colours (balloon red, honey, cobalt, cream and
felt) come from ourjkadventures.com and are unchanged; what changed is how
they are applied.

## Fonts

Each person picks a font in Settings. The choice is saved to their account
(`users/{uid}.preferences.font`) and follows them between devices.

| Choice | Words | Figures | Base size |
|---|---|---|---|
| **Modern** (default) | Inter | Inter | 15px |
| **Classic** | EB Garamond | Inter | 17px |
| **Friendly** | DM Sans | DM Sans | 15px |

Classic is the j+k adventures website pairing: Garamond for reading, Inter for
numbers so columns of digits line up. All three typefaces are bundled with the
app, so nothing is fetched from an outside font service and they work offline
in the desktop and phone apps.

To add a font: add the family and a `:root[data-font="name"]` block in
`tokens.css`, add the name to `FONTS` in `packages/schema/src/core.ts` and to
the list in the Firestore rules, and add an entry to `FONT_CHOICES` in
Settings.

## Colour roles

| Role | Light | Dark |
|---|---|---|
| `--surface` (page) | cream-50 `#f9f9f7` | felt `#151515` |
| `--surface-raised` (cards, fields) | `#ffffff` | `#1f1f1f` |
| `--surface-sunken` (hover, tags, inset controls) | cream-200 `#efeee8` | `#2a2a2a` |
| `--ink` | ink-900 `#3a3532` | `#f5f5f4` |
| `--ink-soft` | ink-600 `#5d5d5d` | `#c9c9c6` |
| `--ink-muted` | ink-500 `#6a645e` | `#9d9d99` |
| `--line` | cream-400 `#e5e3d9` | `#2e2e2e` |
| `--accent` (primary buttons) | balloon-500 `#bf5249` | balloon-500 `#bf5249` |
| `--accent-text` | balloon-700 `#a8423a` | `#f0938b` |
| `--honey` (needs-action badges) | honey-400 `#e9a75f` | honey-400 `#e9a75f` |
| `--link`, `--focus-ring` | cobalt-700 `#10407b` | `#8fb3e6` |

In dark mode the "sunken" role is a step *lighter* than a card, so hover
states and tags stay visible on it.

Every text and background pair in both themes meets WCAG AA (4.5:1); borders
on controls meet 3:1.

## Data and status colours

| Token | Use | Light | Dark |
|---|---|---|---|
| `--data-1` | Single-series chart marks (bars, columns) | cobalt-700 | `#8fb3e6` |
| `--status-warning` | Needs attention soon (low stock) | honey-800 | `#e9a75f` |
| `--status-critical` | Needs attention now (out of stock, overdue) | balloon-700 | `#f0938b` |

Status colours always appear with an icon and a word, never as colour alone,
and are not reused as chart series colours. Chart labels and values use the
normal text colours.

## Theme switching

- Three values: `system` (default), `light`, `dark`, stored at
  `users/{uid}.preferences.theme`.
- Theme and font are mirrored in local storage and applied by a small script
  in `index.html` before the app loads, so the right look paints first.
- The app sets `data-theme` and `data-font` on `<html>`.

## Shape

Corner radii 6 / 10 / 14 px (pill only for avatars and status badges); spacing
scale 4, 8, 12, 16, 24, 32, 48, 72 px. Cards are flat with a 1px border; only
floating things (dialogs, the chat panel, the assistant button) cast a shadow.

## Luna avatar

[`design/assets/luna.svg`](../design/assets/luna.svg), a 1254 x 1254 canvas with
the artwork centred.

- Load it as an image (`<img src>`), not pasted inline: its internal style
  names (`.st0`, `.st1`, ...) are generic and would clash with other
  Illustrator exports on the same page.
- Her outline is near-black, so she always sits on a cream chip
  (`--cream-100`), which keeps her readable in dark mode.
- Minimum size 32 px; below that the eye and patch detail is lost.
