# Design system

The app uses the j+k adventures design system. Tokens live in
[`design/tokens.css`](../design/tokens.css). Screens reference only the
**semantic roles** (`--surface`, `--ink`, `--accent`, ...) and never a palette
colour directly; that is what lets light and dark mode, and later another
business's theme, swap in without touching any screen.

## Light theme (from ourjkadventures.com)

| Role | Token | Value |
|---|---|---|
| Page background | `--surface` | cream-50 `#f9f9f7` |
| Cards | `--surface-raised` | cream-100 `#f4f3ef` |
| Wells, table stripes | `--surface-sunken` | cream-300 `#eae8e0` |
| Text | `--ink` | ink-900 `#3a3532` |
| Secondary text | `--ink-muted` | ink-500 `#6a645e` |
| Primary accent | `--accent` | balloon-500 `#bf5249` |
| Highlight | `--honey` | honey-400 `#e9a75f` |
| Links, focus ring | `--link` | cobalt-700 `#10407b` |

## Dark theme (PROPOSAL, awaiting owner sign-off)

The website has no dark theme, so these values are new. They start from the
site's `felt` colour, warmed slightly, with cream text and lightened accents.

| Role | Value | Contrast |
|---|---|---|
| `--surface` | `#1a1816` | |
| `--surface-raised` | `#24211e` | |
| `--surface-sunken` | `#131210` | |
| `--ink` | `#f4f3ef` | 15.9:1 on surface |
| `--ink-soft` | `#cfcac2` | 9.8:1 on raised |
| `--ink-muted` | `#a39c93` | 5.9:1 on raised |
| `--accent` | `#d9736a` | 5.6:1 with dark text on it |
| `--accent-text` | `#e89088` | 6.7:1 on raised |
| `--honey` | `#e9a75f` | 8.6:1 with dark text on it |
| `--link` | `#8fb3e6` | 7.4:1 on raised |

All text pairs in both themes meet WCAG AA (4.5:1).

## Theme switching

- Setting has three values: `system` (default), `light`, `dark`.
- Stored on the user's profile (`users/{uid}.preferences.theme`) and mirrored
  in local storage so the right theme paints before sign-in completes.
- The app sets `data-theme="light|dark"` on `<html>`; for `system` it resolves
  the device setting and listens for changes.

## Type

- **EB Garamond** (`--font-serif`) for headings, body text and navigation.
- **System sans-serif with tabular figures** (`--font-data`) for dense data
  tables only (inventory counts, ledgers), so columns of digits line up.

## Shape

Radii 6 / 12 / 20 px and pill; spacing scale 4, 8, 12, 16, 24, 32, 48, 72 px;
soft card shadow. All carried over from the website.

## Luna avatar

[`design/assets/luna.svg`](../design/assets/luna.svg), a 1254 x 1254 canvas with
the artwork centred.

- Load it as an image (`<img src>`), not pasted inline: its internal style
  names (`.st0`, `.st1`, ...) are generic and would clash with other
  Illustrator exports on the same page.
- Her outline is near-black, so in dark mode place her on a light chip
  (`--cream-100`) instead of directly on the dark surface.
- Minimum size 32 px; below that the eye and patch detail is lost.

## Data and status colours

| Token | Use | Light | Dark |
|---|---|---|---|
| `--data-1` | Single-series chart marks (bars) | cobalt-700 | `#8fb3e6` |
| `--status-warning` | Needs attention soon (low stock) | honey-800 | `#e9a75f` |
| `--status-critical` | Needs attention now (out of stock, overdue) | balloon-700 | `#e89088` |

Status colours always appear with an icon and a word, never as colour alone,
and are not reused as chart series colours. Chart labels and values use the
normal text colours.
