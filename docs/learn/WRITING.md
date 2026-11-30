# Writing tutorials for Rodeo

The tutorials in this folder are published at rodeo.build/learn, found by search engines, and read by Rodeo's own AI when someone asks it for help. One file is one tutorial. This page is the house rules. It is not a tutorial itself (it has no front matter, so the site skips it).

## The one rule that matters

**A tutorial is true because a script does it.** Every tutorial has a shot script, `shots/<slug>.json`, that carries out the tutorial's steps in the real editor and takes its pictures. If a menu row, a button or a field the tutorial names is not there, the script stops and says so. Never write a step you have not made the script do, and never describe a screen you have not looked at in a picture the script took.

## Files

| File | What it is |
| --- | --- |
| `<slug>.md` | the tutorial |
| `shots/<slug>.json` | its shot script |
| `img/<slug>-<name>.webp` | its pictures, written by the script |
| `catalogue.tsv` | every tutorial planned or written |
| `files/<name>` | small sample files the scripts open, each made by a script |

The slug is the page's address: lower case, words joined by hyphens, starting with a verb where it is a task (`draw-a-rectangle`, `export-a-pdf`), 3 to 7 words, never changed once published.

## Front matter

```
---
title: Draw a rectangle
summary: Draw a rectangle by dragging, or to an exact size by typing its width and height.
kind: mini
area: drawing
level: beginner
time: 1 min
menu: Modify › Convert › Convert to Group
tool: Rectangle (Basic)
keywords: rectangle, box, square, draw
related: draw-a-line, draw-a-circle
---
```

- `title`: what the reader wants to do, as they would search for it. Sentence case, no full stop, under 60 characters. Not the command's name alone: "Join two walls at a corner", not "Join".
- `summary`: one sentence, under 155 characters, saying what the reader will be able to do. It is the search result's description.
- `kind`: `mini` (one tool or command), `how-to` (one task), `tutorial` (a project from start to finish) or `concept` (an idea explained).
- `area`: one of `getting-started`, `files`, `workspace`, `drawing`, `editing`, `text-dimensions`, `layers-classes`, `symbols-resources`, `3d-modelling`, `rendering`, `architecture`, `site`, `studies`, `interiors`, `mep`, `detailing-machine`, `stage`, `connectcad`, `sheets-publishing`, `import-export`, `data-reports`, `scripting-plugins`, `collaboration-cloud`, `ai-agents`, `coming-from`.
- `level`: `beginner`, `intermediate` or `advanced`. `time`: how long it takes to follow.
- `menu` and `tool`: the command's full menu path and the tool with its tool set, when the tutorial is about one. Leave out what does not apply.
- `keywords`: 4 to 8 words or phrases people would type, including what other apps call the thing.
- `related`: slugs of 1 to 4 other tutorials, from `catalogue.tsv`.

## How long, how many pictures

| Kind | Words | Pictures | Shape |
| --- | --- | --- | --- |
| mini | 60 to 160 | 1 or 2 | one sentence on what it is for, where it is, 2 to 5 steps, a tip |
| how-to | 150 to 450 | 2 to 4 | a sentence on the task, the steps, then variations or tips |
| tutorial | 500 to 1,300 | 5 to 10 | what you will make (with a picture of the result first), what you need, stages with steps, what to try next |
| concept | 200 to 600 | 1 to 3 | the idea in plain words, an example in the editor, when to use which |

## Writing

