# "Modern ops console" restyle (v1.19.168)

The look before this pass: warm greys in the editor, navy glass on the map
and Live panels, B612 everywhere, square corners forced by a global
`border-radius: 0 !important`. This pass moved the whole app (kneeboard
cards excepted) onto one slate palette, Inter for UI text, B612 Mono for
numbers, and a small radius scale.

Three layers did the work:

1. `scripts/restyle_sweep.py` — a one-off rewrite of hard-coded style
   literals (107 files). **Run once; not idempotent — never re-apply.**
2. `theme/global.css` — tokens, page font, hover / focus states,
   scrollbars, and the shared classes below. Replaced the `<style>` block
   that `main.tsx` used to inject.
3. Hand restyling of the shell (top bar, sidebar, sub-tabs, landing page).

## Colour mapping (sweep)

Neutral greys and low-saturation steel / navy blues were mapped by
brightness onto one slate ramp. Anchors:

| Old | New | Role | Token |
|---|---|---|---|
| `#1a1a1a` | `#0e1116` | App background | `--bg` |
| `#222222` | `#14181f` | Sidebar, top bar, panels | `--panel` |
| `#262626` | `#191e26` | Cards, inputs | `--surface` |
| `#2e2e2e` | `#1f2630` | Raised: hover, secondary buttons | `--surface-2` |
| `#3a3a3a` | `#28303b` | Border | `--border` |
| `#4a4a4a` | `#37414f` | Strong border | `--border-strong` |
| `#888` | `#7d8795` | Muted text | `--text-3` |
| `#aaa` | `#9ba5b2` | Secondary text | `--text-2` |
| `#ccc` | `#c1c8d1` | — | — |
| `#e0e0e0` | `#e4e8ed` | Primary text | `--text` |
| `#4a8fd4` | `#4a9eff` | Accent (hex and rgba) | `--accent` |

In-between greys interpolate between the anchors (see `ANCHORS` in the
script). Navy glass (`rgba(10, 20, 35, …)` and friends) became
`rgba(20, 24, 31, …)`.

Left alone: pure black / white, and every saturated colour — coalition
red / blue, status green / red, purples, and amber.

## Accent rule

Blue (`--accent`) is the interactive colour: primary buttons, links,
selected states, focus rings. Amber means warning or a data value that
is conventionally amber (TACAN, joker fuel, pending edits) — not
"clickable". Orange (`--brand`, `#ff8a1f`) is the logo colour, used only
for the wordmark and the landing page.

## Radius scale

| Old | New | Use | Token |
|---|---|---|---|
| 1, 2 | 3 | Hairline chips | — |
| 3 | 4 | Chips, tags | `--r-chip` |
| 4, 5 | 6 | Buttons, inputs | `--r-control` |
| 6 | 8 | Cards | `--r-card` |
| 8, 9 | 10 | Large cards | — |
| 10, 12 | 12 | Dialogs | — |
| 14, 16, 20 | 999 | Pills | — |

Controls with no inline radius get `--r-control` from `global.css`.
Bordered boxes that had no radius at all were given 8 (padded) or 6.

## Fonts

- UI text: Inter (`--font-ui`), set on `body`. Explicit UI stacks in
  inline styles became `fontFamily: 'inherit'`.
- Numbers, coordinates, frequencies: B612 Mono (`--font-mono`).
- B612 is still loaded because the kneeboard theme customizer offers it.

## Shared classes (global.css)

`.btn` (+ `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.btn-block`),
`.seg` (segmented control, buttons with `aria-pressed`), `.subtabs` /
`.subtab` (via `editor/components/SubTabBar`), `.nav-item`,
`.nav-section`. New code should use these and the tokens
(`var(--x)` in CSS, `EDITOR.x` / `RADIUS` / `FONT_MONO` from
`theme/colors.ts` in TS) instead of new hex literals.

## Kneeboard cards are a separate surface

Cards are exported into DCS as images, so they must not pick up the app
styling. `src/kneeboard/` was excluded from the sweep, and every place a
card is mounted carries `className="kb-surface"` (`renderCard.ts`, the
Kneeboard tab preview, the phone view), which pins square corners, the
old letter-spacing and default text rendering. Verified at the time: a
card captured under the old stylesheet and under the new one is
pixel-identical. Mount any new card host inside `.kb-surface`.

## Second pass (v1.19.169): structure, not colour

The first pass was a re-skin. What still read as "homemade" was
structural, and this pass addressed it:

- **Icons.** `ui/Icon.tsx` — one stroke icon set (16 grid, same idiom as
  `icons/TabIcons.tsx`). Every emoji that stood in for an icon was
  replaced: editor tabs, Live tool rail, Guide, weather presets, close
  buttons. Icons default to `1.15em`, so they follow the text size.
- **Home page.** `panels/UploadPanel.tsx` is an app start screen: top bar,
  title, drop zone beside a recent-missions card (with an empty state),
  resume banner, compact AI card, feature grid. The same component,
  `embedded`, is the editor's Upload tab without the page chrome.
- **Buttons.** The 80-odd named button style consts were normalised to
  five looks; soft tinted fills replaced hard coloured outlines.
- **Native controls.** `global.css` restyles select arrows, checkboxes
  and radios (kneeboard surfaces excluded).
- **Shared classes** added: `.card` / `.card-head`, `.badge`, `.icon-btn`,
  `.list-row`, `.empty`, `.link-card`, `.spinner`, and the `.home-*`
  page classes.

## Reverting

There is no reverse sweep (the ramp is many-to-one). To go back, revert
the restyle commit. For the earlier palettes see `cool-blue-backup.md`
and `dcs-amber-preview.md`.
