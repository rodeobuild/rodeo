# AutoCAD layout

| | |
|---|---|
| Look | `web/src/app/looks/autocad.ts` |
| Application | AutoCAD 2026 (the reference doesn't name a platform; Mac keys not given there) |
| Source | [AutoCAD 2026 Help: Shortcut Keys Reference](https://help.autodesk.com/view/ACD/2026/ENU/?guid=GUID-B6A9C126-230D-47F5-8973-464BC80E3736) |
| Last checked | 2026-12-21 |

The layout covers AutoCAD's Drafting & Annotation look: the ribbon, a command line that takes typed command names and aliases, the status bar's drafting aids, and the function keys F1, F3, F7, F8 and F9. Its biggest gaps are the Ctrl keys for palettes and Clean Screen, the drafting aids AutoCAD has and Rodeo lacks (polar tracking, object snap tracking, isoplanes, dynamic input), and the command aliases whose command differs from AutoCAD's.

## Keys

AutoCAD's tools are typed commands, not single keys, so the list below has no tool keys. The drawing and modify aliases are under Typed commands.

### Tools

None keyed. Typed command names and aliases are under Typed commands.

### Menu commands

- [x] ✅ **Open** — Ctrl+O — Rodeo: File › Open… — same command
- [x] ✅ **Save** — Ctrl+S — Rodeo: File › Save — same command
- [x] ✅ **Save As** — Ctrl+Shift+S — Rodeo: File › Save As… — same command
- [x] ✅ **Plot** — Ctrl+P — Rodeo: File › Print… — Rodeo prints rather than plots
- [x] ✅ **Undo** — Ctrl+Z — Rodeo: Edit › Undo
- [x] ✅ **Redo** — Ctrl+Y — Rodeo: Edit › Redo — AutoCAD words it as cancelling the preceding Undo
- [x] ✅ **Copy** — Ctrl+C — Rodeo: Edit › Copy
- [x] ✅ **Cut** — Ctrl+X — Rodeo: Edit › Cut
- [x] ✅ **Paste** — Ctrl+V — Rodeo: Edit › Paste
- [ ] 🟡 **Select All** — Ctrl+A — Rodeo: Edit › Select All — AutoCAD skips locked and frozen objects; not checked whether Rodeo's skips locked ones
- [ ] ➖ **Copy with base point** — Ctrl+Shift+C — Rodeo: — — Rodeo's copy has no base point prompt
- [ ] ➖ **Paste as block** — Ctrl+Shift+V — Rodeo: — — Rodeo has no paste as symbol
- [x] ✅ **Repeat last command** — Ctrl+J — Rodeo: Edit › Repeat Last Command — added; takes Rodeo's Join key (⌘J), which is still in the Modify menu
- [x] ✅ **Repeat last command** — Ctrl+M — Rodeo: Edit › Repeat Last Command — added
- [x] ✅ **Select previously selected objects** — Ctrl+Shift+L — Rodeo: Edit › Previous Selection — added; takes Rodeo's Rotate Right key (⇧⌘L), still in the Modify menu
- [ ] ➖ **Insert hyperlink** — Ctrl+K — Rodeo: Modify › Convert › Convert to Group (Rodeo's ⌘K) — Rodeo has no hyperlinks; the key is kept for Convert to Group
- [ ] ➖ **Ctrl+Shift+Y 3D object snap** — Ctrl+Shift+Y — Rodeo: — — AutoCAD only
- [ ] ➖ **Coordinates display** — Ctrl+I — Rodeo: Window › Palettes › Object Info (Rodeo's ⌘I) — Rodeo has no coordinate readout; the key is kept for Object Info
- [ ] ➖ **Duplicate** — Ctrl+D — Rodeo: Edit › Duplicate — AutoCAD's Ctrl+D is Dynamic UCS (AutoCAD only); the key is kept for Duplicate
- [ ] ➖ **Clean Screen** — Ctrl+0 — Rodeo: — — Window › Use Full Screen is not Clean Screen and is not keyed
- [ ] ➖ **Sheet Set Manager** — Ctrl+4 — Rodeo: — — Rodeo has no sheet sets
- [ ] ➖ **Markup Set Manager** — Ctrl+7 — Rodeo: — — Rodeo has no markup sets
- [ ] ➖ **QuickCalc** — Ctrl+8 — Rodeo: — — no calculator palette
- [ ] ➖ **Quick Properties** — Ctrl+Shift+P — Rodeo: Window › Palettes › Hide Enabled Palettes (Rodeo's ⇧⌘P) — Rodeo has no Quick Properties; the key is kept for Hide Enabled Palettes
- [ ] ➖ **Switch Groups** — Ctrl+Shift+A — Rodeo: — — Rodeo has groups but no toggle for them
- [ ] ➖ **Viewport cycle** — Ctrl+R — Rodeo: — — Rodeo has viewports but no cycle key

### Other keys

- [ ] 🟡 **Properties** — Ctrl+1 — Rodeo: Object Info palette — Rodeo's palette stands in for AutoCAD's Properties palette
- [ ] 🟡 **Design Center** — Ctrl+2 — Rodeo: Resources palette — added; the palette is Rodeo's resources, not AutoCAD's DesignCenter
- [ ] 🟡 **Tool Palettes** — Ctrl+3 — Rodeo: Toolsets palette — Rodeo's Toolsets palette stands in for Tool Palettes
- [ ] ➖ **Sheet Set / DBConnect / Markup / QuickCalc** — Ctrl+6 — Rodeo: — — AutoCAD only
- [x] ✅ **Command line on or off** — Ctrl+9 — Rodeo: toggles the command line
- [x] ✅ **Snap on or off** — Ctrl+B — Rodeo: View › Snap to Grid — added; takes Rodeo's Send to Back key (⌘B)
- [x] ✅ **Running object snap on or off** — Ctrl+F — Rodeo: View › Snap to Objects — added; takes Rodeo's Send to Front key (⌘F)
- [x] ✅ **Grid on or off** — Ctrl+G — Rodeo: View › Show Grid — added; takes Rodeo's Group key (⌘G), which is still in the Modify menu
- [x] ✅ **Ortho on or off** — Ctrl+L — Rodeo: Ortho (the F8 command) — added; takes Rodeo's Rotate Left key (⌘L), still in the Modify menu
- [ ] 🟡 **Hide palettes** — Ctrl+Shift+H — Rodeo: Window › Palettes › Hide Enabled Palettes — added; Rodeo's command only hides, AutoCAD's toggles
- [ ] ➖ **Polar tracking** — Ctrl+U — Rodeo: Modify › Ungroup (Rodeo's ⌘U) — Rodeo has no polar tracking; the status bar's button is greyed
- [ ] ➖ **Pickstyle** — Ctrl+H — Rodeo: — — no pickstyle
- [ ] ➖ **Isoplane cycle** — Ctrl+E — Rodeo: Model › Extrude… (Rodeo's ⌘E) — Rodeo has no isometric planes
- [ ] ➖ **Implied faces extrude** — Ctrl+Shift+E — Rodeo: — — AutoCAD only
- [ ] ➖ **Infer constraints** — Ctrl+Shift+I — Rodeo: — — AutoCAD only
- [ ] ⛔ **Selection cycling** — Ctrl+W — Rodeo: — — the browser closes the tab on Ctrl+W
- [ ] ➖ **Text window** — Ctrl+F2 — Rodeo: — — Rodeo has no text window
- [ ] ⛔ **Close drawing** — Ctrl+F4 — Rodeo: — — the browser closes the tab
- [ ] ⛔ **Next file tab** — Ctrl+F6 — Rodeo: — — the browser's tab switching
- [ ] ⛔ **Next file tab** — Ctrl+Tab — Rodeo: — — the browser's tab switching
- [ ] ⛔ **Previous file tab** — Ctrl+Shift+Tab — Rodeo: — — the browser's tab switching
- [ ] ⛔ **New drawing** — Ctrl+N — Rodeo: — — the browser keeps Ctrl+N
- [ ] ⛔ **Quit** — Ctrl+Q — Rodeo: — — the browser keeps Ctrl+Q
- [ ] ⛔ **Tablet mode** — Ctrl+T — Rodeo: — — the browser opens a new tab on Ctrl+T
- [ ] ➖ **Start tab** — Ctrl+Home — Rodeo: — — no key to focus the Start tab
- [ ] ⛔ **Previous layout / Next layout** — Ctrl+Page Up / Ctrl+Page Down — Rodeo: View › Work Like › Previous Layout is ⌥⌘G — the browser switches tabs on Ctrl+PageUp/PageDown (not tested here)
- [x] ✅ **Cancel the current command** — Ctrl+[ — Rodeo: what Esc does — in place of Rodeo's ⌘[ (Edit Group, still in the menu)
- [x] ✅ **Cancel the current command** — Ctrl+\ — Rodeo: what Esc does
- [x] ✅ **Help** — F1 — Rodeo: Help › User Guide
- [ ] ➖ **Text window / command history** — F2 — Rodeo: — — no expanded command history
- [x] ✅ **Object snap on or off** — F3 — Rodeo: View › Snap to Objects
- [ ] ➖ **3DOSNAP / TABMODE** — F4 — Rodeo: — — no 3D object snap
- [ ] ➖ **Isoplane** — F5 — Rodeo: — — no isometric planes
- [ ] ➖ **UCS detect** — F6 — Rodeo: — — no UCS
- [x] ✅ **Grid on or off** — F7 — Rodeo: View › Show Grid
- [x] ✅ **Ortho on or off** — F8 — Rodeo: Ortho
- [x] ✅ **Snap on or off** — F9 — Rodeo: View › Snap to Grid
- [ ] ➖ **Polar tracking** — F10 — Rodeo: — — the status bar's polar button is greyed
- [ ] ➖ **Object snap tracking** — F11 — Rodeo: — — the status bar's button is greyed
- [ ] ➖ **Dynamic Input** — F12 — Rodeo: — — Rodeo has no dynamic input
- [ ] ➖ **Subobject selection** — Shift+F1 to Shift+F5 — Rodeo: — — Rodeo selects whole objects
- [ ] ⛔ **Close application** — Alt+F4 — Rodeo: — — Windows and the browser
- [ ] ➖ **Macros dialog** — Alt+F8 — Rodeo: — — AutoCAD only
- [ ] ➖ **Visual Basic Editor** — Alt+F11 — Rodeo: — — AutoCAD only
- [x] ✅ **Erase** — Delete — Rodeo: Edit › Delete

### Typed commands

Typed in the command line, with Enter or Space. Only C (CIRCLE) is confirmed by Autodesk's text: the help topic on creating command aliases gives C as the example, and says the alias file is acad.pgp. The other aliases are the look's own table, which follows AutoCAD's default acad.pgp as Rodeo's authors know it; Autodesk's acad.pgp could not be read here, so the marks show only whether the look's command matches AutoCAD's command, not whether the alias is in acad.pgp.

### Drawing

- [x] ✅ **LINE** — L — Rodeo: Line tool
- [x] ✅ **PLINE** — PL — Rodeo: Polyline tool
- [x] ✅ **CIRCLE** — C — Rodeo: Circle tool (Autodesk's text confirms C)
- [ ] 🟡 **ARC** — A — Rodeo: Arc tool — its first prompt says "centre"; AutoCAD's default ARC asks for a start point
- [x] ✅ **RECTANG** — REC — Rodeo: Rectangle tool
- [x] ✅ **POLYGON** — POL — Rodeo: Regular polygon tool
- [ ] 🟡 **ELLIPSE** — EL — Rodeo: Oval tool — its prompt says "centre"; AutoCAD asks for an axis endpoint
- [ ] 🟡 **SPLINE** — SPL — Rodeo: Freehand tool — Rodeo's freehand curve, not a fit-point spline
- [x] ✅ **HATCH** — H — Rodeo: Modify › Hatch…
- [x] ✅ **MTEXT** — T, MT — Rodeo: Text tool
- [x] ✅ **TEXT** — DT — Rodeo: Text tool
- [ ] 🟡 **BLOCK** — B — Rodeo: Modify › Create Symbol… — makes a symbol; no base point prompt
- [x] ✅ **INSERT** — I — Rodeo: Symbol tool

### Modify

- [x] ✅ **MOVE** — M — Rodeo: Move by Points, in Move mode
- [x] ✅ **COPY** — CO, CP — Rodeo: Move by Points, in Copy Multiple (copies until Enter, as AutoCAD)
- [ ] 🟡 **ROTATE** — RO — Rodeo: Rotate tool — no base point and angle typed
- [ ] 🟡 **SCALE** — SC — Rodeo: Modify › Scale Objects… — a dialog, not the base point prompt
- [x] ✅ **MIRROR** — MI — Rodeo: Mirror tool
- [x] ✅ **OFFSET** — O — Rodeo: Offset tool
- [x] ✅ **TRIM** — TR — Rodeo: Trim tool
- [ ] 🟡 **EXTEND** — EX — Rodeo: Connect tool — lengthens a line or arc to meet another
- [x] ✅ **FILLET** — F — Rodeo: Fillet tool
- [x] ✅ **CHAMFER** — CHA — Rodeo: Chamfer tool
- [ ] 🟡 **BREAK** — BR — Rodeo: Split tool
- [x] ✅ **EXPLODE** — X — Rodeo: Modify › Decompose
- [x] ✅ **JOIN** — J — Rodeo: Modify › Join › Join
- [ ] 🟡 **STRETCH** — S — Rodeo: Reshape tool — not AutoCAD's crossing-window stretch
- [x] ✅ **ERASE** — E — Rodeo: Edit › Delete
- [ ] 🟡 **ARRAY** — AR — Rodeo: Edit › Duplicate Array… — a dialog, not the typed prompts
- [x] ✅ **GROUP** — G — Rodeo: Modify › Group

### Zoom, pan and undo

- [ ] 🟡 **ZOOM** — Z — Rodeo: View › Fit to Window, Fit to Objects, Previous, Window, Selection — options All, Extents, Previous, Window, Object; no typed scale factor (nX)
- [x] ✅ **PAN** — P — Rodeo: Pan tool
- [x] ✅ **UNDO** — U — Rodeo: Edit › Undo
- [x] ✅ **REGEN** — RE — Rodeo: Regenerate
- [ ] 🟡 **REDRAW** — R — Rodeo: Regenerate — Rodeo's REDRAW regenerates, where AutoCAD's only redraws the screen

### Layers and properties

- [x] ✅ **LAYER** — LA — Rodeo: Layers panel (classes as layers)
- [ ] 🟡 **PROPERTIES** — PR, CH, MO, PROPS — Rodeo: Object Info palette
- [x] ✅ **MATCHPROP** — MA — Rodeo: Eyedropper tool

### Dimensions

- [x] ✅ **DIMLINEAR** — DLI — Rodeo: Dimension tool
- [x] ✅ **DIMALIGNED** — DAL — Rodeo: Dimension tool
- [x] ✅ **DIMRADIUS** — DRA — Rodeo: Radius dimension
- [x] ✅ **DIMDIAMETER** — DDI — Rodeo: Diameter dimension
- [x] ✅ **DIMANGULAR** — DAN — Rodeo: Angular dimension
- [x] ✅ **DIMBASELINE** — DBA — Rodeo: Baseline dimension
- [x] ✅ **DIMCONTINUE** — DCO — Rodeo: Chain dimension
- [x] ✅ **DIMORDINATE** — DOR — Rodeo: Ordinate dimension

### Inquiry

- [x] ✅ **DIST** — DI — Rodeo: Measure tool (distance)
- [x] ✅ **AREA** — AA — Rodeo: Area command
- [x] ✅ **LIST** — LI, LS — Rodeo: List command
- [ ] 🟡 **MEASURE** — ME — Rodeo: Measure tool — runs the distance measure; AutoCAD's MEASURE spaces points along an object
- [ ] ➖ **ID (point coordinates)** — ID — Rodeo: — — no point readout command

### Other

- [ ] 🟡 **TABLE** — TB — Rodeo: Tools › Reports › Create Report… — a report, not AutoCAD's table object

## Habits

- [x] ✅ **Enter repeats the last command** — Enter on an empty line over the drawing — Rodeo: repeats the last command (command line code)
- [x] ✅ **Space repeats the last command** — Space with no command at work — Rodeo: repeats the last command, as in the command line code. Autodesk's Mac help says Space repeats; its Windows help not confirmed
- [ ] 🟡 **Right-click** — right-click in the drawing — Rodeo: opens Rodeo's menu. AutoCAD's default is a right-click that repeats the last command or acts as Enter during a command, with a longer click for the menu; the Windows default can't be confirmed from Autodesk's pages
- [x] ✅ **Esc cancels** — Esc — Rodeo: cancels the command in the command line; with no command, Esc is Select None (Edit › Select None)
- [x] ✅ **Window and crossing selection by drag direction** — drag left to right for a window, right to left for a crossing — Rodeo: box select in tools/select.ts: left-to-right is a window, right-to-left a crossing
- [x] ✅ **Middle-drag pans** — middle button drag — Rodeo: mouse middle is pan
- [ ] ➖ **Double-click middle wheel zooms to extents** — middle button double-click — Rodeo: no code for it; the editor has no middle-button double-click zoom (checked by searching the source)
- [ ] 🟡 **Grips** — click an object, then a grip — Rodeo: handles on selected objects; AutoCAD's grip modes (stretch, move, rotate, scale, mirror, cycled with Enter and Space) not checked

## Open questions

- Autodesk's shortcuts page (autodesk.com/shortcuts/autocad) returned HTTP 403, and so did Autodesk's support articles on acad.pgp. The keys above come from the AutoCAD 2026 Shortcut Keys Reference on help.autodesk.com (GUID-B6A9C126). That page was read through a summary tool, not the raw page; spot-check the table in a browser before trusting a single line.
- The Autodesk help topic on the Ctrl keys conflicts with another 2026 help topic (ADSTPR): that topic gives Ctrl+W as object snap tracking and Ctrl+D as coordinates. The shortcut reference gives Ctrl+W as selection cycling and Ctrl+I as coordinates; this page follows the reference.
- The default alias list (acad.pgp) is not confirmed: only C is. The look's alias table has about 100 entries; the ones on this page are the common ones, and the rest are not checked one by one. Next: read acad.pgp on a Windows install (findfile "acad.pgp") or get the list from an Autodesk page that loads.
- Mac keys: the Windows list gives no Mac keys here; Ctrl is ⌘ on a Mac per the brief.
- The Ctrl+Shift+L, Ctrl+J, Ctrl+M, Ctrl+G, Ctrl+B, Ctrl+F, Ctrl+L keys this change adds take Rodeo's ⌘ keys for Rotate Right, Join, Group, Send to Back, Send to Front and Rotate Left: those commands stay in the menus, but their keys go in this layout. Ctrl+[ cancels, as AutoCAD's does, in place of Rodeo's ⌘[ for Edit Group.
- Browser keys not tested: Ctrl+1 to Ctrl+9 and Ctrl+0 may be taken by the browser's tab switching or zoom in Chrome, and Ctrl+PageUp/PageDown too. Only the look's commands were checked (keys.cjs confirms each key's command exists).
- Select All (Ctrl+A) and Repeat Last Command (Ctrl+J/M): the command exists; that it skips locked objects, and that repeat re-runs the same options, was not tested.

## Next

1. Confirm the Ctrl+Shift+L, Ctrl+J/M, Ctrl+B/F/G/L keys in a browser (they change Rodeo's own keys in this layout).
2. Check the 🟡 aliases against acad.pgp: ARC and ELLIPSE first prompts, BLOCK, STRETCH and ARRAY.
3. Engine work: Quick Properties, polar and object snap tracking (greyed in the status bar), grips, and a middle-button double-click for zoom extents.