- Write to the reader as "you". Plain words, short sentences, British spelling (colour, metres, centre).
- Start with one or two sentences on what this is for and when you would want it. No "In this tutorial we will".
- Steps are a numbered list under `## Steps`. One action a step. Start each with what to do: **Choose**, **Click**, **Drag**, **Type**, **Press**.
- Menu commands in bold with their whole path: **Modify › Convert › Convert to Group**. Buttons, fields, tools and palettes in bold as the screen writes them: **Place**, **Object Info**. Copy names from the screen exactly, including the "…".
- Keys as on a Mac: `<kbd>⌘Z</kbd>`, `<kbd>⇧</kbd>`, `<kbd>Esc</kbd>`, `<kbd>Enter</kbd>`.
- Say what the reader should see after a step when it is not obvious.
- After the steps, any of: `## Tips`, `## Variations` or a section named for the thing, `## Limits` (what Rodeo does not do yet; be plain about it).
- Do not sell. Do not compare with other apps unless the tutorial is in `coming-from`. No exclamation marks.
- Link another tutorial as `[Draw a rectangle](draw-a-rectangle.md)`, only once it is written (a planned one goes in `related`), and a page of the user guide as `[Files](../guide/files.md)`.
- Only say what you have checked: by doing it in the shot script, by reading `docs/guide/` (the user guide, which is the reference for what Rodeo does) or by reading the source. If you could not make something work, leave it out and say so in your report.

## Pictures

A picture goes straight after the step it shows, indented to sit inside the list item:

```
2. Click **Sun Path**.

   ![The Study Gallery with Sun Path chosen](img/make-a-sun-path-diagram-2.webp)
```

- The words in the square brackets say what the picture shows, for someone who cannot see it. A sentence fragment, no "screenshot of".
- Crop to what matters: a menu (`"clip": "menus"`), a window or palette (`"clip": { "sel": ".th-panel", "pad": 16 }`), the drawing (`"clip": "canvas"`), or the whole window when the reader needs to find their way (`"clip": "window"`).
- Point at what to click with `marks`: an orange box, with a number that matches the step when there are several.
- Show the result. A reader should be able to check their screen against the last picture.
- Draw something worth looking at: a small plan, a few shapes with colour. Not one grey line in an empty window.
- Nothing personal and nothing from a client's drawing ever appears in a picture. Every picture starts from a new, empty drawing, and the script makes what it shows.

## The shot script

Run from `web/` with the editor's dev server running (`npm run dev`):

```
npx tsx scripts/learn-shots.ts <slug>                  # takes that tutorial's pictures
npx tsx scripts/learn-shots.ts <slug> --debug <folder> # also saves a PNG after every step, to see what happened
npx tsx scripts/learn-shots.ts --all
```

The header of `web/scripts/learn-shots.ts` lists every step and target. `shots/make-a-sun-path-diagram.json` is a worked example. What to know:

- Each script starts in a new, empty drawing in millimetres at 1:100, in a 1280 × 800 window.
- `menu` takes the path as the menu writes it: `{ "do": "menu", "path": ["Modify", "Convert", "Convert to Group"] }`. Add `"open": true` to leave the menu open, pointing at the last row, for a picture; then click the row with `{ "do": "click", "text": "Convert to Group", "in": ".menu-panel" }`.
- `tool` takes a tool's id: `{ "do": "tool", "id": "rect" }`.
- Places on the drawing are in world millimetres: `{ "do": "drag", "from": { "world": [0, 0] }, "to": { "world": [6000, 4000] } }`. Use `fit` or `zoom` to bring what you drew into view before a picture: `{ "do": "zoom", "box": [-1000, -1000, 9000, 6000] }`.
- A new drawing opens zoomed in, with only about a metre and a half of it in the window. A `world` point outside the window cannot be clicked, and the click is lost without an error: put a `zoom` step before the first click or drag on the drawing.
- Bars float over the drawing's corners (the View bar top left, the Mode bar and Snapping along the bottom). A click or drag that starts under one lands on the bar, not the drawing: zoom so that what you click is clear of them.
- Keys are pressed with `{ "do": "key", "keys": "Enter" }` (`"Escape"`, `"Tab"`, `"Meta+z"`), and text typed with `{ "do": "type", "text": "2500" }`.
- A `label` target finds a field whose label holds it. Where it finds nothing (some drop-downs), use a selector: `{ "sel": "label:has-text(\"Fill style\") select" }`.
- Files. The script's browser has no file dialogs of its own, so a step that opens one names the file to give it, and a step that saves one names what to keep it as, both in `docs/learn/files/`: `{ "do": "menu", "path": ["File", "Open…"], "choose": "small-plan.vwx" }`, `{ "do": "menu", "path": ["File", "Export", "Export DXF"], "download": "small-plan.dxf" }`. Every file there is made by a script from an empty drawing (draw a small plan, save or export it), named `<what-it-is>.<ext>`, kept small, and never anyone's real work. A tutorial about opening a file has a first part of its script that makes the file, or uses one another script made.
- To hold a key during a click or drag, add `"with"`: `{ "do": "click", "world": [500, 500], "with": "Shift" }` (`"Alt"` is ⌥, `"Meta"` is ⌘).
- A mark points at a labelled field with `"field"` (`{ "field": "Length", "label": "1" }`), because `"label"` in a mark is its number.
- `"nth"` in a target counts from 1.
- A click or drag that starts on a point of the drawing (`world` or `at`) stops with an error if that point is under the view cube or a bar floating over the drawing: zoom or move the point so it is clear.
- Things on screen are found by their exact text (`"text": "Place"`, with `"in": ".th-panel"` to look inside one window), by a CSS selector (`"sel"`), or by their label for a field (`"label": "Latitude"`).
- `eval` runs JavaScript in the page to set a scene up quickly (the walls of a room, a few coloured shapes) before the part the tutorial is about. `L.add({ kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 }, { fill: "#e9c46a" })` adds a shape; `L.select(ids)` selects; `L.ids()` lists the layer's objects; `L.s` is the edit session, with every edit the editor has. Use `eval` to prepare, never to do the step the tutorial teaches: that step goes through the menu, tool or field the reader will use.
- When a step fails, run with `--debug` and look at the PNG named `...-FAILED-...`: it shows the screen at that moment.

