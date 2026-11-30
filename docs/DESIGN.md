# Rodeo's design system

How Rodeo's own interface looks and behaves, and the rules a change to it follows. The tokens are in
`web/src/tokens.css`; the shared components are in `web/src/styles.css` and the fields' base in `web/src/fields.css`. A Work Like layout
(`web/src/app/looks/`, `:root[data-look]`) copies another app on purpose and is outside these rules.

## The idea

- **The drawing comes first.** The window's backdrop (`--base`) is the darkest surface. The drawing
  and the side panels are rounded cards on it with an 8 px gap; the top bar lies on the backdrop.
- **Grey chrome, two colours.** Everything is a cool graphite neutral except:
  - the **accent** (cobalt, `--accent`): what is selected, focused or switched on, and the tool in hand;
  - the **brand** (ember, `--brand`): the one main action on a screen or dialog (`.btn.primary`).
- **Solid surfaces.** No glass, no `backdrop-filter`, no translucent panels. Depth is a hairline
  border and a shadow.
- **Few words.** A label says a thing once. No explaining paragraphs in panels.
- **Works for everyone.** Text is never under 11 px, quiet text still passes 4.5:1, everything
  reachable by keyboard shows where the focus is, motion stops under Reduce Motion.

## Tokens

| Use | Tokens |
| --- | --- |
| Surfaces, darkest to lightest | `--base` (window) · `--chrome` (panels, bars) · `--surface-2` (pills, insets) · `--surface` (menus, popovers, dialogs, cards) · `--surface-3` (a card on a card) |
| Lines | `--chrome-border` (a panel's or card's edge) · `--border` (a popover's or field's edge) · `--divider` (between rows or sections) · `--border-strong` |
| Text | `--text` · `--text-soft` (icons, secondary) · `--text-2` (labels, captions) · `--text-3` (hints, placeholders, disabled) |
| Fills over any surface | `--fill` (a field, a quiet chip) · `--fill-hover` · `--fill-strong` (pressed-in, a hovered button) · `--fill-press` · `--btn` (a button at rest) |
| Accent | `--accent` · `--accent-hover` · `--accent-text` (text on the accent) · `--accent-soft` (the tinted fill of what is on) · `--accent-soft-hover` · `--accent-line` · `--select` (a selected row) · `--focus` |
| Brand | `--brand` · `--brand-hover` · `--brand-press` · `--brand-text` · `--brand-soft` |
| Meaning | `--danger` `--danger-soft` · `--warn` `--warn-soft` · `--ok` `--ok-soft` |
| Type | `--fs-xs` 11 · `--fs-sm` 12 (body) · `--fs-md` 13 · `--fs-lg` 15 · `--fs-xl` 18 · `--fs-2xl` 24 · `--fs-3xl` 32; weights `--fw-regular` `--fw-medium` `--fw-semi`; `--font`, `--mono` |
| Shape | `--r-xs` 4 · `--r-sm` 6 (= `--radius`) · `--r-md` 8 · `--r-lg` 12 · `--r-xl` 16 · `--r-full` |
| Space | `--sp-1` 4 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 24 · `--sp-6` 32 |
| Sizes | `--ctl-h` 28 · `--ctl-h-sm` 24 · `--ctl-h-lg` 34 · `--row-h` 28 · `--topbar-h` 48 |
| Depth | `--shadow-1` (pills, cards on the drawing) · `--shadow-2` (menus, popovers, floating palettes) · `--shadow-3` (dialogs) · `--scrim` (the dim behind a dialog) |
| Motion | `--dur-1` 90 ms (hover, press) · `--dur-2` 160 ms (a menu or popover opening) · `--dur-3` 260 ms (a dialog, a panel sliding); `--ease-out`, `--ease-in-out`, `--ease-spring` |

The old names (`--bg`, `--surface-hover`, `--glass-*`, `--shadow`) still resolve; new CSS uses the
names above.

## Rules

1. **Colours come from tokens.** No hex, `rgb()` or `rgba()` literal in the interface's CSS.
   Allowed literals: the drawing's own colours (paper, ink, axes, layer and class colour chips,
   swatches the user picks), a colour that is data (a chart series, a status light with a meaning
   no token has), `#000`/`#fff` inside a `mask`, and the shadow tokens' own values.
   A grey literal becomes the nearest token: backgrounds → a surface or fill, text → a text token,
   lines → a line token. A blue literal that means "selected / on / focused / a link" → `--accent`.
2. **Light and dark are the tokens' job.** Don't write `[data-theme="light"]` rules to change a
   colour; if one exists only to swap a literal, replace both with a token and delete it.
