# Work Like ledger

How closely each **View › Work Like** layout works like the application it is named after, key by key and habit by habit, checked against that application's own published list of default shortcuts. The goal is that someone who knows the application can work in its layout without thinking: every key, menu path, mouse move and small habit does what their hands expect.

A layout is two things, and they are kept apart here:

- **Its controls**, which belong to the layout: the menus and where each command sits in them, the toolbars and palettes, the words, the keys, the mouse, the typed commands and prompts, and the small habits (Vectorworks' X X to deselect, Esc Esc to leave a group). The aim is for these to match the application. A difference is a bug.
- **Rodeo's tools and commands**, which every layout shares. Where the application can do something Rodeo can't do at all, that is a feature Rodeo lacks (➖), built once and then there in every layout.

## Status marks

| Mark | Meaning |
|:-:|---|
| ✅ | **Same.** The key or habit does what the application's does. Only these lines are ticked `[x]`. |
| 🟡 | **Close.** It works, with a difference the line names: one platform's key only, a step or an option missing, a different amount. |
| ⬜ | **Missing.** Rodeo has a command that does it, but the layout doesn't key it yet. The easiest work. |
| ➖ | **Rodeo can't yet.** Rodeo has nothing that does it. A feature, shared by every layout once built. |
| ⛔ | **Out of reach.** The browser or the system keeps the key (Ctrl+W, Ctrl+T, Ctrl+N, ⌘H, ⌘Q), so no web page gets it. |

Each ledger line reads:

```
- [ ] ⬜ **Double Line** — Alt+2 (Mac Option+2) — Rodeo: — — the Double Line tool exists; not keyed
- [x] ✅ **Selection** — X — Rodeo: Selection tool
```

The bold part is the application's own name for the command or habit. Then its default key or gesture as its list gives it, with the Mac key where it differs, then `Rodeo:` and what the layout does with it now (`—` for nothing), then notes.

## Keeping it up to date

Whoever works on a Work Like layout updates its page here in the same commit:

1. **Change the lines you moved**: a key added is ✅ (or 🟡 with what still differs).
2. **Log what you find, even when you don't fix it**: a key someone reports, a habit you notice, a difference between versions or platforms. Add it as a line with its mark, or under Open questions.
3. **Keep Next current**, best first: ⬜ lines are the cheapest.
4. **Run the script**, which checks every page and rewrites the index below:
   `node web/scripts/worklike-ledger.ts write` (and `check` to only check).

To try a layout's keys in a browser, run `node web/scripts/worklike-check/keys.cjs <look>` against a dev editor (its header says how): every key must name a tool, menu command or palette Rodeo has, and every tool key must pick its tool. `vectorworks.cjs` beside it checks what Vectorworks' habits do (X X, C C, the arrows, the number pad), and `menus.cjs` lists every menu command by the path a layout's keys name it with (`LOOK=<id>` for the keys a layout's menus show).

## Reporting a difference

For people using Rodeo, the same split decides what a difference is. In a Work Like layout, a key, menu path, mouse move or habit that doesn't do what it does in the application is a bug: report it. Something the application can do that Rodeo can't do at all is a feature request. Very little is "works as designed": the keys the browser keeps (⛔), and the application's limits, which aren't copied on purpose.

## Index

<!-- index:start -->
Written by `node web/scripts/worklike-ledger.ts write` from the pages; don't edit it by hand.

8 layouts, 1057 keys and habits: 539 ✅, 182 🟡, 23 ⬜, 273 ➖, 40 ⛔. **Same** is the share of a layout's lines that are ✅, leaving out the ⛔ ones no web page can have.

| Layout | Lines | ✅ | 🟡 | ⬜ | ➖ | ⛔ | Same | Checked | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Archicad layout](archicad.md) | 43 | 16 | 4 | 4 | 18 | 1 | 38% | 2026-12-21 | Read the Archicad 29 in-app list (Show Shortcut List in Browser) on Windows and Mac, and add a line for each… |
| [AutoCAD layout](autocad.md) | 217 | 82 | 88 | 0 | 36 | 11 | 40% | 2026-12-21 | Check the 🟡 typed commands by running them: ARC and ELLIPSE first prompts, BLOCK, ARRAY, ALIGN, EXTEND, STRE… |
| [Illustrator layout](illustrator.md) | 145 | 70 | 9 | 1 | 60 | 5 | 50% | 2026-12-21 | Paste in Front and Paste at Back (Ctrl+F, Ctrl+B): Rodeo needs the command, then a key. |
| [Photoshop layout](photoshop.md) | 160 | 106 | 11 | 2 | 35 | 6 | 69% | 2026-12-21 | Engine: a key held to switch tools for as long as it is held (H, Z and the rest), which needs the controller… |
| [Revit layout](revit.md) | 125 | 47 | 21 | 6 | 46 | 5 | 39% | 2026-12-21 | Hide and isolate by category (VH, HC, IC, VU): check whether the Object Visibility dialog can do them per cla… |
| [Rhino layout](rhino.md) | 95 | 41 | 8 | 5 | 37 | 4 | 45% | 2026-12-21 | Add the typed aliases (M, Z, U, O, ZE, ZS and the rest) as entries in the `commands` table of rhino.ts, then… |
| [SketchUp layout](sketchup.md) | 32 | 11 | 12 | 3 | 6 | 0 | 34% | 2026-12-21 | Space as Select and Shift+Space as Lasso (engine: the Space handler in shortcuts.ts). The biggest single gap. |
| [Vectorworks layout](vectorworks.md) | 240 | 166 | 29 | 2 | 35 | 8 | 72% | 2026-12-21 | Add the Rotate View tool (Shift+W) and Create Contours (Shift+H) tools, and Component Join and Move Page, whe… |

<!-- index:end -->
