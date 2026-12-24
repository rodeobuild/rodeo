# Rodeo's design system

How Rodeo's own interface looks and behaves, and the rules a change to it follows. The tokens are in
`web/src/tokens.css`; the shared components are in `web/src/styles.css` and the fields' base in `web/src/fields.css`. A Work Like layout
(`web/src/app/looks/`, `:root[data-look]`) copies another app on purpose and is outside these rules.

## The idea

- **The drawing comes first.** Everything round it is flush: the side panels are flat, one hairline
  divides each thing from the next, and nothing floats over the drawing that could sit beside it.
  The open drawings' tabs and the View bar are one strip over it, the tool's modes, the cursor and
  snapping one status bar under it (`web/src/app/frame.css`). The window's backdrop (`--base`) is the
  darkest surface: the top bar and the panels' icon rails lie on it.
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
| Sizes | `--ctl-h` 28 · `--ctl-h-sm` 24 · `--ctl-h-lg` 34 · `--row-h` 28 · `--topbar-h` 44 · `--bar-h` 28 (the strips over and under the drawing) · `--bar-ctl` 22 (a control in one) |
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
   background (there is no exception: the start page is a tab's page now, not a card over a blur).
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
    that follows the pointer. What CSS can't do alone is in `motion.ts`: see [Motion](#motion).
11. **Pointers.** `cursor: default` on controls. `pointer` only on text links. The open hand only
    on what drags.
12. **Sizes of things you press.** At least 24 px tall (28 px is the norm); 40 px under
    `@media (pointer: coarse)`. Keep the existing coarse-pointer rules.
13. **Spacing.** Multiples of 4 px where you touch a value; don't re-lay-out a panel to get there.
14. **Words.** In a restyle, don't add, remove or reword any text the interface shows: the translations
    are keyed by the English text.

## What not to touch in a restyle

- `web/src/app/looks/**` and any rule whose selector contains `[data-look`.
- Class names, ids, the DOM, TypeScript (unless the task is a behaviour change).
- The drawing canvas, the 3D view, rulers, and anything drawn in them.
- `@media print` rules.
- Layout numbers other code depends on: `--dock-left`, `--dock-right`, `--dock-top`,
  `--dock-bottom`, `--topbar-h`, `--rail-w`, and any width or height a script reads or sets.

## The frame, and what floats over the drawing

- `web/src/app/frame.css` lays out Rodeo's own frame; `framePanels.css` the panels' insides and
  `frameOverlays.css` what still floats over the drawing. Their rules start
  `html:root:not([data-look])`, so a Work Like layout keeps its own and the shared rules they replace
  are outweighed whatever order the stylesheets load in.
- A bar is `--bar-h` tall and what is pressed in it `--bar-ctl`, whether it is a strip round the
  drawing or floats over it (a pane's chip, the data bar, the quick-start chips, a phone's bars and
  quick keys, the round microphone). No bar or chip gets a height of its own: the compact density and
  a finger change them all at once.
- Something that must float over the drawing (a card after an import, a review bar) is placed from
  the stage's edges plus `--draw-top` and `--draw-bottom` (how far the strips push the drawing in),
  8 px in for a chip and 12 px for a card, and never over a strip.
- A phone keeps its bars floating, each a card 8 px in from the drawing's edges; a finger gets
  `--bar-h` 44 and `--bar-ctl` 40.

## Motion

`web/src/app/motion.ts` is the one place for movement that CSS can't do alone, and `motion.css` for the
strips' sliding highlight. It moves things only to say where they came from or went:

- `leave` / `dismiss` / `dismissDialog`: what closes fades where it was. The thing itself is out of the page
  at once (nothing waits for a fade); what fades is an inert picture of it, named by `data-leaving`.
- `arrive`: what appears comes from the side it belongs to (a dock's palette from its edge).
- `settle(list, change)`: rows that change place slide to it, new ones fade in, removed ones leave.
- `unfold`: a section or folder opens and shuts by its height.
- `nod` / `shake`: something already on screen that is asked for again; a field that can't take its value.

Rules for using it:

- Ask `still()` before any movement of your own. It is true in a Work Like layout, on a hidden page and
  under Reduce Motion, and none of those moves.
- Use `QUICK`, `SHORT` and `LONG` (the token durations), never a number.
- Changing between the plan and the 3D view is one camera move, not a cut: the plan tips up into the view
  the 3D opens at, and lies down again on the way back.

## Finding things

- **The tool column** (`toolColumn.ts`) holds the everyday tools of one kind of work, named, in the order the
  work goes (`disciplines.ts`). The top bar keeps the tools every kind of work shares. A tool is filed once in
  `toolShelf.ts`; a kind of work only brings it to hand. Until one is chosen, the drawing in front decides
  (`workOf`). `disciplines.check.ts` checks each tool and menu path.
- **Submenus** (`menu.ts`) open in front of the menu they come from, inside the window, with every row in reach. A menu
  in columns takes only as many as fit beside its row, and one scrolling column where even those are too tall.
- **Words in other languages** are longer, and one English word can have two meanings. A label that is a word used
  elsewhere in another sense gets a key of its own (`data-i18n`: "Drawing › Scale", "Work › Rendering"). The tool column
  is 188 px wide in other languages (152 in English). Look at a new screen in German, Russian and Japanese before showing it.
- **Say what comes next.** Object Info offers up to four actions that suit the selection (`suggest.ts`). Each is
  a tool or menu command that already exists, shown only while it applies.
- **Plain names.** A tool is called what a newcomer would call it (Wall, not Straight Wall). The names the
  Vectorworks layout shows are its own; search finds a tool by either, and by everyday words
  (`features/search/words.ts`).
- **A screen tip on everything.** A plain `title` shows as one in Rodeo's own layout. Use `screenTip(el, …)`
  when there is more to say than a name. An icon on its own always has one.
- **A command that can't run says why**, in its menu row, in its tip, and when its key is pressed.
- **With nothing selected**, Object Info shows the drawing's own settings (`panels/drawingInfo.ts`) rather than
  an empty panel. An empty list says what would fill it and has the button that does.

## Panels and dialogs

- **The list comes first.** A panel opens on what it lists, with one row of controls over it at most. The rest
  is in the row's own menu or the panel's ⋯ (`panels/layerPanel.css`).
- **Tabs** in a palette's title are words with an underline. Four or more in a narrow dock become icons, and
  only the front one keeps its name.
- **A full dock takes a palette as a tab** of its lowest group rather than squeezing every palette
  (`crowdedOut` in `dock.ts`).
- **A dialog's fields** line up in one column of one width (`--field-w`); long forms are grouped under
  headings. A field that doesn't apply is hidden, or greyed with the reason in its tip.
- **A form says Cancel and what it will do** (Export, Create, Apply). A dialog that has already done its work
  says Close, with no Cancel beside it.
- **Say what a number means.** A colour, a universe or an address with a name shows it beside its field
  (`FieldMeaning` in `ext.ts`), and an empty value says so in words (Not patched), not as 0.

## Drawing by eye and by number

- A corner placed by eye lands a round distance from the last one (`roundPoint.ts`): the step follows the zoom
  and stays within a few pixels of the pointer. Snaps win over it.
- While something is being drawn, typing a number goes to its length; <kbd>Tab</kbd> goes to the next measure. A
  shape with a height asks for it the same way.
- <kbd>Esc</kbd> steps back once at a time: the point being placed, then the tool, then the selection.
- Undo while drawing takes back the last point, not the last object.
- The 3D view has a ground grid (`groundGrid.ts`) at the active layer's height, and a drawing with nothing in 3D
  yet shows its plan lying on it.

## Spacing that measures

`web/scripts/ui-lint.ts` opens the editor in a browser, walks the shell, every tool's Mode bar, every
palette, every menu and every dialog a menu command opens, and measures them (`npx tsx
scripts/ui-lint.ts --device all`, with the dev server running; `--scenes dialogs` adds the dialogs).
A change to the interface runs it for the screens it touches. What it holds the interface to:

- **One height in a row.** The controls of a row are one height; bars of one kind are one height.
- **Equal insets.** A control sits as far from its bar's end as from its top, and the bar's two ends
  are padded alike. An icon-only control is square.
- **Even gaps.** 2 px between a tight bar's controls, 4 px either side of a rule, the same gap between
  like neighbours.
- **One line.** Rows of a column start and end together; cards over the drawing share their edges'
  lines (8 px in on a phone).
- **Nothing cut off.** Text that can't fit shortens with an ellipsis, a bar with more than fits
  scrolls, a label stays with its field, and nothing wraps a letter to a line.
- **Sizes on the scale.** Control heights 22 (in a bar), 24, 28, 34 (20 and 26 in the compact
  density, 40 and 44 under a finger); corners 4, 6, 8, 12, 16; text 11, 12, 13, 15, 18, 24, 32.

A finding that is right by design is fixed in the lint (a narrower rule, with the reason in a
comment), not left to be ignored.

## New dialogs and panels in the Work Like layouts

- **A class of its own.** Give a dialog a prefix no other file uses: two stylesheets that style the
  same `.menu-dialog.x-dialog` both stay loaded, and whichever loaded last sizes the other.
- **Changing the shared shell.** `looks.css` states the old shared rules again under
  `:root[data-look]`, which outweighs a rule like `.menu-dialog.x-dialog { padding: 0 }` in every
  Work Like layout. State such a change again at the end of its file under `html:root[data-look]`.
- Run `npx tsx src/app/looks/restate.check.ts` from `web/`: it finds both and prints the line to add.
- **What is Rodeo's own stays Rodeo's own.** A new habit, name or control of Rodeo's layout asks
  `ownLayout()` in code and starts `html:root:not([data-look])` in CSS, so a Work Like layout keeps its
  program's words and behaviour. A reworded label keeps the old words for the layout that used them.