3. **Type.** Sizes are the `--fs-*` tokens. Nothing under 11 px: 9 and 10 px text becomes
   `--fs-xs` (check it still fits; let it ellipsize, widen the box, or drop a redundant label
   rather than shrink the text). The only exception is a one or two character corner mark that
   repeats an accessible label (`.tool-key`). No `text-transform: uppercase` on labels or headings.
   Numbers are tabular everywhere (set on `body`).
4. **Shape.** Fields, small buttons, rows, chips: `--r-sm`. Buttons and icon buttons in bars:
   `--r-md`. Cards, panels, pills, menus, popovers: `--r-lg`. Dialogs: `--r-xl`. Round things:
   `--r-full`. Nested corners: inner radius = outer radius − the padding between them.
5. **Depth.** A menu, popover or tooltip: `background: var(--surface)`, `border: 1px solid
   var(--border)`, `box-shadow: var(--shadow-2)`. A dialog: the same with `--shadow-3` and
   `--r-xl`, over a `var(--scrim)` backdrop. Remove every `backdrop-filter` and translucent panel
   background (the start hub's blurred backdrop, `.welcome`, is the one exception).
6. **What is on.** A toggle, tab, tool or filter that is on: `background: var(--accent-soft);
   color: var(--accent)`. A selected row in a list: `background: var(--select); color: var(--text)`.
   Hover on anything pressable: `--fill-hover`; pressed: `--fill-press`. A tab strip's current tab
   may instead be `--fill-strong` with `--text` when the strip is navigation and nothing is
   "switched on" (palette tabs, section tabs).
7. **Buttons.** `.btn` is quiet. At most one `.btn.primary` (brand) per screen, dialog or card: the
   thing most people came to do. A second strong action is `.btn.accent` or plain `.btn`. Cancel is
   plain `.btn` or `.btn.ghost`. Destroying is `.btn.danger`. Don't restyle `.btn` locally except
   for size and layout.
8. **Fields.** Text fields, number fields, selects and textareas start from the base in
   `web/src/fields.css` (`--fill` background, transparent 1 px border, `--radius`, accent border and soft
   ring on focus). A local rule sets only size and layout. Don't set `background:` shorthand on a
   `select` (it removes the chevron; use `background-color`) and keep `padding-right` ≥ 22 px.
9. **Focus.** Never `outline: none` (or `outline: 0`) unless the same rule or a `:focus-visible`
   rule beside it shows the focus another way (a border, a ring). The page's default is a 2 px
   `--focus` outline inset by 2 px.
10. **Motion.** Hover and press: `transition: background var(--dur-1) ease, color var(--dur-1)
    ease` (add `border-color`, `box-shadow`, `opacity`, `transform` as needed; never `all`).
    Something that opens: `animation: rd-pop var(--dur-2) var(--ease-out)` (menus, popovers,
    tooltips) or `rd-rise var(--dur-3) var(--ease-out)` (dialogs, cards); an element placed with
    its own `transform`, and any backdrop, uses `rd-fade` instead. The keyframes are in
    `styles.css`. Nothing loops except a progress indicator. Don't animate the drawing or anything
    that follows the pointer.
11. **Pointers.** `cursor: default` on controls. `pointer` only on text links. The open hand only
    on what drags.
12. **Sizes of things you press.** At least 24 px tall (28 px is the norm); 40 px under
    `@media (pointer: coarse)`. Keep the existing coarse-pointer rules.
13. **Spacing.** Multiples of 4 px where you touch a value; don't re-lay-out a panel to get there.
14. **Words.** Don't add, remove or reword any text the interface shows: the translations are keyed
    by the English text.

## What not to touch in a restyle

- `web/src/app/looks/**` and any rule whose selector contains `[data-look`.
- Class names, ids, the DOM, TypeScript (unless the task is a behaviour change).
- The drawing canvas, the 3D view, rulers, and anything drawn in them.
- `@media print` rules.
- Layout numbers other code depends on: `--dock-left`, `--dock-right`, `--dock-top`,
  `--dock-bottom`, `--topbar-h`, `--rail-w`, and any width or height a script reads or sets.

## New dialogs and panels in the Work Like layouts

- **A class of its own.** Give a dialog a prefix no other file uses: two stylesheets that style the
  same `.menu-dialog.x-dialog` both stay loaded, and whichever loaded last sizes the other.
- **Changing the shared shell.** `looks.css` states the old shared rules again under
  `:root[data-look]`, which outweighs a rule like `.menu-dialog.x-dialog { padding: 0 }` in every
  Work Like layout. State such a change again at the end of its file under `html:root[data-look]`.
- Run `npx tsx src/app/looks/restate.check.ts` from `web/`: it finds both and prints the line to add.
