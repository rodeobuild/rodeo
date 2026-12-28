# AutoCAD layout

| | |
|---|---|
| Look | `web/src/app/looks/autocad.ts` |
| Application | AutoCAD 2026 (Shortcut Keys Reference); the shortcut guide is written for AutoCAD 2027 and checks the same keys. No platform named; Mac keys not given |
| Source | [AutoCAD shortcuts & hotkey guide](https://www.autodesk.com/shortcuts/autocad) (keys and typed aliases, copied from a browser) and [AutoCAD 2026 Help: Shortcut Keys Reference](https://help.autodesk.com/view/ACD/2026/ENU/?guid=GUID-B6A9C126-230D-47F5-8973-464BC80E3736) |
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
- [ ] 🟡 **Select all objects** — Ctrl+A — Rodeo: Edit › Select All — the guide says select all objects; the 2026 reference adds unlocked, unfrozen only; not checked whether Rodeo's skips locked ones
- [ ] ➖ **Copy with base point** — Ctrl+Shift+C — Rodeo: — — Rodeo's copy has no base point prompt
- [ ] ➖ **Paste as block** — Ctrl+Shift+V — Rodeo: — — Rodeo has no paste as symbol
- [x] ✅ **Repeat last command** — Ctrl+J — Rodeo: Edit › Repeat Last Command — added; the guide doesn't list it, the 2026 reference does; takes Rodeo's Join key (⌘J), which is still in the Modify menu
- [x] ✅ **Repeat last command** — Ctrl+M — Rodeo: Edit › Repeat Last Command — added; in the 2026 reference only
- [x] ✅ **Select previously selected objects** — Ctrl+Shift+L — Rodeo: Edit › Previous Selection — added; takes Rodeo's Rotate Right key (⇧⌘L), still in the Modify menu
- [ ] ➖ **Insert hyperlink** — Ctrl+K — Rodeo: Modify › Convert › Convert to Group (Rodeo's ⌘K) — Rodeo has no hyperlinks; the key is kept for Convert to Group
- [ ] ➖ **Ctrl+Shift+Y 3D object snap** — Ctrl+Shift+Y — Rodeo: — — AutoCAD only
- [ ] ➖ **Coordinates display** — Ctrl+I (guide: Toggle Coords; Ctrl+D is also listed as coordinate display there) — Rodeo: Window › Palettes › Object Info (Rodeo's ⌘I) — Rodeo has no coordinate readout; the key is kept for Object Info
- [ ] ➖ **Coordinate display** — Ctrl+D — Rodeo: Edit › Duplicate (Rodeo's ⌘D) — the guide says Ctrl+D toggles coordinate display; the 2026 reference says Dynamic UCS. Either way Rodeo has none; the key is kept for Duplicate
- [ ] ➖ **Clean Screen** — Ctrl+0 — Rodeo: — — the guide's Manage Screen toggle; Window › Use Full Screen is not Clean Screen and is not keyed
- [ ] ➖ **Sheet Set Manager** — Ctrl+4 — Rodeo: — — Rodeo has no sheet sets
- [ ] ➖ **Markup Set Manager** — Ctrl+7 — Rodeo: — — Rodeo has no markup sets
- [ ] ➖ **QuickCalc** — Ctrl+8 — Rodeo: — — no calculator palette
- [ ] ➖ **Quick Properties** — Ctrl+Shift+P — Rodeo: Window › Palettes › Hide Enabled Palettes (Rodeo's ⇧⌘P) — the guide doesn't list it; Rodeo has no Quick Properties; the key is kept for Hide Enabled Palettes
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
- [x] ✅ **Hide palettes** — Ctrl+Shift+H — Rodeo: Window › Palettes › Hide Enabled Palettes — a toggle, as the guide's Toggle Hide palettes is; it puts them away and brings them back
- [ ] ➖ **Polar tracking** — Ctrl+U — Rodeo: Modify › Ungroup (Rodeo's ⌘U) — Rodeo has no polar tracking; the status bar's button is greyed
- [ ] ➖ **Pickstyle** — Ctrl+H — Rodeo: — — no pickstyle
- [ ] ➖ **Isoplane cycle** — Ctrl+E — Rodeo: Model › Extrude… (Rodeo's ⌘E) — Rodeo has no isometric planes
- [ ] ➖ **Implied faces extrude** — Ctrl+Shift+E — Rodeo: — — AutoCAD only
- [ ] ➖ **Infer constraints** — Ctrl+Shift+I — Rodeo: — — AutoCAD only
- [ ] ⛔ **Selection cycling** — Ctrl+W — Rodeo: — — the browser closes the tab on Ctrl+W. The guide doesn't list Ctrl+W; the 2026 reference says selection cycling
- [ ] ➖ **Text window** — Ctrl+F2 — Rodeo: — — Rodeo has no text window
- [ ] ⛔ **Close drawing** — Ctrl+F4 — Rodeo: — — the browser closes the tab
- [ ] ⛔ **Next file tab** — Ctrl+F6 — Rodeo: — — the browser's tab switching
- [ ] ⛔ **Next file tab** — Ctrl+Tab — Rodeo: — — the browser's tab switching
- [ ] ⛔ **Previous file tab** — Ctrl+Shift+Tab — Rodeo: — — the browser's tab switching
- [ ] ⛔ **New drawing** — Ctrl+N — Rodeo: — — the browser keeps Ctrl+N
- [ ] ⛔ **Quit** — Ctrl+Q — Rodeo: — — the browser keeps Ctrl+Q
- [ ] ⛔ **Tablet mode** — Ctrl+T — Rodeo: — — the browser opens a new tab on Ctrl+T
- [ ] ➖ **Start tab** — Ctrl+Home — Rodeo: — — no key to focus the Start tab
- [ ] ⛔ **Previous / next tab in this drawing** — Ctrl+Page Up / Ctrl+Page Down — Rodeo: View › Work Like › Previous Layout is ⌥⌘G — the browser switches tabs on Ctrl+PageUp/PageDown (not tested here)
- [x] ✅ **Cancel the current command** — Ctrl+[ — Rodeo: what Esc does — in place of Rodeo's ⌘[ (Edit Group, still in the menu)
- [x] ✅ **Cancel the current command** — Ctrl+\ — Rodeo: what Esc does
- [x] ✅ **Help** — F1 — Rodeo: Help › User Guide
- [ ] ➖ **Text window / command history** — F2 — Rodeo: — — no expanded command history
- [x] ✅ **Object snap on or off** — F3 — Rodeo: View › Snap to Objects
- [ ] ➖ **3DOSNAP / TABMODE** — F4 — Rodeo: — — no 3D object snap
- [ ] ➖ **Isoplane** — F5 — Rodeo: — — no isometric planes
- [ ] ➖ **Dynamic UCS** — F6 — Rodeo: — — the guide says Toggle Dynamic UCS (the 2026 reference says UCSDETECT); Rodeo has no UCS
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

Typed in the command line, with Enter or Space. The guide's HOT KEYS A–Z list gives each alias and its command; the marks below say whether the look runs the same command as AutoCAD (✅), a near one (🟡), or nothing (➖). Aliases the guide doesn't list are in Open questions.

#### Drawing

- [x] ✅ **LINE** — L — Rodeo: Line tool
- [x] ✅ **PLINE** — PL — Rodeo: Polyline tool
- [x] ✅ **CIRCLE** — C — Rodeo: Circle tool
- [ ] 🟡 **ARC** — A — Rodeo: Arc tool — its first prompt says centre; AutoCAD's default asks for a start point
- [x] ✅ **RECTANG** — REC — Rodeo: Rectangle tool
- [x] ✅ **POLYGON** — POL — Rodeo: Regular polygon tool
- [ ] 🟡 **ELLIPSE** — EL — Rodeo: Oval tool — its prompt says centre; AutoCAD asks for an axis endpoint
- [ ] 🟡 **SPLINE** — SPL — Rodeo: Freehand tool — not a fit-point spline
- [x] ✅ **HATCH** — H, BH — Rodeo: Modify › Hatch…
- [ ] 🟡 **MTEXT** — T, MT — Rodeo: Text tool — AutoCAD's multiline text editor not checked
- [ ] 🟡 **TEXT** — DT — Rodeo: Text tool — the single-line text
- [ ] 🟡 **BLOCK** — B — Rodeo: Modify › Create Symbol… — no base point prompt
- [ ] 🟡 **INSERT** — I — Rodeo: Symbol tool — places Rodeo symbols, not drawing files
- [ ] 🟡 **POINT** — PO — Rodeo: Locus tool — not checked as a point object
- [x] ✅ **CYLINDER** — CYL — Rodeo: Cylinder tool
- [x] ✅ **TORUS** — TOR — Rodeo: Torus tool
- [ ] 🟡 **EXTRUDE** — EXT — Rodeo: Model › Extrude… — the guide's "extends a 2D object into 3D"
- [ ] 🟡 **FLATSHOT** — FSHOT — Rodeo: Make 2D — not checked against AutoCAD's flat view
- [ ] 🟡 **ALIGN** — AL — Rodeo: Move by Points in its Align mode — one or two pairs of points move and turn the objects; Option on the last click scales them, where AutoCAD asks; no third pair
- [ ] 🟡 **HIDE** — HI — Rodeo: View › Rendering › Hidden Line — the view, not AutoCAD's regeneration
- [ ] 🟡 **MLINE** — ML — Rodeo: Double Line tool — multiline's options not checked
- [ ] 🟡 **MLEADER** — MLD — Rodeo: Callout tool
- [ ] 🟡 **QLEADER** — LE — Rodeo: Leader Line tool
- [ ] 🟡 **COMMANDLINE** — CLI — Rodeo: toggles the command line, as Ctrl+9 does; the guide says the command line window

#### Modify

- [x] ✅ **MOVE** — M — Rodeo: Move by Points, in Move mode
- [x] ✅ **COPY** — CO — Rodeo: Move by Points, in Copy Multiple (copies until Enter, as AutoCAD)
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
- [ ] 🟡 **JOIN** — J — Rodeo: JOIN joins lines on one line and arcs on one circle across gaps (the first picked takes the rest); polylines and other pieces go to Modify › Join › Join
- [ ] 🟡 **STRETCH** — S — Rodeo: Reshape tool — not AutoCAD's crossing-window stretch
- [x] ✅ **ERASE** — E — Rodeo: Edit › Delete
- [ ] 🟡 **ARRAY** — AR — Rodeo: Edit › Duplicate Array… — a dialog, not the typed prompts
- [x] ✅ **GROUP** — G — Rodeo: Modify › Group
- [x] ✅ **UNION** — UNI — Rodeo: Model › Add Solids
- [x] ✅ **SUBTRACT** — SU — Rodeo: Model › Subtract Solids
- [x] ✅ **INTERSECT** — IN — Rodeo: Model › Intersect Solids
- [x] ✅ **MATCHPROP** — MA — Rodeo: Eyedropper tool
- [x] ✅ **DIVIDE** — DIV — Rodeo: Modify › Drafting Aids › Even Divide…

#### Layers, properties and settings

- [x] ✅ **LAYER** — LA — Rodeo: Layers panel (classes as layers)
- [ ] 🟡 **PROPERTIES** — PR, CH, MO — Rodeo: Object Info palette
- [ ] 🟡 **ADCENTER** — ADC — Rodeo: Resources palette
- [ ] 🟡 **TOOLPALETTES** — TP — Rodeo: Toolsets palette
- [ ] 🟡 **OSNAP** — OS — Rodeo: View › Snap to Objects, a toggle; no settings dialog
- [ ] 🟡 **SNAP** — SN — Rodeo: View › Snap to Grid, a toggle; no spacing
- [ ] 🟡 **SECTIONPLANE** — SPLANE — Rodeo: Model › Section Solids… — cuts solids, not a section plane object
- [x] ✅ **UNITS** — UN — Rodeo: File › Document Settings › Units…
- [x] ✅ **OPTIONS** — OP — Rodeo: Edit › Preferences…
- [x] ✅ **PURGE** — PU — Rodeo: Tools › Utilities › Purge…
- [x] ✅ **VSCURRENT** — VS — Rodeo: View › Rendering options (Wireframe, Hidden Line, Shaded, Realistic, Sketch, Path Traced)
- [x] ✅ **EXPORT** — EXP — Rodeo: File › Export (PDF, DXF, SVG options)
- [x] ✅ **EXPORTPDF** — EPDF — Rodeo: File › Export › Export PDF…
- [x] ✅ **IMPORT** — IMP — Rodeo: File › Import (DWG, DXF, PDF options)
- [x] ✅ **PLOT** — PRINT — Rodeo: File › Print…
- [x] ✅ **QSAVE** — typed name — Rodeo: File › Save
- [x] ✅ **HIDEPALETTES** — POFF — Rodeo: palettes put away, run only when they are shown (Rodeo's toggle, used one way)
- [ ] 🟡 **3DORBIT** — ORBIT — Rodeo: View › Rotate 3D View…

#### Zoom, pan, regen and undo

- [ ] 🟡 **ZOOM** — Z — Rodeo: View › Fit to Window, Fit to Objects, Previous, Window, Selection — options All, Extents, Previous, Window, Object; no typed scale factor (nX). Z itself is not in the guide
- [x] ✅ **PAN** — P — Rodeo: Pan tool (the guide's line for P has a wrong description; the name is PAN)
- [x] ✅ **REGEN** — RE — Rodeo: Regenerate
- [x] ✅ **REGENALL** — REA — Rodeo: Regenerate
- [ ] 🟡 **REDRAW** — R — Rodeo: Regenerate — Rodeo's REDRAW regenerates, where AutoCAD's only redraws the screen
- [ ] 🟡 **REDRAWALL** — RA — Rodeo: Regenerate — as REDRAW

#### Dimensions

- [x] ✅ **DIMANGULAR** — DAN — Rodeo: Angular dimension
- [x] ✅ **DIMARC** — DAR — Rodeo: Arc Length dimension
- [x] ✅ **DIMBASELINE** — DBA — Rodeo: Baseline dimension
- [x] ✅ **DIMCONTINUE** — DCO — Rodeo: Chain dimension
- [x] ✅ **DIMDIAMETER** — DDI — Rodeo: Diameter dimension
- [x] ✅ **DIMORDINATE** — DOR — Rodeo: Ordinate dimension
- [x] ✅ **DIMRADIUS** — DRA — Rodeo: Radius dimension

#### Inquiry

- [x] ✅ **DIST** — DI — Rodeo: Measure tool (distance)
- [ ] 🟡 **MEASUREGEOM** — MEA — Rodeo: Measure tool — measures distance; AutoCAD's also gives radius, angle, area and volume
- [x] ✅ **AREA** — AA — Rodeo: Area command
- [x] ✅ **LIST** — LI — Rodeo: List command
- [ ] ➖ **MEASURE** — ME — Rodeo: — — AutoCAD's MEASURE places points at intervals along an object; Rodeo has no such command. The look used to run Measure (distance) here, which was wrong; removed
- [ ] ➖ **ID** — ID — Rodeo: — — no point-coordinates readout command
- [ ] 🟡 **QUICKPROPERTIES** — QP — Rodeo: Window › Palettes › Object Info — the whole Object Info palette, not a short list by the cursor
- [ ] ➖ **QUICKCALC** — QC — Rodeo: — — no calculator palette

#### Other

- [ ] ➖ **TABLE** — TB — Rodeo: — — Rodeo's Create Report is not AutoCAD's table object; the look used to run it here, which was wrong; removed. The ribbon's Table button still opens Create Report
- [ ] 🟡 **REVOLVE** — REV — Rodeo: Model › Sweep… — Sweep turns a 2D profile round an axis; Rodeo revolves round the shape's own axis, where AutoCAD asks for the axis
- [x] ✅ **SHOWPALETTES** — PON — Rodeo: palettes shown again when they are put away (the same toggle, run only when they are away)
- [ ] ⛔ **QUIT** — EXIT, Ctrl+Q — Rodeo: — — the browser keeps the exit key; Rodeo can't quit

#### Blocks, text and references

- [ ] 🟡 **ATTEDIT** — ATE — Rodeo: Tools › Utilities › Change Symbol Attrs… — changes a symbol's attributes; no prompt per attribute
- [ ] 🟡 **BEDIT** — BE — Rodeo: Modify › Edit Symbol — edits a symbol, not a block definition
- [ ] 🟡 **BCLOSE** — BC — Rodeo: Modify › Exit Symbol — leaves the symbol editor
- [ ] 🟡 **GRADIENT** — GD — Rodeo: Modify › Hatch… — gradient fills are in the Hatch dialog
- [ ] 🟡 **HATCHEDIT** — HE — Rodeo: Modify › Hatch… — the hatch dialog, not an edit prompt
- [ ] 🟡 **IMAGEADJUST** — IAD — Rodeo: Modify › Bitmap › Adjustments › Brightness/Contrast… — brightness and contrast only
- [ ] 🟡 **IMAGE** — IM — Rodeo: File › Import › Import Image File(s)… — AutoCAD opens the External References palette; Rodeo imports the image
- [ ] 🟡 **IMAGEATTACH** — IAT — Rodeo: File › Import › Import Image File(s)… — imports the image; nothing is attached
- [ ] 🟡 **IMAGECLIP** — ICL — Rodeo: Modify › Bitmap › Crop — crops the image rather than clipping it to a boundary
- [ ] 🟡 **EXTERNALREFERENCES** — ER — Rodeo: Window › Palettes › Resource Manager — lists resources; no attach or reload
- [ ] 🟡 **XREF** — XR — Rodeo: Window › Palettes › Resource Manager — as ER; nothing is attached
- [ ] 🟡 **XCLIP** — XC — Rodeo: View › Clip Cube — a clip cube, not a clip boundary on a reference
- [ ] 🟡 **XLINE** — XL — Rodeo: Modify › Guides › Make Guide — a guide line, not an infinite construction line
- [ ] 🟡 **STYLE** — ST — Rodeo: Text › Text Style › Class Text Style — the class's text style; no style manager
- [ ] 🟡 **RENAME** — REN — Rodeo: Tools › Utilities › Batch Rename… — renames objects, not named definitions
- [x] ✅ **SPELL** — SP — Rodeo: Text › Check Spelling…

#### Modify, views and tools

- [ ] 🟡 **DRAWORDER** — DR — Rodeo: Modify › Send Forward, Send Backward, Send to Front, Send to Back — the options Above and Under step one order, not relative to a named object
- [ ] 🟡 **CAMERA** — CAM — Rodeo: Camera tool — places a camera; the prompts are Rodeo's
- [ ] 🟡 **MLEADERALIGN** — MLA — Rodeo: Modify › Align › Align/Distribute Leader Lines…
- [ ] 🟡 **SECTION** — SEC — Rodeo: Model › Cut 2D Section — cuts a section; no region is made
- [ ] 🟡 **SLICE** — SL — Rodeo: Model › Cut 3D Section — cuts solids; no slice prompt
- [ ] 🟡 **DATAEXTRACTION** — DX — Rodeo: Tools › Reports › Create Report… — a report, not a table of extracted data
- [ ] 🟡 **CHECKSTANDARDS** — CHK — Rodeo: Tools › Check File Health… — checks the file's health, not drawing standards
- [ ] 🟡 **UCSMAN** — UC — Rodeo: Modify › Working Plane › Set Working Plane — sets the working plane; no UCS manager
- [ ] 🟡 **ETRANSMIT** — ZIP — Rodeo: File › Export › Export Original Files… — exports the originals; no zipped transmittal file
- [ ] 🟡 **SCRIPT** — SCR — Rodeo: Tools › Plug-ins › Run Script… — runs Rodeo's scripts, not AutoCAD script files
- [ ] 🟡 **FILTER** — FI — Rodeo: Edit › Select by Query… — selects by query, not by filter list
- [ ] 🟡 **NAVVCUBE** — CUBE — Rodeo: View › Onscreen View Control › Show Cube — toggles the cube
- [ ] 🟡 **NAVSWHEEL** — WHEEL — Rodeo: View › Onscreen View Control › Show Compass Ring — toggles the compass ring, not a navigation wheel
- [ ] 🟡 **VIEW** — V — Rodeo: Window › Palettes › Named Views — lists the saved views; no save or restore prompts
- [ ] 🟡 **DDVPOINT** — VP — Rodeo: View › Set 3D View… — a dialog, not the viewpoint prompt
- [ ] 🟡 **SHADEMODE** — SHA — Rodeo: View › Rendering › Shaded — one style; no option prompt
- [ ] 🟡 **VISUALSTYLES** — VSM — Rodeo: View › Rendering › Shaded Options…
- [ ] 🟡 **NEWVIEW** — NVIEW — Rodeo: View › Save View… — saves a named view
- [ ] 🟡 **MVIEW** — MV — Rodeo: View › Create Viewport… — makes a viewport
- [ ] 🟡 **PSPACE** — PS — Rodeo: Window › Palettes › Sheet Layers — opens the sheet layers; Rodeo has no paper space switch
- [ ] 🟡 **MSPACE** — MS — Rodeo: Window › Palettes › Design Layers — opens the design layers; Rodeo has no model space switch
- [ ] 🟡 **LAYOUT** — LO — Rodeo: Window › Palettes › Layouts
- [ ] 🟡 **RENDER** — RR — Rodeo: View › Render Studio — the render workspace; AutoCAD's render window is Render Studio's frame
- [ ] 🟡 **RENDERWIN** — RW — Rodeo: View › Render Studio
- [ ] 🟡 **RENDERPRESETS** — RP — Rodeo: View › Render Settings
- [ ] 🟡 **RPREF** — RPR — Rodeo: View › Render Settings
- [ ] 🟡 **TOOLBAR** — TO — Rodeo: Window › Top Bar › Tools — shows the tools bar of the top bar, no toolbar list
- [ ] 🟡 **QCUI** — QCUI — Rodeo: Window › Workspaces › Menus… — the menus customisation, not AutoCAD's CUI editor

#### Settings and palettes

- [ ] 🟡 **DSETTINGS** — DS — Rodeo: Tools › Snap Settings… — snap and grid settings only
- [ ] 🟡 **COLOR** — COL — Rodeo: Window › Palettes › Color — the Color palette; no current colour prompt
- [ ] 🟡 **MATERIALS** — MAT — Rodeo: Window › Palettes › Materials — opens the palette
- [ ] 🟡 **LWEIGHT** — LW — Rodeo: Tools › Options › Line Thickness… — line thickness settings

## Habits

- [x] ✅ **Enter repeats the last command** — Enter on an empty line over the drawing — Rodeo: repeats the last command (command line code)
- [x] ✅ **Space repeats the last command** — Space with no command at work — Rodeo: repeats the last command, as in the command line code. Autodesk's Mac help says Space repeats; its Windows help not confirmed
- [ ] 🟡 **Right-click** — right-click in the drawing — Rodeo: opens Rodeo's menu. AutoCAD's default is a right-click that repeats the last command or acts as Enter during a command, with a longer click for the menu; the Windows default can't be confirmed from Autodesk's pages
- [x] ✅ **Esc cancels** — Esc — Rodeo: cancels the command in the command line; with no command, Esc is Select None (Edit › Select None)
- [x] ✅ **Window and crossing selection by drag direction** — drag left to right for a window, right to left for a crossing — Rodeo: box select in tools/select.ts: left-to-right is a window, right-to-left a crossing
- [x] ✅ **Middle-drag pans** — middle button drag — Rodeo: mouse middle is pan
- [ ] ➖ **Double-click middle wheel zooms to extents** — middle button double-click — Rodeo: no code for it; the editor has no middle-button double-click zoom (checked by searching the source)
- [x] ✅ **Several layers at once in Layer Properties** — Ctrl-click or Shift-click rows — Rodeo: picks several; a picked row's On icon sets them all, and Delete Layer deletes them all
- [ ] 🟡 **Grips** — click an object, then a grip — Rodeo: handles on selected objects; AutoCAD's grip modes (stretch, move, rotate, scale, mirror, cycled with Enter and Space) not checked

## Open questions

- Source: the guide was copied from a browser into a saved file (autodesk.com/shortcuts/autocad, "AutoCAD shortcuts & hotkey guide"; the page says AutoCAD 2027 is out). The 2026 Shortcut Keys Reference was read through a summary tool, not the raw page. The autodesk.com page returned 403 to a direct fetch.
- Ctrl+D: the guide says Toggle coordinate display; the 2026 reference says Dynamic UCS. The guide also lists Ctrl+I as Toggle Coords, as the reference does.
- Ctrl+W: the guide doesn't list it. The 2026 reference says selection cycling; another 2026 help topic (ADSTPR) says object snap tracking.
- Ctrl+J and Ctrl+M (repeat last command): in the 2026 reference, not the guide.
- F6: the guide says Toggle Dynamic UCS; the 2026 reference says UCSDETECT. Rodeo has neither.
- Guide errors: its PAN line has a description that belongs to another command (a parameter for a dynamic block); its UNHIDE line is garbled ("UNHIDE / UNISOLATE" before UNISOLATEOBJECTS, which reads as UNHIDE's command); U (UNDO) and Z (ZOOM) are missing from its hot-key list, though acad.pgp has them.
- Aliases the look has that the guide doesn't list (kept from the look's acad.pgp table, not checked against Autodesk): CP, DLI, DAL, Z, U, 3DO, LS, DIMRAD, DIMDIA, DIMANG, DIMBASE, DIMCONT, DIMORD, DC, 3M, 3R, 3A, PROPS, ISOLATE, UNISOLATE, UNHIDE, LEAD.
- Aliases in the guide that Rodeo has no command for, not given their own line: AP, ARM, ARR, ARS, ARU, ATI, ATT, BO, BS, BVS, CBAR, CT, D, DBC, DCE, DCON, DDA, DED, DJL, DJO, DL, DLU, DO, DOV, DRE, DRM, DV, ED, FS, GCON, INF, IO, JOG, LAS, LEN, LESS, LT, LTS, MLC, MLE, MLS, MORE, MSM, NSHOT, PA, PAR, PARAM, PATCH, PC, PCATTACH, PCINDEX, PE, PRE, PSOLID, PYR, QVD, QVDC, QVL, QVLC, RC, REG, SET, SO, SPE, SPLAY, SPLIT, SSM, STA, TA, TEDIT, TH, TI, TOL, TS, VGO, VPLAY, W, WE, XA, XB, ZEBRA. Each is in the look's aliases table with AutoCAD's own command name and no command behind it, so typing one says Unknown command with that name (for example AP says Unknown command "APPLOAD"). The aliases with their own lines above are ME, TB, ID, QC and EXIT, which are also Unknown command; EXIT (QUIT) is ⛔.
- The Ctrl+Shift+L, Ctrl+J, Ctrl+M, Ctrl+G, Ctrl+B, Ctrl+F and Ctrl+L keys this layout adds take Rodeo's ⌘ keys for Rotate Right, Join, Group, Send to Back, Send to Front and Rotate Left. Those commands stay in the menus.
- The ribbon's Measure button tooltip shows MEA (MEASUREGEOM); its Table button shows no key.
- Mac keys: the guide and the reference give Windows keys only; Ctrl is ⌘ on a Mac per the brief.
- Browser keys not tested: Ctrl+1 to Ctrl+9 and Ctrl+0 may be taken by the browser's tab switching or zoom in Chrome, and Ctrl+PageUp/PageDown too. keys.cjs confirms each key's command exists; it doesn't press them in a browser.
- Select All (Ctrl+A) and Repeat Last Command (Ctrl+J/M): not tested beyond the command existing.

## Next

1. Check the 🟡 typed commands by running them: ARC and ELLIPSE first prompts, BLOCK, ARRAY, ALIGN, EXTEND, STRETCH, ZOOM.
2. Confirm the Ctrl+Shift+L, Ctrl+J/M and Ctrl+B/F/G/L keys in a browser (they change Rodeo's own keys in this layout).
3. Engine work: Quick Properties, polar and object snap tracking (greyed in the status bar), grips, middle-button double-click for zoom extents, and a MEASURE that spaces points along an object.
