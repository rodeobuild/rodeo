# SketchUp layout

| | |
|---|---|
| Look | `web/src/app/looks/sketchup.ts` |
| Application | SketchUp 2026 (Trimble), Windows and Mac |
| Source | [SketchUp Help: Default Keyboard Shortcuts](https://help.sketchup.com/en/default-keyboard-shortcuts) (last updated 21 Oct 2026); habits and the in-tool modifiers from the [2026 Quick Reference Card, Windows](https://download.sketchup.com/QRC2026/HC-QRC2026-en-SU-windows.pdf) and [Mac](https://download.sketchup.com/QRC2026/HC-QRC2026-en-SU-mac.pdf) |
| Last checked | 2026-12-21 |

The layout covers SketchUp's Windows look: the menu bar, the Getting Started toolbar, the Large Tool Set down the left, the default tray on the right, and the status row with the Measurements box. Its biggest gaps are the Space key for Select (Space is Rodeo's held pan), the modifiers inside tools (Ctrl to copy, arrow keys to lock an axis), SketchUp's two-point arc, and Back Edges.

The help page's table gives one key per tool and no Mac difference; the card gives the in-tool keys, and on a Mac it swaps Ctrl for Option and Alt for Command.

## Keys

### Tools

- [ ] ⬜ **Select** — Spacebar — Rodeo: V picks Select; Space is held to pan — a tap can't pick Select until Space has an engine change
- [ ] ⬜ **Lasso Select** — Shift+Spacebar — Rodeo: the Lasso button sets Select's lasso mode; no key, for the same Space reason
- [ ] 🟡 **Paint Bucket** — B — Rodeo: Attribute Mapping, which fills by dragging handles on a face; Ctrl (fill all adjacent), Shift (replace in the model) and Alt (sample) are not in Rodeo
- [ ] 🟡 **Eraser** — E — Rodeo: Edit › Delete, which deletes the selection; there is no click-to-erase tool, and Ctrl (soften), Shift (hide) and Alt (unsoften) are not in Rodeo
- [x] ✅ **Line** — L — Rodeo: Line tool
- [ ] 🟡 **Rectangle** — R — Rodeo: Rectangle tool; Alt from the centre, Shift for a square and typed dimensions (20,40) were not found in the tool
- [x] ✅ **Circle** — C — Rodeo: Circle tool
- [ ] 🟡 **2 Point Arc** — A — Rodeo: Arc tool, which opens in By Radius (centre, start, end); its Quarter Arc mode takes two ends but gives an elliptical quarter, not a bulged arc
- [x] ✅ **Move** — M — Rodeo: Move by Points, in Move mode
- [x] ✅ **Push/Pull** — P — Rodeo: Push/Pull tool; Ctrl (push a copy) is in Open questions
- [ ] 🟡 **Rotate** — Q — Rodeo: Rotate tool (centre, reference, then turn); modes 1 and 2 make a copy where SketchUp uses Ctrl, and no typed angle was found
- [x] ✅ **Offset** — F — Rodeo: Offset tool
- [ ] 🟡 **Scale** — S — Rodeo: Modify › Scale Objects…, a percentage dialog rather than SketchUp's scale handles
- [x] ✅ **Tape Measure** — T — Rodeo: Measure tool; Ctrl (guides) is in Open questions
- [x] ✅ **Orbit** — O — Rodeo: Flyover tool, which turns the view about its centre; Alt (no gravity weighting) is in Open questions
- [x] ✅ **Pan** — H — Rodeo: Pan tool
- [x] ✅ **Zoom** — Z — Rodeo: Zoom tool
- [x] ✅ **Zoom Extents** — Shift+Z — Rodeo: View › Fit to Window (shown as Zoom Extents)
- [x] ✅ **Make Component** — G — Rodeo: Modify › Create Symbol… (shown as Make Component…)
- [ ] ➖ **Image Igloo** — I — Rodeo: — — Rodeo has no photo matching, so I does nothing here
- [ ] ➖ **Back Edges** — K — Rodeo: — — Rodeo has no back-edge toggle; the look's old K (Dashed Hidden Line) changed the whole style and is gone, so K does nothing here
- [ ] 🟡 **Search** — Shift+S — Rodeo: Edit › Search Everything… — Rodeo's search covers more than SketchUp's tools and commands; which results it lists was not checked

### Menu commands