## Finding things on screen

| What | How a shot script reaches it |
| --- | --- |
| The app menu | the `menu` step; open menus are `.menu-panel`, their rows `.menu-label` |
| A tool in the top bar | `{ "button": "Rectangle" }`; the tool sets button is `#btn-toolsets`; any tool by id with the `tool` step |
| 2D, 3D, Split | `#btn-plan`, `#btn-3d`, `#btn-split` (or the `view` step) |
| Undo, redo, fit, save | `#btn-undo`, `#btn-redo`, `#btn-fit`, `#btn-save` |
| The drawing | `#canvas` (`"clip": "canvas"`); places on it by `world` |
| The bars over the drawing | View bar `#viewbar`, Mode bar `#modebar` (a tool's modes and its hint), Snapping `#snapbar` |
| Palettes | the docks are `.dock-left` and `.dock-right`; a palette's tab by its text (`{ "text": "Object Info" }`, `"Attributes"`, `"Navigation"`, `"Resources"`), its inner tabs likewise (`"Shape"`, `"Data"`, `"Render"`, `"Layers"`, `"Classes"`) |
| A dialog | `.menu-dialog`; its buttons and fields by `text` and `label` with `"in": ".menu-dialog"` |
| A floating window (Studies, Stage windows) | `.th-panel` |
| The start screen | `#welcome`, with `#welcome-new`, `#welcome-open`, `#welcome-template` |

When you do not know what something is called, take a `--debug` run and look, or read the page: an `eval` step that returns `[...document.querySelectorAll("button")].map((b) => b.textContent.trim() || b.title).filter(Boolean)` lists the buttons on screen.

## The catalogue

`catalogue.tsv` has one row for every tutorial planned or written, tab separated:

```
slug	title	kind	area	tier	covers	needs	status
```

- `tier`: 1 for what a new user needs in their first week and Rodeo's headline features, 2 for what a regular user reaches for, 3 for specialist tools.
- `covers`: the menu path or `tool:<id>` the tutorial is about, or a few words for a task that spans several.
- `needs`: what its pictures need beyond an empty drawing: `3d`, `file` (a file to import), `account` (signing in), `model` (a building to work on), or empty.
- `status`: `planned` or `written`.

When you write a tutorial, set its row to `written`. Check `related` slugs against this file.
