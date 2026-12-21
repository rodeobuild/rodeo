# Revit layout

| | |
|---|---|
| Look | `web/src/app/looks/revit.ts` |
| Application | Autodesk Revit 2026 (Windows; the list gives one key per command, and plain letter keys are the same on a Mac) |
| Source | [Revit 2026 keyboard shortcuts list, Autodesk's PDF](https://damassets.autodesk.net/content/dam/autodesk/www/revit-downloads/2026/rvtkeyboardshortcuts.pdf) (also linked from autodesk.com/shortcuts/revit, which returned 403 to the checker) |
| Last checked | 2026-12-21 |

The layout covers the architecture, modify, annotate, view and zoom keys, the MEP and beam keys that have a Rodeo tool, and the Ctrl+1 and Ctrl+Z/Y keys. The biggest gaps are the one-pick snap overrides (SE, SM, SI and the rest: Rodeo has no such keys), the room tag, levels, the hide- and isolate-by-category keys, and the Shift-middle orbit in 3D.

## Keys

### Tools

- [x] ✅ **Modify (Select)** — MD — Rodeo: Select tool
- [x] ✅ **Model Line** — LI — Rodeo: Line tool
- [ ] 🟡 **Detail Line** — DL — Rodeo: Line tool — Rodeo has no drafting-only line, so it draws a model line
- [x] ✅ **Place a Component** — CM — Rodeo: Symbol tool
- [x] ✅ **Model Group** — GP — Rodeo: Modify › Group — Revit's Detail Group shares the key; Rodeo has one kind of group
- [ ] 🟡 **Reference Plane** — RP — Rodeo: Ref Plane (the reference marker tool) — a marker stands in for a plane
- [ ] 🟡 **Set, Pick a Plane** — PK — Rodeo: Modify › Working Plane › Set Working Plane — the pick steps were not checked against Revit's
- [x] ✅ **Aligned Dimension** — DI — Rodeo: Dimension tool
- [x] ✅ **Text** — TX — Rodeo: Text tool
- [x] ✅ **Find/Replace** — FR — Rodeo: Text › Find-Replace Text…
- [x] ✅ **Wall** — WA — Rodeo: Wall tool
- [x] ✅ **Door** — DR — Rodeo: Door tool
- [x] ✅ **Window** — WN — Rodeo: Window tool
- [ ] 🟡 **Column (Structural Column)** — CL — Rodeo: Column tool — one column tool for both kinds; Revit's architectural column has no key
- [ ] 🟡 **Floor (Structural Floor)** — SB — Rodeo: Floor (slab) tool — Revit's architectural floor has no key
- [x] ✅ **Room** — RM — Rodeo: Room (space) tool
- [ ] ➖ **Tag Room / Room Tag** — RT — Rodeo: — — no room-only tag; the look's Tag Room button is Tag by Category
- [x] ✅ **Grid** — GR — Rodeo: Grid tool
- [x] ✅ **Structural Framing: Beam** — BM — Rodeo: Beam tool
- [ ] ➖ **Structural Framing: Brace** — BR — Rodeo: — — no brace in Rodeo
- [ ] ➖ **Structural Beam System** — BS — Rodeo: — — no beam system
- [x] ✅ **Duct** — DT — Rodeo: Duct tool
- [x] ✅ **Pipe** — PI — Rodeo: Piping Run tool
- [ ] ➖ **Cable Tray** — CT — Rodeo: — — Rodeo has no cable tray (its Cable Path is a lighting cable route)
- [x] ✅ **Lighting Fixture** — LF — Rodeo: Lighting Fixture tool
- [ ] ➖ **Spot Elevation** — EL — Rodeo: — — Rodeo's spot-number tool numbers things, it does not give elevations
- [x] ✅ **Tag by Category** — TG — Rodeo: Tag by Category (datatag) tool
- [ ] ➖ **Level** — LL — Rodeo: — — no levels; the look only names Story as Level
- [ ] 🟡 **Sun Settings** — SU — Rodeo: View › Set Sun Position… — Revit's dialog also turns shadows on and off; not checked
- [x] ✅ **Project Units** — UN — Rodeo: File › Document Settings › Units…
- [ ] 🟡 **Render** — RR — Rodeo: View › Render Studio (was Realistic, which Autodesk gives no key) — Render Studio is the render workspace, not Revit's Render dialog
- [ ] ➖ **Render in Cloud** — RD — Rodeo: — — no cloud render in the menus (Render Studio may have one; not checked)
- [ ] ➖ **Render Gallery** — RG — Rodeo: — — not in the menus
- [x] ✅ **Visibility/Graphics** — VG, VV — Rodeo: View › Object Visibility…
- [x] ✅ **Thin Lines** — TL — Rodeo: View › Zoom Line Thickness (named Thin Lines)
- [x] ✅ **Hide in View: Hide Elements** — EH — Rodeo: View › Hide Selected Objects
- [ ] ➖ **Hide in View: Hide Category** — VH — Rodeo: — — no hide-by-category; Object Visibility… is the nearest
- [ ] 🟡 **Override Graphics in View: Override by Element** — EOD — Rodeo: Attributes palette — it shows the lines and fills of the selection, not a per-view override
- [x] ✅ **Hide Element** — HH — Rodeo: View › Hide Selected Objects — the view control bar's key
- [x] ✅ **Isolate Element** — HI — Rodeo: View › Show Selected Objects Only
- [x] ✅ **Reset Temporary Hide/Isolate** — HR — Rodeo: View › Unhide Objects (named Reset Temporary Hide/Isolate)
- [ ] 🟡 **Unhide Element** — EU — Rodeo: View › Unhide Objects — that unhides everything; Revit's unhides one picked element in reveal mode
- [ ] ➖ **Unhide Category** — VU — Rodeo: — — none
- [ ] ➖ **Toggle Reveal Hidden Elements Mode** — RH — Rodeo: — — no reveal mode
- [ ] ➖ **Isolate Category** — IC — Rodeo: — — none
- [ ] ➖ **Hide Category** — HC — Rodeo: — — none; the view control bar's key
- [x] ✅ **Hidden Line** — HL — Rodeo: View › Rendering › Hidden Line
- [x] ✅ **WireFrame** — WF — Rodeo: View › Rendering › Wireframe
- [ ] 🟡 **Shaded with Edges** — SD — Rodeo: View › Rendering › Shaded — whether Rodeo's Shaded draws the edges was not checked
- [ ] ➖ **Graphic Display Options** — GD — Rodeo: — — none
- [x] ✅ **Zoom in Region** — ZR, ZZ — Rodeo: Zoom tool
- [ ] 🟡 **Zoom Out (2x)** — ZO, ZV — Rodeo: View › Zoom Out — Rodeo's step is 1.5 times, not 2
- [x] ✅ **Zoom to Fit** — ZE, ZF, ZX — Rodeo: View › Fit to Window
- [ ] 🟡 **Zoom All to Fit** — ZA — Rodeo: View › Fit to Window — Revit fits all of the view's contents; not checked against Rodeo's fit
- [ ] 🟡 **Zoom Sheet Size** — ZS — Rodeo: View › Fit to Page Area — the sheet border and the page area were not compared
- [ ] 🟡 **Previous Pan/Zoom** — ZP, ZC — Rodeo: View › Previous View — goes back a whole view, not one pan or zoom
- [ ] ➖ **Tab Views** — TW — Rodeo: — — none
- [ ] ➖ **Tile Views** — WT — Rodeo: — — the ribbon's Tile Views makes two panes; Rodeo cannot tile every open view
- [x] ✅ **Keyboard Shortcuts** — KS — Rodeo: Help › Keyboard Shortcuts…
- [ ] ➖ **System Browser** — F9 — Rodeo: — — none (the Project Browser is the look's left panel)
- [ ] ⛔ **Background Processes** — F11 — Rodeo: — — the browser keeps F11 (full screen)

### Modify commands

- [x] ✅ **Align** — AL — Rodeo: Modify › Align › Align/Distribute…
- [x] ✅ **Move** — MV — Rodeo: Move tool (Move by points: a start and an end pick)
- [x] ✅ **Offset** — OF — Rodeo: Offset tool
- [x] ✅ **Copy** — CO, CC — Rodeo: Move tool in Copy mode
- [x] ✅ **Mirror - Pick Axis** — MM — Rodeo: Mirror tool
- [ ] 🟡 **Mirror - Draw Axis** — DM — Rodeo: Mirror tool — one mode; no separate draw-axis step
- [x] ✅ **Rotate** — RO — Rodeo: Rotate tool
- [ ] 🟡 **Trim/Extend to Corner** — TR — Rodeo: Trim tool — the corner mode was not checked
- [x] ✅ **Split Element** — SL — Rodeo: Split tool
- [ ] 🟡 **Array** — AR — Rodeo: Edit › Duplicate Array… (a dialog, not Revit's array mode)
- [x] ✅ **Scale** — RE — Rodeo: Modify › Scale Objects…
- [x] ✅ **Pin** — PN — Rodeo: Modify › Lock
- [x] ✅ **Unpin** — UP — Rodeo: Modify › Unlock
- [x] ✅ **Delete** — DE — Rodeo: Edit › Delete
- [x] ✅ **Create Similar** — CS — Rodeo: Edit › Create Similar Object
- [x] ✅ **Repeat Last Command** — RC — Rodeo: Edit › Repeat Last Command — Revit gives RC to Remove Coping as well; the look uses it for repeat
- [x] ✅ **Edit Group** — EG — Rodeo: Modify › Edit Group
- [x] ✅ **Ungroup** — UG — Rodeo: Modify › Ungroup
- [x] ✅ **Finish (Edit Group)** — FG — Rodeo: Modify › Exit Group
- [ ] ➖ **Cancel (Edit Group)** — CG — Rodeo: — — not checked for a cancel that drops the edits
- [ ] ➖ **Add to Group** — AP — Rodeo: — — none
- [ ] ➖ **Remove from Group** — RG — Rodeo: — — none
- [ ] ➖ **Attach Detail Group** — AD — Rodeo: — — none
- [ ] ➖ **Match Type Properties** — MA — Rodeo: — — no match-properties command
- [ ] ⬜ **Paint** — PT — Rodeo: Paint tool exists, not keyed — not checked that it paints a face as Revit's does
- [ ] ➖ **Split Face** — SF — Rodeo: — — none
- [ ] ➖ **Cope; Apply Coping** — CP — Rodeo: — — none
- [ ] ➖ **Activate Controls and Dimensions** — AC — Rodeo: — — none
- [ ] 🟡 **Select All Instances: In Entire Project** — SA — Rodeo: Edit › Select Similar — Revit selects every instance in the project; Rodeo's selects similar ones
- [x] ✅ **Properties** — PP, Ctrl+1, VP — Rodeo: Properties (Object Info) palette
- [ ] ➖ **View Range** — VR — Rodeo: — — none

### Snap overrides

One-pick snap keys. Rodeo has the Snaps palette and Snap settings, which set snaps for every pick, but no key for one pick.

- [ ] ➖ **Endpoints** — SE — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Midpoints** — SM — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Intersections** — SI — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Nearest** — SN — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Centers** — SC — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Perpendicular** — SP — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Tangents** — ST — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Quadrants** — SQ — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Mid between 2 points** — S2 — Rodeo: — — none
- [ ] ➖ **Points** — SX — Rodeo: — — the Snaps palette stands in
- [ ] ➖ **Snap Off / Snaps Off** — SO — Rodeo: — — none (the Snaps palette turns snaps off)
- [ ] ➖ **Turn Override Off** — SS — Rodeo: — — none
- [ ] ➖ **Work Plane Grid** — SW — Rodeo: — — none
- [ ] ➖ **Snap to Remote Objects** — SR — Rodeo: — — none
- [ ] ➖ **Snap to Editor Points and Lines** — SG — Rodeo: — — none
- [ ] ➖ **Snap to Coordination Models** — LM — Rodeo: — — none
- [ ] ➖ **Snap to Point Clouds** — PC — Rodeo: — — none
- [ ] ➖ **Close** — SZ — Rodeo: — — none; the snap list's close; the same key is By Sketch in Zoning

### Other keys

- [ ] ⬜ **Bold** — Ctrl+B — Rodeo: Text › Style › Bold exists, not keyed — left unbound, the browser may keep Ctrl+B
- [ ] ⬜ **Italic** — Ctrl+I — Rodeo: Text › Style › Italic exists, not keyed — left unbound, the browser may keep Ctrl+I
- [ ] ⬜ **Underline** — Ctrl+U — Rodeo: Text › Style › Underline exists, not keyed — left unbound, the browser may keep Ctrl+U
- [ ] ⛔ **Subscript** — Ctrl+= — Rodeo: — — the browser keeps Ctrl+= (page zoom)
- [ ] ⛔ **Superscript** — Ctrl+Shift+= — Rodeo: — — the browser keeps it (page zoom)
- [ ] ⛔ **All Caps** — Ctrl+Shift+A — Rodeo: — — the browser may keep it (Chrome's search tabs)
- [ ] ⛔ **Close Text Editor** — Ctrl+Q — Rodeo: — — the browser keeps Ctrl+Q

## Habits

- [ ] 🟡 **Esc to leave a command** — Esc, twice in Revit — Rodeo: with nothing selected one Esc ends the tool and returns to Select; with a selection, the first Esc clears it
- [ ] ➖ **Tab cycles the candidates under the pick** — Tab — Rodeo: — — the select tool has no Tab cycling; Tab is used in fields only
- [ ] ⬜ **Double-click a family to edit it** — double-click — Rodeo: Modify › Edit Symbol exists; the select tool's double-click does not open a symbol for editing (read-only symbol geometry is not edited in place) — engine work
- [x] ✅ **Middle-drag to pan** — middle button drag — Rodeo: the look's mouse sets the middle button to pan
- [ ] ⬜ **Shift + middle-drag to orbit in 3D** — Shift + middle drag — Rodeo: the look sets the middle button to pan, and the mouse spec has one setting for it, so Shift cannot be given its own — engine work (mouse spec in types.ts)
- [ ] 🟡 **Ctrl-click adds to the selection** — Ctrl + click — Rodeo: Shift adds; Ctrl enters a group's parts instead
- [ ] 🟡 **Shift-click removes from the selection** — Shift + click — Rodeo: Shift removes a selected object, but on an unselected one it adds it
- [ ] ➖ **Space flips a door while placing it** — Space — Rodeo: Space holds the pan; the door is flipped from its Object Info buttons

## Open questions

- Autodesk's shortcuts web page returned 403 to the checker, and the help.autodesk.com topic I tried returned a page-not-found. Autodesk's 2026 PDF was read in full (187 keyed rows); its text was extracted with pdftotext. The Tab, Ctrl-click and Shift-click habits come from the brief, not from the list, so they could not be checked against Autodesk's own text.
- Left out, as the list groups them as mode- or discipline-specific: the Structure rebar, Steel, Precast and Systems fabrication keys; the rest of the MEP families (duct and pipe fittings, accessories, plumbing and electrical equipment, sprinklers, conduit); Analyze, Collaborate, Manage settings, Massing and Site; the contextual keys for edit modes (finish and cancel sketch, mode, families); the 3D mouse keys (3O, 3W, 3F, 32); the Debug keys; and the in-place and text-editor shape keys (Edit Part, Edit Witness Lines, the justification offsets).
- Copy, Cut, Paste, Undo and Redo are not in Autodesk's list, so they are not ledger lines. The look keeps Ctrl+Z and Ctrl+Y for Undo and Redo.
- RC is listed twice in Revit (Repeat Last Command, and Remove Coping). The look gives RC to Repeat.
- From reading looks.ts (lookKey), a letter that starts a sequence is held for the next key, and if no sequence completes the first letter is dropped, not passed to Rodeo's own key for it. Not tested in a browser.
- Engine work, best first: the double-click on a family to edit it; Shift-middle orbit in 3D; Ctrl-click as Revit's add (the select tool's modifiers); the one-pick snap overrides (a temporary snap key that holds for one pick).
- Rodeo has no levels, no room-only tag, no hide or isolate by category, no tab views and no cloud render command in the menus. The ribbon's "Tile Views" makes two panes (View › Multiple View Panes › Two Panes Side by Side), not every open view.

## Next

1. Hide and isolate by category (VH, HC, IC, VU): check whether the Object Visibility dialog can do them per class, then key or add.
2. Double-click on a symbol to open Edit Symbol (engine: the select tool's double-click).
3. The one-pick snap overrides (SE, SM, SI, SN, SC, SP, ST, SQ), the largest set of ➖ lines.
4. Check the 🟡 lines with a sheet and a 3D view: the zoom amounts (ZO, ZS, ZA, ZP), Trim/Extend to Corner (TR), Array (AR) and Render (RR).
5. Ctrl-click as Add and Shift-click as Remove, to match Revit's pair.
