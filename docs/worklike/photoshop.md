# Photoshop layout

| | |
|---|---|
| Look | `web/src/app/looks/photoshop.ts` (keys in the look; stylesheet `photoshop.css`) |
| Application | Adobe Photoshop 2026, Windows and macOS (both columns of the list) |
| Source | [Photoshop keyboard shortcuts (PDF, helpx.adobe.com)](https://helpx.adobe.com/content/dam/help/en/photoshop/using/default-keyboard-shortcuts/photoshop-keyboard-shortcuts.pdf), 32 pages, read as text |
| Last checked | 2026-12-21 |

Photoshop's own default keys from its PDF: the commonly used shortcuts, the function keys, the Select tools table, View images, Select and move objects, the painting keys and the Layers panel's Ctrl keys. The long panel and filter tables are left out one key at a time (see Open questions). `toolKeys: "own"` is set, so Rodeo's letters don't pick tools here: each Photoshop tool letter picks the tool its toolbar slot shows, and Shift with it goes to the next tool in that slot.

## Keys

### Tools

- [x] ✅ **Move** — V — Rodeo: Selection tool, which picks and moves objects and pixels (Move and Path Selection share it)
- [x] ✅ **Artboard** — V — Rodeo: Artboard tool, in the Move slot (Shift+V goes between it and Move)
- [x] ✅ **Rectangular Marquee** — M — Rodeo: Rectangular marquee; Shift+M cycles to Elliptical Marquee
- [x] ✅ **Elliptical Marquee** — M — Rodeo: Elliptical marquee
- [x] ✅ **Lasso** — L — Rodeo: Lasso; Shift+L cycles Polygonal and Magnetic Lasso
- [x] ✅ **Polygonal Lasso** — L — Rodeo: Polygonal lasso
- [x] ✅ **Magnetic Lasso** — L — Rodeo: Magnetic lasso (its Alt-drag switch is under Habits)
- [x] ✅ **Magic Wand** — W — Rodeo: Magic Wand; Shift+W cycles Quick Selection and Object Selection
- [x] ✅ **Quick Selection** — W — Rodeo: Quick Selection
- [x] ✅ **Object Selection** — W — Rodeo: Object Selection
- [x] ✅ **Crop** — C — Rodeo: Crop; Shift+C cycles Perspective Crop, Slice and Slice Select
- [x] ✅ **Perspective Crop** — C — Rodeo: Perspective Crop
- [x] ✅ **Slice** — C — Rodeo: Slice
- [x] ✅ **Slice Select** — C — Rodeo: Slice Select
- [x] ✅ **Frame** — K — Rodeo: Frame tool
- [x] ✅ **Eyedropper** — I — Rodeo: Eyedropper; Shift+I cycles Color Sampler, Ruler and Note (and two Rodeo tools the list has no row for, see Open questions)
- [x] ✅ **Color Sampler** — I — Rodeo: Color Sampler
- [x] ✅ **Ruler** — I — Rodeo: Ruler
- [x] ✅ **Note** — I — Rodeo: Note
- [x] ✅ **Spot Healing Brush** — J — Rodeo: Spot Healing Brush; Shift+J cycles Healing Brush, Patch, Content-Aware Move and Red Eye
- [x] ✅ **Healing Brush** — J — Rodeo: Healing Brush
- [x] ✅ **Patch** — J — Rodeo: Patch
- [x] ✅ **Content-Aware Move** — J — Rodeo: Content-Aware Move
- [x] ✅ **Red Eye** — J — Rodeo: Red Eye
- [x] ✅ **Brush** — B — Rodeo: Brush; Shift+B cycles Pencil, Color Replacement and Mixer Brush
- [x] ✅ **Pencil** — B — Rodeo: Pencil
- [x] ✅ **Color Replacement** — B — Rodeo: Color Replacement
- [x] ✅ **Mixer Brush** — B — Rodeo: Mixer Brush
- [x] ✅ **Clone Stamp** — S — Rodeo: Clone Stamp; Shift+S cycles Pattern Stamp
- [x] ✅ **Pattern Stamp** — S — Rodeo: Pattern Stamp
- [x] ✅ **History Brush** — Y — Rodeo: History Brush; Shift+Y cycles Art History Brush
- [x] ✅ **Art History Brush** — Y — Rodeo: Art History Brush
- [x] ✅ **Eraser** — E — Rodeo: Eraser; Shift+E cycles Background Eraser and Magic Eraser
- [x] ✅ **Background Eraser** — E — Rodeo: Background Eraser
- [x] ✅ **Magic Eraser** — E — Rodeo: Magic Eraser
- [x] ✅ **Gradient** — G — Rodeo: Gradient; Shift+G cycles Paint Bucket and 3D Material Drop
- [x] ✅ **Paint Bucket** — G — Rodeo: Paint Bucket
- [x] ✅ **Dodge** — O — Rodeo: Dodge; Shift+O cycles Burn and Sponge
- [x] ✅ **Burn** — O — Rodeo: Burn
- [x] ✅ **Sponge** — O — Rodeo: Sponge
- [x] ✅ **Pen** — P — Rodeo: Pen (its Bézier polyline); Shift+P cycles Freeform Pen and Curvature Pen
- [ ] 🟡 **Freeform Pen** — P — Rodeo: Freeform Pen (freehand, medium)
- [ ] 🟡 **Curvature Pen** — P — Rodeo: Rodeo's cubic polyline stands in; it is not a curvature pen
- [x] ✅ **Horizontal Type** — T — Rodeo: Text; Shift+T cycles Vertical Type, Vertical Type Mask and Horizontal Type Mask
- [x] ✅ **Vertical Type** — T — Rodeo: Vertical Type
- [x] ✅ **Horizontal Type Mask** — T — Rodeo: Horizontal Type Mask
- [x] ✅ **Vertical Type Mask** — T — Rodeo: Vertical Type Mask
- [ ] 🟡 **Path Selection** — A — Rodeo: its Selection tool stands in (it picks objects, not paths); Shift+A cycles Direct Selection
- [x] ✅ **Direct Selection** — A — Rodeo: Direct Selection (reshape the vertices)
- [x] ✅ **Rectangle** — U — Rodeo: Rectangle; Shift+U cycles Ellipse, Triangle, Polygon, Line and Custom Shape
- [x] ✅ **Ellipse** — U — Rodeo: Ellipse
- [x] ✅ **Polygon** — U — Rodeo: Polygon
- [x] ✅ **Line** — U — Rodeo: Line
- [x] ✅ **Custom Shape** — U — Rodeo: Custom Shape
- [x] ✅ **Hand** — H — Rodeo: Pan (Rotate View is R, in the same slot; Shift+H has no second tool to go to)
- [ ] 🟡 **Rotate View** — R — Rodeo: Rotate Plan, which turns the plan; Photoshop turns the view on screen
- [x] ✅ **Zoom** — Z — Rodeo: Zoom
- [x] ✅ **Quick Mask** — Q — Rodeo: Quick Mask toggle (the toolbox's foot)
- [x] ✅ **Default colours** — D — Rodeo: default foreground and background colours
- [x] ✅ **Switch colours** — X — Rodeo: swaps the foreground and background colours
- [ ] ➖ **Liquify filter** — Shift+Ctrl+X (Mac Shift+Command+X) — Rodeo: — — Rodeo has no Liquify

Photoshop's rows with no key shown (Single Row and Single Column Marquee, Add, Delete and Convert Point, Blur, Sharpen, Smudge) have no line here.

### Menu commands

- [x] ✅ **Deselect** — Ctrl+D (Mac Command+D) — Rodeo: Edit › Select None (on pixels, Pixel Selection › Deselect)
- [x] ✅ **Undo** — Ctrl+Z (Mac Command+Z) — Rodeo: Edit › Undo
- [x] ✅ **Redo** — Ctrl+Shift+Z (Mac Command+Shift+Z) — Rodeo: Edit › Redo
- [ ] ⛔ **Free Transform** — Ctrl+T (Mac Command+T) — Rodeo: — — the browser keeps Ctrl+T (a new tab)
- [x] ✅ **Layer via Copy** — Ctrl+J (Mac Command+J) — Rodeo: Modify › Bitmap › Layer via Copy
- [x] ✅ **Layer via Cut** — Ctrl+Shift+J (Mac Command+Shift+J) — Rodeo: Modify › Bitmap › Layer via Cut
- [x] ✅ **Group layers** — Ctrl+G (Mac Command+G) — Rodeo: Modify › Group
- [x] ✅ **Ungroup layers** — Ctrl+Shift+G (Mac Command+Shift+G) — Rodeo: Modify › Ungroup
- [x] ✅ **Merge visible layers** — Ctrl+Shift+E (Mac Command+Shift+E) — Rodeo: Modify › Bitmap › Merge Visible
- [ ] 🟡 **Merge layers** — Ctrl+E (Mac Command+E) — Rodeo: Modify › Bitmap › Merge Down. Photoshop merges every highlighted layer; Rodeo merges the layer into the one below
- [ ] ➖ **Merge a copy of all visible layers into the target layer** — Ctrl+Shift+Alt+E (Mac Command+Shift+Option+E) — Rodeo: — — no merged copy
- [ ] ➖ **Create or release a clipping mask** — Ctrl+Alt+G (Mac Command+Option+G) — Rodeo: — — no clipping masks
- [ ] 🟡 **Select all layers** — Ctrl+Alt+A (Mac Command+Option+A) — Rodeo: Edit › Select All, which takes every object (Rodeo's layers are its objects)
- [x] ✅ **Move target layer down** — Ctrl+[ (Mac Command+[) — Rodeo: Modify › Send Backward (Rodeo's Edit Group key ⌘[ is taken in this layout)
- [x] ✅ **Move target layer up** — Ctrl+] (Mac Command+]) — Rodeo: Modify › Send Forward (Rodeo's Exit Group key ⌘] is taken here)
- [x] ✅ **Move layer to bottom** — Ctrl+Shift+[ (Mac Command+Shift+[) — Rodeo: Modify › Send to Back
- [x] ✅ **Move layer to top** — Ctrl+Shift+] (Mac Command+Shift+]) — Rodeo: Modify › Send to Front
- [x] ✅ **Black & White** — Ctrl+Alt+Shift+B (Mac Command+Option+Shift+B) — Rodeo: Modify › Bitmap › Adjustments › Black & White…
- [x] ✅ **Curves** — Ctrl+M (Mac Command+M) — Rodeo: Modify › Bitmap › Adjustments › Curves…
- [ ] 🟡 **Fill dialog** — Shift+Backspace (Mac Shift+Delete) — Rodeo: Modify › Bitmap › Fill…, bound to Shift+Backspace and Shift+Delete. Not seen opening on an empty drawing, so the dialog itself is unchecked
- [ ] 🟡 **Fill on the background or a standard layer** — Backspace (Mac Delete) — Rodeo: Backspace and Delete clear the selected pixels, or delete the selected objects (Modify › Bitmap › Clear). Photoshop opens its Fill dialog here
- [ ] ⬜ **Fill with the foreground colour** — Alt+Backspace (Mac Option+Delete) — Rodeo: — — Rodeo's Fill… opens its dialog only; no one-key fill is keyed
- [ ] ⬜ **Fill with the background colour** — Ctrl+Backspace (Mac Command+Delete) — Rodeo: — — the same: no one-key fill is keyed
- [x] ✅ **Select Inverse** — Shift+F7 — Rodeo: Modify › Bitmap › Pixel Selection › Inverse
- [x] ✅ **Feather selection** — Shift+F6 — Rodeo: Modify › Bitmap › Pixel Selection › Modify › Feather…
- [x] ✅ **Cut** — F2 — Rodeo: Edit › Cut (takes pixels when pixels are selected, as Ctrl+X does)
- [x] ✅ **Copy** — F3 — Rodeo: Edit › Copy (pixels, as Ctrl+C does)
- [x] ✅ **Paste** — F4 — Rodeo: Edit › Paste (pixels, as Ctrl+V does)
- [x] ✅ **Help** — F1 — Rodeo: Help › User Guide
- [x] ✅ **Color panel** — F6 — Rodeo: the Color palette (Swatches is its tab)
- [x] ✅ **Layers panel** — F7 — Rodeo: the Layers list (Rodeo's Navigation palette, with Channels as its tab)
- [x] ✅ **Info panel** — F8 — Rodeo: the Info palette
- [ ] ➖ **Brush panel** — F5 — Rodeo: — — no brush panel. Note the browser reloads on F5 (⛔), so the key itself can't be bound
- [ ] ⛔ **Fill, Shift+F5** — Shift+F5 — Rodeo: — — the browser keeps Shift+F5 (hard reload); Fill is on Shift+Backspace
- [ ] ⛔ **Revert** — F12 — Rodeo: — — the browser keeps F12 (developer tools). Rodeo's File › Revert has no key
- [ ] ➖ **Actions panel** — F9 — Rodeo: — — no actions panel
- [ ] ⛔ **Show or hide the selection on type** — Ctrl+H (Mac Command+H) — Rodeo: — — the browser keeps Ctrl+H
- [ ] ⛔ **Cycle through open documents** — Ctrl+Tab and Shift+Ctrl+Tab (Mac Control+Tab) — Rodeo: — — the browser switches its own tabs
- [ ] ⛔ **Close a file and open Bridge** — Shift+Ctrl+W (Mac Shift+Command+W) — Rodeo: — — the browser keeps Ctrl+W
- [ ] ➖ **Close all open documents other than the current one** — Ctrl+Alt+P (Mac Command+Option+P) — Rodeo: — — its Close All closes every document; there is no close-the-others command
- [x] ✅ **Magnify 100%** — Ctrl+1 (Mac Command+1) — Rodeo: View › Normal Scale
- [x] ✅ **Fit in view** — Ctrl+0 (Mac Command+0) — Rodeo: View › Fit to Window
- [x] ✅ **Zoom in** — Ctrl+= (Mac Command+=) — Rodeo: View › Zoom In. The list writes Ctrl++; the = key is the same key without Shift
- [x] ✅ **Zoom out** — Ctrl+- (Mac Command+-) — Rodeo: View › Zoom Out
- [ ] ➖ **Toggle auto-select** — Ctrl+click (Mac Command+click) with the Move tool — Rodeo: — — the Selection tool has no auto-select option; Ctrl-click in the Layers list adds to the selection instead

### Other keys

- [x] ✅ **Decrease brush size** — [ — Rodeo: the painting tool's size (any painting tool with a size)
- [x] ✅ **Increase brush size** — ] — Rodeo: the painting tool's size
- [x] ✅ **Decrease brush hardness** — { — Rodeo: the painting tool's hardness, a step of 25 (Rodeo's step)
- [x] ✅ **Increase brush hardness** — } — Rodeo: the painting tool's hardness, a step of 25
- [ ] ➖ **Previous and next brush** — , and . — Rodeo: — — no brush presets to step through
- [ ] ➖ **First and last brush** — < and > — Rodeo: — — no brush presets
- [ ] ➖ **Rotate the brush tip** — Left and Right arrow (Shift for 15°) — Rodeo: — — brushes have no angle
- [ ] ➖ **Switch the brush between paint and erase** — hold ~ (tilde) — Rodeo: — — no paint/erase toggle on the brush. Rodeo's plain ` opens Smart Options
- [ ] 🟡 **Set the opacity of the painting tool** — 0 to 9 (0 = 100%, 1 = 10%) — Rodeo: the painting tool's opacity when a painting tool is picked. One digit at a time: Photoshop's 4 then 5 quickly for 45% is not built. With another tool 0 fits the view and 3 toggles 3D, as Rodeo does
- [ ] ➖ **Set the flow of the painting tool** — Shift+0 to Shift+9 — Rodeo: — — the paint tool has a flow setting but no key for it
- [ ] ➖ **Mixer Brush wet and mix** — Alt+Shift+number, and 0 0 — Rodeo: — — no mixer keys
- [ ] ➖ **Cycle the blending modes** — Shift+ + and Shift+ - — Rodeo: — — no blend-mode key for the brush
- [ ] ➖ **Set the blending mode** — Shift+Alt+N, I, Q, R, K, M, B, A, G, S, D, W, O, F, H, V, J, Z, L, E, X, U, C, T, Y (Mac Shift+Option) — Rodeo: — — no blend-mode keys
- [ ] ➖ **Lock transparent pixels** — / (forward slash) — Rodeo: — — Rodeo's Modify › Lock locks objects, not transparency
- [ ] ➖ **Canvas colour** — Space+F and Space+Shift+F — Rodeo: — — no canvas colour setting
- [x] ✅ **Hide the toolbox, options bar and panels** — Tab (the brief's habit; the PDF gives Tab for moving between fields) — Rodeo: Tab hides the panels (togglePanels)
- [x] ✅ **Hide the palettes on the right** — Shift+Tab (not in the PDF) — Rodeo: Shift+Tab hides the right-hand palettes
- [x] ✅ **Screen modes forward** — F — Rodeo: Standard, then Menu Bar, then Full Screen, in turn
- [x] ✅ **Screen modes back** — Shift+F — Rodeo: the same three in reverse (added in this pass; tested)
- [ ] ➖ **Select the layer above** — Alt+. (Mac Option+.) — Rodeo: — — no top-layer key
- [ ] ➖ **Select the layer below** — Alt+, (Mac Option+,) — Rodeo: — — no bottom-layer key
- [ ] ➖ **Select the next layer down or up** — Alt+[ and Alt+] — Rodeo: — — no layer-step key
- [ ] ➖ **Fit the layer to the screen** — Alt-click the layer — Rodeo: — — a click in the Layers list only selects and drags
- [ ] ➖ **Show only this layer** — right-click the eye (Mac Control-click) — Rodeo: — — the eye toggles on a click only
- [ ] ➖ **Show or hide all the other layers** — Alt-click the eye (Mac Option-click) — Rodeo: — — as above
- [ ] ➖ **Load a layer's transparency as a selection** — Ctrl-click the layer thumbnail (Mac Command-click) — Rodeo: — — thumbnails don't select; Modify › Bitmap › Pixel Selection › Load Selection… is the dialog
- [ ] ➖ **Add to, subtract from or intersect with a selection by thumbnail** — Ctrl-click, Ctrl+Alt-click, Ctrl+Shift+Alt-click the thumbnail — Rodeo: — — as above
- [x] ✅ **Select contiguous layers** — Shift-click — Rodeo: the Layers list; Shift-click picks the range
- [x] ✅ **Select discontiguous layers** — Ctrl-click (Mac Command-click) — Rodeo: the Layers list; Ctrl-click adds or removes one
- [x] ✅ **Rename a layer** — double-click the layer name — Rodeo: the Layers list renames on a double-click

## Habits

Mouse moves, double-clicks, keys pressed twice or held, and the like.

- [x] ✅ **Hold Space for the Hand** — Space held, then drag — Rodeo: Space held pans while dragging, with any tool picked
- [ ] ➖ **Zoom with Ctrl+Space and Alt+Space** — Ctrl+Space in, Alt+Space out (the brief's habit; not in the PDF) — Rodeo: — — Space is the pan key with Ctrl or Alt held too, so no zoom (read in tools.ts; not played)
- [ ] ➖ **Space-drag moves the zoom marquee** — Space-drag with the Zoom tool — Rodeo: — — no zoom marquee
- [ ] ➖ **Zoom into an area by Ctrl-dragging the Navigator** — Ctrl-drag over the preview in the Navigator — Rodeo: — — no Navigator
- [ ] ➖ **Hold H to zoom temporarily** — hold H, then click and hold — Rodeo: — — a letter key switches the tool and stays switched; no hold-to-use
- [ ] ➖ **A held key switches tool for as long as it is held** — any tool letter, held — Rodeo: — — keys switch and stay switched
- [x] ✅ **Shift-cycle a toolbar slot** — Shift+letter, repeated — Rodeo: the slot's tools in turn (see Tools above)
- [ ] 🟡 **Open a slot's hidden tools** — press and hold a slot for a moment, or Alt-click it — Rodeo: a press held 300 ms, or a right-click, opens the flyout; Alt-click doesn't
- [x] ✅ **Eyedropper Alt-click sets the background colour** — Eyedropper + Alt-click — Rodeo: Alt-click sets the background (raster/paint/tool.ts; read in code, not played)
- [x] ✅ **Clone Stamp Alt-click sets the source** — Alt-click (the brief's habit; not in the PDF) — Rodeo: Alt-click sets the clone source (raster/paint/retouchStamp.ts; read in code, not played)
- [ ] ➖ **A painting tool Alt-click picks the foreground colour** — any painting tool + Alt-click — Rodeo: — — only the Eyedropper samples with Alt
- [x] ✅ **Shift-click joins points with a straight line** — any painting tool + Shift-click — Rodeo: a Shift-click draws a straight line from the last stroke (raster/paint/tool.ts; read in code, not played)
- [x] ✅ **Shift constrains a stroke to 45°** — Shift-drag with a painting tool (the brief's habit) — Rodeo: Shift constrains a paint stroke (raster/paint/tool.ts)
- [x] ✅ **Add to a selection** — any selection tool + Shift-drag — Rodeo: pixel selection tools add on Shift (raster/select/tool.ts)
- [x] ✅ **Subtract from a selection** — any selection tool + Alt-drag — Rodeo: pixel selection tools subtract on Alt
- [x] ✅ **Intersect a selection** — Shift+Alt-drag (not Quick Selection) — Rodeo: Shift+Alt intersects
- [x] ✅ **Constrain a marquee to a square or circle** — Shift-drag — Rodeo: Shift makes a square or circle
- [x] ✅ **Draw a marquee from its centre** — Alt-drag — Rodeo: Alt draws from the middle
- [ ] ➖ **Alt-drag duplicates with the Move tool** — Move + Alt-drag — Rodeo: — — Alt-drag on an object doesn't copy; Move copy is a command
- [ ] ➖ **Ctrl held switches to Move from another tool** — Ctrl held (not with Hand, Path, Shape or Pen) — Rodeo: — — Ctrl does not switch tools; Ctrl-click in the Layers list is the toggle
- [ ] ➖ **Ctrl+Arrow moves a layer one pixel when nothing is selected** — Ctrl+Arrow — Rodeo: — — arrows move a selection only
- [ ] 🟡 **Arrow keys nudge the selection** — arrows; Shift for ten — Rodeo: a pixel selection moves a pixel (Shift, ten); objects move by the grid step
- [x] ✅ **Escape cancels a gesture and keeps the tool** — Esc — Rodeo: Esc ends a gesture, and the tool stays (escapeKeepsTool). The dialogs' Esc was not played
- [ ] ➖ **Double-click the Hand to fit; double-click the Zoom for 100%** — double-click — Rodeo: — — neither tool has a double-click (not played; Ctrl+0 and Ctrl+1 are keyed)

## Open questions

- **Keys this layout binds that the list does not give** (kept, not checked against the PDF): Ctrl+S, Ctrl+O, Ctrl+P, Ctrl+K, Ctrl+X, Ctrl+C, Ctrl+V and Ctrl+A (general keys, not in the list), Ctrl+Shift+V (Paste in Place), Ctrl+I (Invert the image; the list's Ctrl+I is Invert a layer mask, which Rodeo has no masks for), Ctrl+L, Ctrl+U, Ctrl+B, Ctrl+Shift+U, Ctrl+Alt+I, Ctrl+Alt+C, Ctrl+Shift+L, Ctrl+Alt+Shift+L, Ctrl+Shift+B, Ctrl+Alt+F, Ctrl+R, Ctrl+Shift+D and Ctrl+Shift+I.
- **The function-key table on a Mac** needs Fn held for F1 to F12, as the PDF's note says.
- **Tables left out, panel by panel** (no line per key): Puppet Warp, Select and Mask, Filter Gallery, Liquify (its tool keys and Alt+tool, and Shift+Ctrl+X's filter), Vanishing Point, Curves beyond Ctrl+M (the point keys and Alt+2 to Alt+5), Edit Paths, Animation Frames, Actions, Adjustment Layers, the Brush, Channels, Clone Source, Color, History, Info, Layer Comps, Paths, Swatches, Extract and Pattern Maker, Select and Edit Text, Format Type, Slice and Optimize, and the Layers table's layer-mask and filter-mask keys. Rows repeated in each of those tables (Free Transform, Fit layer, New layer via copy, and so on) are covered once, where they appear in the commonly used list.
- **Tools in Rodeo's slots with no key row in the list**: Count and 3D Material Eyedropper (in the Eyedropper slot), 3D Material Drop (Gradient), Remove (Spot Healing), Triangle (Rectangle), and the Rotate Plan and Path Selection stand-ins. They are reached by the slot's letter and have no line.
- **Ctrl+[ and Ctrl+]** take Rodeo's Edit Group and Exit Group keys in this layout.
- **Ctrl+Space and Alt+Space** are the brief's habit; the PDF does not give them. They are listed as ➖ above with the reason.
- **Not played**: Fill on an empty drawing did not open its dialog, so Shift+Backspace and Shift+Delete were checked only as keys that reach the command. The eyedropper and clone Alt-clicks, the Shift-line, and the 45° constraint were read in code, not played. Esc in dialogs, Enter in the toolbar's first field, and Alt to change Cancel to Reset were not checked.
- **Unreadable in the PDF text**: no key was unreadable. The one judgement made was that Ctrl++ and Ctrl+= are the same zoom key, and that Ctrl+Shift+[ and Ctrl+Shift+] are the brackets, as the layers table writes them.

## Next

1. Engine: a key held to switch tools for as long as it is held (H, Z and the rest), which needs the controller to act on key up as well as key down.
2. Engine: Ctrl+Space and Alt+Space to zoom, and Alt-drag with the Selection tool to copy an object (Move copy is a command, not a drag).
3. Engine: the paint tool's flow and blend mode as keys (Shift+digit, Shift+Alt+letter), and single-key opacity steps (4 then 5 for 45%).
4. Keys: Alt+Backspace and Ctrl+Backspace (fill with the foreground or background colour) once Rodeo has a one-key fill; the dialog path works today with Shift+Backspace.
5. Engine: the Layers panel's Alt-click eye, thumbnail selection, and the Alt+[ and Alt+] and Alt+. and Alt+, layer steps.
6. Engine: the brush's paint/erase toggle (hold ~), brush presets (, . < >), and brush rotation by the arrows.
7. Layers: a clipping mask (Ctrl+Alt+G) and a merged copy of the visible layers (Ctrl+Shift+Alt+E) are the layer commands Rodeo lacks.
