# Illustrator layout

| | |
|---|---|
| Look | `web/src/app/looks/illustrator.ts` |
| Application | Adobe Illustrator 2026 (Windows; Mac keys where they differ) |
| Source | [Default keyboard shortcuts for Illustrator, Adobe's page](https://helpx.adobe.com/illustrator/desktop/get-started/preferences-and-settings/default-keyboard-shortcuts-for-illustrator.html). Adobe's helpx pages refuse automated fetches from here (403), so the list was copied in a browser and given to the checker as text; the text stops partway through its last row. |
| Last checked | 2026-12-21 |

The layout covers every tool letter in Adobe's select-tools table that Rodeo has a tool for, the Ctrl/⌘ file, edit, object, type, select and view keys that Rodeo has a command for, and the fill and stroke keys. Rodeo's own tool letters are off here (`toolKeys: "own"`), so a letter Adobe doesn't use picks nothing. The biggest gaps are the tools Rodeo has no equivalent for (Shape Builder, Blend, Mesh, Live Paint, Perspective Grid, Width, Warp, Free Transform, Symbol Sprayer, Column Graph, Slice, Blob Brush, the artboard tool) and the Paste in Front, Paste at Back and last-used-selection keys.

## Keys

### Tools

- [x] ✅ **Selection tool** — V — Rodeo: Selection tool
- [x] ✅ **Direct Selection tool** — A — Rodeo: Direct Selection tool (Reshape, vertices)
- [x] ✅ **Magic Wand tool** — Y — Rodeo: Magic Wand tool
- [x] ✅ **Lasso tool** — Q — Rodeo: Lasso tool; Alt-drag is Rodeo's touch mode, not Adobe's subtract (see Habits)
- [x] ✅ **Pen tool** — P — Rodeo: Pen tool
- [x] ✅ **Curvature tool** — Shift+` (Mac Shift+`) — Rodeo: Curvature tool
- [ ] ➖ **Blob Brush tool** — Shift+B — Rodeo: — — Rodeo's Paintbrush (B) is not a blob brush
- [x] ✅ **Add Anchor Point tool** — + — Rodeo: Add Anchor Point tool
- [x] ✅ **Delete Anchor Point tool** — - — Rodeo: Delete Anchor Point tool
- [x] ✅ **Anchor Point tool** — Shift+C — Rodeo: Anchor Point tool
- [x] ✅ **Type tool** — T — Rodeo: Type tool
- [ ] ➖ **Touch Type tool** — Shift+T — Rodeo: — — none
- [x] ✅ **Line Segment tool** — \ — Rodeo: Line tool
- [x] ✅ **Rectangle tool** — M — Rodeo: Rectangle tool
- [x] ✅ **Ellipse tool** — L — Rodeo: Ellipse tool
- [x] ✅ **Paintbrush tool** — B — Rodeo: Paintbrush tool
- [x] ✅ **Pencil tool** — N — Rodeo: Pencil tool
- [ ] ➖ **Shaper tool** — Shift+N — Rodeo: — — none
- [x] ✅ **Rotate tool** — R — Rodeo: Rotate tool
- [x] ✅ **Reflect tool** — O — Rodeo: Reflect tool
- [ ] 🟡 **Scale tool** — S — Rodeo: Scale tool is keyed to Modify › Scale Objects…, a dialog, not a drag tool
- [ ] ➖ **Warp tool** — Shift+R — Rodeo: — — none
- [ ] ➖ **Width tool** — Shift+W — Rodeo: — — none (the variable width points are not in Rodeo)
- [ ] ➖ **Free Transform tool** — E — Rodeo: — — none; E is unbound here
- [ ] ➖ **Shape Builder tool** — Shift+M — Rodeo: — — none (Rodeo's Pathfinder-type commands are menu commands, not a tool)
- [ ] ➖ **Perspective Grid tool** — Shift+P — Rodeo: — — none
- [ ] ➖ **Perspective Selection tool** — Shift+V — Rodeo: — — none
- [ ] ➖ **Symbol Sprayer tool** — Shift+S — Rodeo: — — Rodeo's symbol tool places one symbol; it does not spray a set
- [ ] ➖ **Column Graph tool** — J — Rodeo: — — none
- [ ] ➖ **Mesh tool** — U — Rodeo: — — none
- [x] ✅ **Gradient tool** — G — Rodeo: Gradient tool
- [x] ✅ **Eyedropper tool** — I — Rodeo: Eyedropper tool
- [ ] ➖ **Blend tool** — W — Rodeo: — — none (Object › Blend is not in Rodeo's menus)
- [ ] ➖ **Live Paint Bucket tool** — K — Rodeo: — — none (no Live Paint)
- [ ] ➖ **Live Paint Selection tool** — Shift+L — Rodeo: — — none
- [ ] ➖ **Slice tool** — Shift+K — Rodeo: — — Rodeo's Slice tool is Photoshop's and works on raster drawings only
- [x] ✅ **Eraser tool** — Shift+E — Rodeo: Eraser tool
- [x] ✅ **Scissors tool** — C — Rodeo: Scissors tool
- [x] ✅ **Hand tool** — H — Rodeo: Hand tool
- [x] ✅ **Zoom tool** — Z — Rodeo: Zoom tool
- [ ] ➖ **Artboard tool** — Shift+O — Rodeo: — — Rodeo's artboard tool (pxartboard) belongs to the Photoshop raster tools; there is no vector artboard tool. "Create new artboards" (Shift+O) is the same key, see Other keys

Rodeo's own key here that Adobe doesn't list: Shift+H is Rodeo's Rotate View tool, kept (Adobe doesn't use Shift+H).

### Menu commands

- [x] ✅ **Undo** — Ctrl+Z — Rodeo: Edit › Undo
- [x] ✅ **Redo** — Shift+Ctrl+Z — Rodeo: Edit › Redo
- [x] ✅ **Cut** — Ctrl+X — Rodeo: Edit › Cut
- [x] ✅ **Copy** — Ctrl+C — Rodeo: Edit › Copy
- [x] ✅ **Paste** — Ctrl+V — Rodeo: Edit › Paste
- [ ] ➖ **Paste in Front** — Ctrl+F — Rodeo: — — none
- [ ] ➖ **Paste at Back** — Ctrl+B — Rodeo: — — none; Ctrl+B is left unbound
- [x] ✅ **Paste in Place** — Shift+Ctrl+V — Rodeo: Edit › Paste in Place. Adobe's "Paste in place on the active artboard" (Ctrl+Shift+V in the view table) is the same key and the same command here
- [ ] ➖ **Paste on All Artboards** — Alt+Shift+Ctrl+V — Rodeo: — — none
- [x] ✅ **Check Spelling** — Ctrl+I — Rodeo: Text › Check Spelling…. Ctrl+I was Rodeo's Object Info (⌘I in its own menus); this layout takes it for the spelling check
- [ ] ➖ **Color Settings** — Shift+Ctrl+K — Rodeo: — — none
- [x] ✅ **Keyboard Shortcuts** — Alt+Shift+Ctrl+K — Rodeo: Help › Keyboard Shortcuts…
- [x] ✅ **Preferences** — Ctrl+K — Rodeo: Edit › Preferences…
- [ ] ⛔ **Create a document** — Ctrl+N — Rodeo: — — the browser keeps Ctrl+N (a new window)
- [ ] ⛔ **Create a document from a template** — Shift+Ctrl+N — Rodeo: — — the browser keeps Shift+Ctrl+N (a new incognito window in Chrome); File › New from Template… has no key here
- [ ] ➖ **Create a document without the New Document dialog box** — Alt+Ctrl+N — Rodeo: — — not checked whether File › New skips its dialog; left unbound
- [x] ✅ **Open a document** — Ctrl+O — Rodeo: File › Open…
- [ ] ➖ **Place a file** — Shift+Ctrl+P — Rodeo: — — File › Import is a submenu of importers, with no single place command
- [x] ✅ **File Information** — Alt+Shift+Ctrl+I — Rodeo: File › File Info…
- [x] ✅ **Document Setup** — Alt+Ctrl+P — Rodeo: File › Page Setup…, named Document Setup in this layout
- [ ] ➖ **Browse in Adobe Bridge** — Alt+Ctrl+O — Rodeo: — — none
- [ ] ⛔ **Close the document** — Ctrl+W — Rodeo: — — the browser keeps Ctrl+W
- [x] ✅ **Save** — Ctrl+S — Rodeo: File › Save
- [x] ✅ **Save As** — Shift+Ctrl+S — Rodeo: File › Save As…
- [x] ✅ **Save a copy** — Alt+Ctrl+S — Rodeo: File › Save a Copy As…
- [ ] ➖ **Save as script files** — Ctrl+F12 — Rodeo: — — none
- [ ] ➖ **Export for Screens** — Alt+Ctrl+E — Rodeo: — — File › Export is a submenu, not this dialog
- [ ] ➖ **Save for Web (Legacy)** — Alt+Shift+Ctrl+S — Rodeo: — — none
- [ ] ➖ **Package the document** — Alt+Shift+Ctrl+P — Rodeo: — — none
- [x] ✅ **Print** — Ctrl+P — Rodeo: File › Print…
- [ ] ⛔ **Quit Illustrator** — Ctrl+Q — Rodeo: — — the browser keeps Ctrl+Q
- [ ] ➖ **Lock guides** — Alt+Ctrl+; — Rodeo: — — Modify › Guides has no lock command
- [ ] ⬜ **Create guides** — Ctrl+5 — Rodeo: Modify › Guides › Make Guide exists, not keyed — not added until it is checked that Make Guide turns the selection into a guide
- [ ] ➖ **Release guides** — Alt+Ctrl+5 — Rodeo: — — Modify › Guides › Delete All Guides deletes them; it does not release them
- [ ] 🟡 **Show or hide guides** — Ctrl+; — Rodeo: Modify › Guides › Show Guides — keyed; whether it toggles was not pressed
- [x] ✅ **Show or hide Smart Guides** — Ctrl+U — Rodeo: View › Snap to Objects (named Smart Guides here)
- [ ] ⛔ **Show or hide Perspective Grid** — Ctrl+Shift+I — Rodeo: — — Chrome's developer tools take Ctrl+Shift+I
- [x] ✅ **Show grid** — Ctrl+' — Rodeo: View › Show Grid
- [x] ✅ **Snap to grid** — Shift+Ctrl+' — Rodeo: View › Snap to Grid (also Ctrl+Shift+")
- [ ] ➖ **Snap to point** — Alt+Ctrl+' — Rodeo: — — none

Zoom and view:

- [x] ✅ **View artwork at 100%** — Ctrl+1 — Rodeo: View › Normal Scale (named Actual Size here)
- [x] ✅ **Fit all artboards in the window** — Ctrl+Alt+0 — Rodeo: View › Fit to Window (named Fit All in Window here)
- [ ] 🟡 **Zoom in** — Ctrl++ (Ctrl+= also) — Rodeo: View › Zoom In — the browser may zoom the page on Ctrl+=, which was not checked
- [ ] 🟡 **Zoom out** — Ctrl+- — Rodeo: View › Zoom Out — the browser may zoom the page on Ctrl+-, which was not checked
- [ ] 🟡 **Show or hide artboard rulers** — Ctrl+R (Mac Command+Option+R) — Rodeo: View › Rulers — the Mac key is ⌘⌥R in Adobe's list; the browser may reload on Ctrl+R
- [ ] ➖ **Show or hide the bounding box** — Shift+Ctrl+B — Rodeo: — — none
- [x] ✅ **Hide unselected artwork** — Ctrl+Alt+Shift+3 — Rodeo: View › Show Selected Objects Only
- [ ] ➖ **Show or hide artboards** — Ctrl+Shift+H — Rodeo: — — none
- [ ] ➖ **Show transparency grid** — Shift+Ctrl+D — Rodeo: — — none
- [ ] ➖ **Switch screen modes** — F — Rodeo: — — Rodeo's F is Tools › Quick Search…; this layout leaves it, so F does not switch screen modes
- [ ] ➖ **Toggle Outline and GPU Preview** — Ctrl+Y — Rodeo: — — View › Rendering › Wireframe is a rendering mode, not this toggle
- [ ] ➖ **Toggle GPU and CPU Preview** — Ctrl+E — Rodeo: — — none
- [ ] ➖ **View Overprint Preview** — Alt+Shift+Ctrl+Y — Rodeo: — — none
- [ ] ➖ **View Pixel Preview** — Alt+Ctrl+Y — Rodeo: — — none
- [ ] ➖ **Exit the Artboard tool** — Esc — Rodeo: — — none (there is no artboard tool)

Selection and arrangement:

- [ ] ➖ **Switch to last-used selection tool** — Ctrl+` (Mac Command+`) — Rodeo: — — Rodeo has no last-used selection command
- [ ] ➖ **Switch between Direct Selection and Group Selection** — Alt (held) — Rodeo: — — no Group Selection tool
- [ ] ➖ **Select artwork on the active artboard** — Ctrl+Alt+A — Rodeo: — — none
- [x] ✅ **Select all** — Ctrl+A — Rodeo: Edit › Select All
- [x] ✅ **Deselect all** — Shift+Ctrl+A — Rodeo: Edit › Select None (named Deselect here)
- [x] ✅ **Reselect all** — Ctrl+6 — Rodeo: Edit › Previous Selection (named Reselect here)
- [ ] ➖ **Select the object above the current selection** — Alt+Ctrl+] — Rodeo: — — none
- [ ] ➖ **Select the object below the current selection** — Alt+Ctrl+[ — Rodeo: — — none
- [x] ✅ **Group** — Ctrl+G — Rodeo: Modify › Group
- [x] ✅ **Ungroup** — Shift+Ctrl+G — Rodeo: Modify › Ungroup
- [x] ✅ **Lock the selected artwork** — Ctrl+2 — Rodeo: Modify › Lock
- [x] ✅ **Unlock all locked artwork** — Alt+Ctrl+2 — Rodeo: Modify › Unlock (it unlocks all, as the menu names it)
- [ ] ➖ **Lock all deselected artwork** — Ctrl+Alt+Shift+2 — Rodeo: — — none
- [x] ✅ **Hide the selected artwork** — Ctrl+3 — Rodeo: View › Hide Selected Objects
- [x] ✅ **Show all hidden artwork** — Ctrl+Alt+3 — Rodeo: View › Unhide Objects (named Show All here)
- [x] ✅ **Bring to front** — Shift+Ctrl+] — Rodeo: Modify › Send to Front
- [x] ✅ **Bring forward** — Ctrl+] — Rodeo: Modify › Send Forward
- [x] ✅ **Send backward** — Ctrl+[ — Rodeo: Modify › Send Backward
- [x] ✅ **Send to back** — Shift+Ctrl+[ — Rodeo: Modify › Send to Back
- [ ] ➖ **Select only objects completely enclosed by the marquee** — E held while dragging the marquee — Rodeo: — — not keyed; the marquee selects the objects it wholly encloses, as Adobe's default does (not pressed)
- [x] ✅ **Join paths** — Ctrl+J — Rodeo: Modify › Join › Join. This replaces Modify › Compose, which Ctrl+J had here; Compose has no key now
- [ ] ➖ **Average paths** — Alt+Ctrl+J — Rodeo: — — none
- [ ] ➖ **Corner or smooth join** — Shift+Ctrl+Alt+J — Rodeo: — — none
- [ ] ➖ **Create a compound path** — Ctrl+8 — Rodeo: — — not checked whether Rodeo has a compound path command in its menus
- [ ] ➖ **Release a compound path** — Alt+Shift+Ctrl+8 — Rodeo: — — none in the menus read
- [ ] 🟡 **Repeat the last transformation** — Ctrl+D — Rodeo: Edit › Repeat Last Command — it repeats the last command, not only a transformation

Type:

- [x] ✅ **Align paragraph left** — Shift+Ctrl+L — Rodeo: Text › Justification › Left
- [x] ✅ **Align paragraph centre** — Shift+Ctrl+C — Rodeo: Text › Justification › Centre
- [x] ✅ **Align paragraph right** — Shift+Ctrl+R — Rodeo: Text › Justification › Right
- [ ] ➖ **Justify text left** — Shift+Ctrl+J — Rodeo: — — none
- [ ] ➖ **Justify all lines** — Shift+Ctrl+F — Rodeo: — — none

Fill and stroke:

- [x] ✅ **Toggle between fill and stroke** — X — Rodeo: fill and stroke toggle (fillStroke.ts)
- [x] ✅ **Set the default fill and stroke** — D — Rodeo: default fill and stroke
- [x] ✅ **Swap fill and stroke** — Shift+X — Rodeo: swap fill and stroke
- [x] ✅ **Gradient fill mode** — < (Shift+,) — Rodeo: gradient fill mode (fillStroke.ts). The "." key still does it too
- [x] ✅ **Color fill mode** — , — Rodeo: colour fill mode
- [x] ✅ **No stroke/fill mode** — / — Rodeo: no fill or stroke mode
- [ ] ➖ **Hide the gradient annotator** — Alt+Ctrl+G — Rodeo: — — none
- [ ] ➖ **Sample a colour with the Eyedropper** — Shift (held) with the Eyedropper — Rodeo: — — not checked; listed as a habit below
- [ ] ➖ **Add a new fill** — Ctrl+/ — Rodeo: — — none
- [ ] ➖ **Add a new stroke** — Ctrl+Alt+/ — Rodeo: — — none

Transform and objects:

- [ ] ➖ **Create new artboards** — Shift+O — Rodeo: — — none (see the Artboard tool)

## Habits

Mouse moves, double-clicks, keys pressed twice or held, and the like.

- [ ] 🟡 **Several layers at once in the Layers panel** — Ctrl-click or Shift-click rows — Rodeo: picks several, and a picked row's eye sets them all; whether Illustrator's eye does so is not checked
- [x] ✅ **Space held for the Hand tool** — Space — Rodeo: Space holds the pan (the Revit page found the same; not pressed again here)
- [x] ✅ **Shift-click adds to, and removes from, the selection** — Shift + click — Rodeo: Shift adds, and removes an object that is already selected (as the Revit page found; not pressed again here)
- [ ] ➖ **Alt-drag lasso subtracts from a selection** — Alt-drag with Lasso — Rodeo: — — Alt makes the lasso select what it touches, not subtract
- [ ] ➖ **Alt-drag duplicates the object (Selection tool)** — Alt-drag — Rodeo: — — the Selection tool's Alt-drag does not copy in the code; Move by Points and Mirror read Alt
- [ ] 🟡 **Arrow keys nudge by the keyboard increment** — Arrow keys — Rodeo: nudges along the screen by the grid step, not Adobe's keyboard increment
- [ ] 🟡 **Shift + arrow keys move ten times the increment** — Shift + Arrow keys — Rodeo: ten times the grid step (same difference as above)

## Open questions

- The vendor text is Adobe's list as copied by the coordinator (the first line of the file gives the URL above). I could not reach Adobe's pages from here: helpx returned 403 to WebFetch and to curl. The text stops at "Toggle line composer", the last row of the Type table, so that row and anything after it are unverified.
- Left out, as Adobe's list groups them under drawing modes, panels or tools Rodeo lacks: the Draw table (the keys pressed during a drag: sides, arc, spiral, grid dividers, the skew keys F, V, X, C); the Edit shapes table (the Alt tool switches for Pen, Add/Delete Anchor and Scissors, Pencil to Smooth, Knife Alt-drag, Pathfinder Alt shape modes, Shape Builder Alt-click, Blend and envelope keys Alt+Ctrl+B, Alt+Ctrl+Shift+W, Alt+Ctrl+M, Alt+Ctrl+C, Symbolism [ and ]); the Live Paint and variable-width tables (all of them, as Rodeo has neither); the Perspective keys (5 and 1 to 4, Ctrl+Alt-drag, Ctrl+D repeat in perspective); the Blob Brush and Bristle brush size keys ] and [; the Type table's arrow and word moves beyond the alignment keys.
- Not checked in the browser, so no line: Ctrl-click and Ctrl-double-click to select behind in isolation; double-click on the Hand tool (fit the artboard in the window) and on the Zoom tool (100%); double-click a tool for its options; double-click a group to isolate it; Shift constrains a drawn shape or the angle of a move (the draw tools read Shift in the code); Alt-click with Rotate, Scale, Reflect or Shear to set the origin; Ctrl (held) and Ctrl+Space, Ctrl+Alt+Space and Space-drag for temporary zoom; Alt-drag a guide to convert it and Ctrl+Shift-double-click to release it; Caps Lock for the lasso crosshair; Alt+C+O crop marks; the four document-group keys (Ctrl+F6 and the rest), which need a check of how Rodeo switches between open drawings.
- Ctrl+0 (Fit Artboard in Window) is not in Adobe's list, so the look's Ctrl+0 (View › Fit to Page Area) is not checked against it.
- Mac differences: Ctrl+R is Command+Option+R in Adobe's list; the look keys ⌘R, which is the browser's reload on a Mac, so the Mac key is not right. The other Mac keys in the list are the same keys with Command for Ctrl and Option for Alt, which is how the look already reads them.
- Shift+H is Rodeo's Rotate View tool. Adobe does not list it, so it is kept.
- The Ctrl+I binding takes Rodeo's Object Info key (⌘I in the Rodeo menus) in this layout. Object Info still opens from the Window menu.
- Ctrl+` (last-used selection tool) and Alt-held switches between the selection tools need a "last selection tool" command in Rodeo, which does not exist yet.

## Next

1. Paste in Front and Paste at Back (Ctrl+F, Ctrl+B): Rodeo needs the command, then a key.
2. Check Create Guides (Ctrl+5) and Show Guides (Ctrl+;) by pressing them over a drawing with a selected line.
3. Check the double-click habits (Hand, Zoom, tools, groups) and Ctrl-click for select-behind, and key them if Rodeo does them.
4. Last-used selection tool (Ctrl+`), which needs a command in Rodeo first.
5. The Blend, Shape Builder, Live Paint and Perspective Grid tools (➖ lines): the largest set of missing tools, each a feature for every layout.