The help page's table has no menu keys. The look keeps Windows' standard Ctrl+Z, Ctrl+Y, Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V and Delete; see Open questions.

### Other keys

None on the list with a Rodeo command. Tools the card lists with no key (Protractor, Axes, Dimensions, Text, Follow Me, Flip, Position Camera, Walk, Look Around, Section Plane, Comment) are not keyed in SketchUp and are not listed here.

## Habits

Mouse moves and keys with a modifier, as the 2026 Quick Reference Card gives them.

- [ ] 🟡 **Wheel zooms** — Scroll — Rodeo: the wheel changed the 3D view in a test; zoom, not a pan, was not measured
- [ ] 🟡 **Middle drag orbits** — Middle button click-drag — Rodeo: the look's mouse setting is middle = orbit; a middle drag changed the 3D view in a test, but orbit against pan was judged by eye, not measured
- [ ] 🟡 **Shift+middle drag pans** — Shift + Middle click-drag — Rodeo: Shift+middle drag also changed the 3D view in a test; which motion it made was not measured
- [ ] ➖ **Middle double-click re-centres the view** — Double-click Middle button — Rodeo: — — a middle click opens Smart Options; nothing re-centres the view
- [ ] ➖ **Arrow keys lock an axis** — Up blue, Right red, Left green, Down parallel/perpendicular — Rodeo: arrow keys nudge the selection; the drawing tools read no arrow keys
- [ ] 🟡 **Shift locks the inference** — Shift while drawing or moving — Rodeo: Shift snaps the angle to 15° steps (Line, Arc, Measure, Attribute Mapping); it does not lock the inference direction
- [ ] 🟡 **Typed length after a click** — a number, then Enter — Rodeo: Tab opens the data bar for the length; a number typed straight after the first click does not set it (Line tool, tested)
- [ ] ⬜ **Ctrl copies with Move** — Ctrl (Mac Option), toggled while moving — Rodeo: Move's copy is a mode (Copy Multiple); Ctrl is not read by the tool
- [ ] ➖ **Double-click repeats the last rectangle, circle or polygon** — Double-click — Rodeo: — — no repeat was found in the draw tools' code
- [ ] ➖ **Double-click applies the last push/pull amount** — Double-click on a face — Rodeo: — — no repeat was found in Push/Pull's code

## Open questions

- **Space.** Rodeo holds Space to pan, so a tap can't be Select and Shift+Space can't be Lasso. Needs an engine change to the Space handler (shortcuts.ts), where Space is held for the pan.
- **Ctrl and Alt in the tools.** The card gives Ctrl to copy with Move and Rotate, Ctrl to push a copy in Push/Pull, Ctrl to toggle guides in Tape Measure, Alt to unconstrain Orbit's gravity, Alt for Rectangle from the centre, and Alt to overlap in Offset. The look can't bind these in a key table; each is a tool change, and none was tested.
- **Menu keys.** The Trimble list has none. Ctrl+Z, Ctrl+Y, Ctrl+A, Ctrl+C, Ctrl+X, Ctrl+V and Delete are Windows' standard keys, kept as before; not checked against SketchUp.
- **Rodeo's own tool letters** are off in this layout (`toolKeys: "own"`): only SketchUp's keys pick tools, so D, N, U, W, Y and the rest do nothing here, as in SketchUp.
- **Habits the card doesn't list, not checked.** Double-click on a group or component enters it (select.ts), and a double-click on empty space leaves it; SketchUp's own rule is not on the card. Triple-click to select connected geometry is not in Rodeo (Edit › Select Connected Objects is, with no key). Esc cancels in most tools; not checked tool by tool.
- **Dimensions, Text, Protractor, Axes, Position Camera, Walk and the rest** have no key on the card, so no line, and no key in this layout.
- **The Delete key** deletes the selection in Rodeo. It isn't on the Trimble list, so it's unmarked here.

## Next

1. Space as Select and Shift+Space as Lasso (engine: the Space handler in shortcuts.ts). The biggest single gap.
2. Ctrl copy in Move, Rotate and Push/Pull, and Alt to unconstrain Rectangle and Offset (tool changes).
3. A two-point arc (A): an Arc mode that takes start and end and then a bulge, as SketchUp's does.
4. Back Edges as a View › Rendering toggle, so K has a command (➖ until then).
5. Typed length straight after the first click, as the Measurements box takes it in SketchUp.
6. A click-to-erase Eraser tool; Edit › Delete is only the selection's delete.
