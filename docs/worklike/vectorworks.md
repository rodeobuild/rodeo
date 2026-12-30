# Vectorworks layout

| | |
|---|---|
| Look | `web/src/app/looks/vectorworks.ts` (keys in the look; code commands in `web/src/app/looks/vwKeys.ts`) |
| Application | Vectorworks 2026 (Windows and Mac); 2025 agrees except where a line says so |
| Source | [Vectorworks 2026 Keyboard Shortcuts (PDF)](https://app-help.vectorworks.net/2026/eng/assets/docs/VWKeyboardShortcuts.pdf) |
| Last checked | 2026-12-21 |

Vectorworks' own default keys for its tools, menus, palettes and arrow keys, with its tool letters and numbers the only single keys that pick tools (`toolKeys: "own"`). Each line gives the Windows key, and the Mac key where the list gives a different one. The layout keys the tools, the Ctrl (⌘) menu keys that Rodeo has a command for, the number pad and the arrow keys. Keys the browser keeps are ⛔. Not built yet: Move Page, Component Join, NURBS, Rotate View, Texture and the Vectorworks-only habits (see Next).

Its chrome follows View › Appearance: light is the start, and Dark (or System on a dark computer) gives Vectorworks' dark greys, set in `vectorworks.css` with the colours in `--vw-*` variables; the drawing stays white paper unless Dark Canvas is on.

## Keys

### Tools

- [x] ✅ **Selection** — X — Rodeo: X picks Select (`again`). Selection is `x`, not Rodeo's V
- [x] ✅ **Pan** — H — Rodeo: Pan tool
- [ ] ➖ **Move Page** — Alt+Z (Mac Option+Z) — Rodeo: — — Rodeo has no print page to move
- [x] ✅ **Flyover** — Shift+C — Rodeo: Flyover tool
- [x] ✅ **Zoom** — C — Rodeo: Zoom tool (C C zooms in by two, see Ctrl+1 and Habits)
- [x] ✅ **Text** — 1 — Rodeo: Text tool
- [x] ✅ **Callout** — Alt+1 (Mac Option+1) — Rodeo: Callout tool
- [x] ✅ **2D Locus** — 0 (zero) — Rodeo: 2D Locus tool. Replaces Rodeo's 0 (Fit to Window), as Vectorworks uses 0 here
- [x] ✅ **Symbol Insertion** — Alt+0 (Mac Option+0) — Rodeo: Symbol Insertion tool
- [x] ✅ **Line** — 2 — Rodeo: Line tool
- [x] ✅ **Double Line** — Alt+2 (Mac Option+2) — Rodeo: Double Line tool
- [x] ✅ **Rectangle** — 4 — Rodeo: Rectangle tool
- [x] ✅ **Rounded Rectangle** — Alt+4 (Mac Option+4) — Rodeo: Rounded Rectangle tool
- [x] ✅ **Circle** — 6 — Rodeo: Circle tool
- [x] ✅ **Oval** — Alt+6 (Mac Option+6) — Rodeo: Oval tool
- [x] ✅ **Arc** — 3 — Rodeo: Arc tool
- [x] ✅ **Quarter Arc** — Alt+3 (Mac Option+3) — Rodeo: Quarter Arc tool
- [x] ✅ **Freehand** — Alt+5 (Mac Option+5) — Rodeo: Freehand tool
- [x] ✅ **Polyline** — 5 — Rodeo: Polyline tool
- [x] ✅ **2D Polygon** — 8 — Rodeo: Polygon tool
- [x] ✅ **Double-Line Polygon** — Alt+8 (Mac Option+8) — Rodeo: Double Line Polygon tool
- [x] ✅ **Regular Polygon** — Alt+Shift+R (Mac Option+Shift+R) — Rodeo: Regular Polygon tool
- [x] ✅ **Spiral** — Alt+Shift+S (Mac Option+Shift+S) — Rodeo: Spiral tool
- [x] ✅ **Eyedropper** — Shift+E — Rodeo: Eyedropper tool
- [x] ✅ **Visibility** — V — Rodeo: Visibility tool
- [x] ✅ **Attribute Mapping** — Shift+A (Mac Option+A) — Rodeo: Attribute Mapping tool (Mac key chosen by IS_MAC)
- [x] ✅ **Reshape** — - (hyphen) — Rodeo: Reshape tool
- [x] ✅ **Rotate** — Alt+= (Mac Option+=) — Rodeo: Rotate tool
- [x] ✅ **Mirror** — = — Rodeo: Mirror tool
- [x] ✅ **Split** — L — Rodeo: Split tool
- [x] ✅ **Connect/Combine** — ; (semi-colon) (Mac Option+L) — Rodeo: Connect tool (Mac key chosen by IS_MAC)
- [x] ✅ **Trim** — Alt+Shift+L (Mac Option+Shift+L) — Rodeo: Trim tool
- [x] ✅ **Fillet** — 7 — Rodeo: Fillet tool
- [x] ✅ **Chamfer** — Alt+7 (Mac Option+7) — Rodeo: Chamfer tool
- [x] ✅ **Offset** — Shift+- (hyphen) — Rodeo: Offset tool
- [x] ✅ **Clip** — Shift+N (Mac Option+C) — Rodeo: Clip tool (Mac key chosen by IS_MAC)
- [x] ✅ **Move by Points** — Shift+M — Rodeo: Move by Points tool
- [ ] ➖ **Texture** — Shift+T — Rodeo: — — Rodeo has no texture tool (its texture mapping is in the Resources palette)

#### Building Shell tool set

- [x] ✅ **Wall** — 9 — Rodeo: Wall tool
- [x] ✅ **Wall Join** — Alt+J (Mac Option+J) — Rodeo: Wall Join tool
- [ ] ➖ **Component Join** — Alt+Shift+J (Mac Option+Shift+J) — Rodeo: — — no component join
- [x] ✅ **Door** — Alt+Shift+D (Mac Option+Shift+D) — Rodeo: Door tool
- [x] ✅ **Window** — Shift+D (Mac Option+Shift+W) — Rodeo: Window tool (Mac key chosen by IS_MAC)

#### 3D Modeling tool set

- [ ] 🟡 **Set Working Plane** — Shift+1 — Rodeo: Modify › Working Plane › Set Working Plane (a menu row, not checked against Vectorworks' tool)
- [x] ✅ **Align Plane** — Alt+Shift+1 (Mac Option+Shift+1) — Rodeo: Align Plane tool
- [x] ✅ **Push/Pull** — Shift+R — Rodeo: Push/Pull tool
- [x] ✅ **3D Locus** — Shift+0 (zero) — Rodeo: 3D Locus tool
- [ ] ➖ **NURBS Curve** — Shift+7 — Rodeo: — — no NURBS curve tool
- [x] ✅ **Sphere** — Shift+3 — Rodeo: Sphere tool
- [x] ✅ **Hemisphere** — Alt+Shift+3 (Mac Option+Shift+3) — Rodeo: Hemisphere tool
- [x] ✅ **Fillet Edge** — Shift+F — Rodeo: Fillet Edge tool
- [x] ✅ **Chamfer Edge** — Shift+J — Rodeo: Chamfer Edge tool
- [x] ✅ **Shell Solid** — Shift+G — Rodeo: Shell Solid tool
- [x] ✅ **Loft Surface** — Shift+K — Rodeo: Loft Surface tool
- [x] ✅ **Extract** — Shift+L — Rodeo: Extract tool
- [ ] ➖ **Create Contours** — Shift+H — Rodeo: — — Model › Create Contours… is a dialog, not the tool
- [x] ✅ **Project** — Shift+; (semi-colon) — Rodeo: Project tool
- [x] ✅ **Analysis** — Shift+' (apostrophe) (Mac Shift+A) — Rodeo: Analysis tool (Mac key chosen by IS_MAC)

#### Visualization tool set

- [x] ✅ **Walkthrough** — Shift+U — Rodeo: Walkthrough tool
- [x] ✅ **Translate View** — Shift+V — Rodeo: Translate View tool
- [ ] ➖ **Rotate View** — Shift+W — Rodeo: — — no rotate-view tool (Rodeo's Rotate 3D View… is a dialog)
- [x] ✅ **Light** — Shift+Z — Rodeo: Light tool
- Attribute Mapping is also in this set (Shift+A, Mac Option+A): see Tools above.

#### Dims/Notes tool set

- [ ] ⬜ **Constrained Linear Dimension** — N — Rodeo: — — Rodeo's linear Dimension is the nearest. Not keyed: Vectorworks' constrained mode is not checked against Rodeo's
- [x] ✅ **Angular Dimension** — . (period) — Rodeo: Dimension, Angular mode
- [x] ✅ **Radial Dimension** — , (comma) — Rodeo: Dimension, Radial mode

### Menu commands

Ctrl is ⌘ on a Mac. Rodeo's own menu keys, where they match, are used as they are.

#### File

- [ ] ⛔ **New** — Ctrl+N — Rodeo: — — the browser keeps Ctrl+N
- [x] ✅ **Open** — Ctrl+O — Rodeo: File › Open… (its menu key)
- [ ] ⛔ **Close** — Ctrl+W — Rodeo: — — the browser keeps Ctrl+W
- [x] ✅ **Save** — Ctrl+S — Rodeo: File › Save (its menu key)
- [x] ✅ **Save As** — Ctrl+Shift+S — Rodeo: File › Save As… (its menu key)
- [x] ✅ **Page Setup** — Ctrl+Alt+P — Rodeo: File › Page Setup…
- [x] ✅ **Print** — Ctrl+P — Rodeo: File › Print… (its menu key)
- [ ] ⛔ **Quit** — Alt+F4 or Ctrl+Q — Rodeo: — — the browser or the system keeps them

#### Edit

- [x] ✅ **Undo** — Ctrl+Z — Rodeo: Edit › Undo (its menu key)
- [x] ✅ **Redo** — Ctrl+Y — Rodeo: Edit › Redo, its key in this layout's menu (Rodeo's ⇧⌘Z is the Plug-in Manager here)
- [x] ✅ **Repeat [last command]** — R — Rodeo: Edit › Repeat Last Command (see Miscellaneous)
- [x] ✅ **Cut** — Ctrl+X — Rodeo: Edit › Cut (its menu key)
- [x] ✅ **Copy** — Ctrl+C — Rodeo: Edit › Copy (its menu key)
- [x] ✅ **Paste** — Ctrl+V — Rodeo: Edit › Paste (its menu key)
- [x] ✅ **Paste in Place** — Ctrl+Alt+V — Rodeo: Edit › Paste in Place (its menu key)
- [x] ✅ **Duplicate** — Ctrl+D — Rodeo: Edit › Duplicate (its menu key)
- [x] ✅ **Duplicate Array** — Ctrl+Alt+Shift+D — Rodeo: Edit › Duplicate Array…
- [x] ✅ **Select All** — Ctrl+A — Rodeo: Edit › Select All (its menu key)

#### View

- [x] ✅ **Zoom–Normal Scale** — Ctrl+3 — Rodeo: View › Normal Scale
- [x] ✅ **Zoom–Fit to Page Area** — Ctrl+4 — Rodeo: View › Fit to Page Area
- [x] ✅ **Zoom–Fit to Objects** — Ctrl+6 — Rodeo: View › Fit to Objects (its menu key)
- [ ] 🟡 **Standard views–Top/Plan or Rotated Top/Plan** — Ctrl+5 — Rodeo: View › Rotated Top/Plan (its menu key). Not checked whether it toggles back to Top/Plan as Vectorworks' does
- [ ] ⛔ **Rendering–Wireframe** — Ctrl+Shift+W — Rodeo: — — the browser keeps Ctrl+Shift+W (close window)
- [x] ✅ **Rendering–Shaded** — Ctrl+Shift+G — Rodeo: View › Rendering › Shaded
- [ ] ⬜ **Rendering–Final Quality** — Ctrl+Shift+F — Rodeo: — — Rodeo's Realistic is a different renderer; not keyed
- [x] ✅ **Rendering–Hidden Line** — Ctrl+Shift+E — Rodeo: View › Rendering › Hidden Line
- [ ] 🟡 **Rendering–Dashed Hidden Line** — Ctrl+Shift+D — Rodeo: View › Rendering › Dashed Hidden Line. A browser's bookmark key may take it first; not checked in a browser
- [ ] ➖ **Rendering–Sketch Options** — Ctrl+Shift+Alt+S — Rodeo: — — Rodeo has the Sketch rendering mode but no sketch options
- [ ] ➖ **Rendering–Final Shaded Polygon** — Ctrl+Shift+P — Rodeo: — — no such rendering
- [x] ✅ **Multiple View Panes–Enable** — M — Rodeo: View › Multiple View Panes › Enable Multiple View Panes (see Miscellaneous)
- [ ] 🟡 **Set 3D View** — Ctrl+0 — Rodeo: View › Set 3D View…. This takes Rodeo's Ctrl+0 (Fit to Window), which this layout doesn't need
- [x] ✅ **Create Multiple Viewports** — Ctrl+Shift+M — Rodeo: View › Create Multiple Viewports… (its menu key)
- [x] ✅ **Next View** — Ctrl+Shift+. (period) — Rodeo: View › Next View
- [x] ✅ **Previous View** — Ctrl+Shift+, (comma) — Rodeo: View › Previous View
- [x] ✅ **Class Options–Active Only** — Ctrl+Shift+Alt+3 — Rodeo: View › Class Options › Active Only (its menu key)
- [x] ✅ **Class Options–Gray Others** — Ctrl+Shift+Alt+4 — Rodeo: View › Class Options › Gray Others (its menu key)
- [x] ✅ **Class Options–Gray/Snap Others** — Ctrl+Shift+Alt+5 — Rodeo: View › Class Options › Gray/Snap Others (its menu key)
- [x] ✅ **Class Options–Show Others** — Ctrl+Shift+Alt+6 — Rodeo: View › Class Options › Show Others (its menu key)
- [x] ✅ **Class Options–Show/Snap Others** — Ctrl+Shift+Alt+7 — Rodeo: View › Class Options › Show/Snap Others (its menu key)
- [x] ✅ **Class Options–Show/Snap/Modify Others** — Ctrl+Shift+Alt+8 — Rodeo: View › Class Options › Show/Snap/Modify Others (its menu key)
- [x] ✅ **Layer Options–Active Only** — Ctrl+Alt+3 — Rodeo: View › Layer Options › Active Only (its menu key)
- [x] ✅ **Layer Options–Gray Others** — Ctrl+Alt+4 — Rodeo: View › Layer Options › Gray Others (its menu key)
- [x] ✅ **Layer Options–Gray/Snap Others** — Ctrl+Alt+5 — Rodeo: View › Layer Options › Gray/Snap Others (its menu key)
- [x] ✅ **Layer Options–Show Others** — Ctrl+Alt+6 — Rodeo: View › Layer Options › Show Others (its menu key)
- [x] ✅ **Layer Options–Show/Snap Others** — Ctrl+Alt+7 — Rodeo: View › Layer Options › Show/Snap Others (its menu key)
- [x] ✅ **Layer Options–Show/Snap/Modify Others** — Ctrl+Alt+8 (Mac Ctrl+Alt+9) — Rodeo: View › Layer Options › Show/Snap/Modify Others. On a Mac the sheet gives Cmd+Option+9, as macOS keeps Cmd+Option+8

#### Modify

- [x] ✅ **Group** — Ctrl+G — Rodeo: Modify › Group (its menu key)
- [x] ✅ **Ungroup** — Ctrl+U — Rodeo: Modify › Ungroup (its menu key)
- [x] ✅ **Edit <editing mode>** — Ctrl+[ — Rodeo: Modify › Edit Group (its menu key)
- [x] ✅ **Exit <editing mode>** — Ctrl+] — Rodeo: Modify › Exit Group (its menu key)
- [ ] 🟡 **Show Guides** — Ctrl+Alt+G — Rodeo: Modify › Guides › Show Guides. It toggles, so pressed again it hides them
- [ ] ➖ **Hide Guides** — Ctrl+Shift+Alt+G — Rodeo: — — Rodeo has no separate Hide Guides (Show Guides toggles)
- [x] ✅ **Unrotate 3D Objects** — Ctrl+Shift+0 — Rodeo: Modify › Unrotate 3D Objects (its menu key)
- [ ] ➖ **Convert to NURBS** — Ctrl+Alt+N — Rodeo: — — no NURBS conversion
- [x] ✅ **Convert to Group** — Ctrl+K — Rodeo: Modify › Convert › Convert to Group (its menu key)
- [x] ✅ **Convert to Mesh** — Ctrl+Alt+R — Rodeo: Modify › Convert › Convert to Mesh
- [x] ✅ **Convert to 3D Polys** — Ctrl+Alt+O — Rodeo: Modify › Convert › Convert to 3D Polygons
- [x] ✅ **Move** — Ctrl+M — Rodeo: Modify › Move…
- [x] ✅ **Move 3D** — Ctrl+Alt+M — Rodeo: Modify › Move 3D…
- [x] ✅ **Send to Front** — Ctrl+F — Rodeo: Modify › Send to Front (its menu key)
- [x] ✅ **Send Forward** — Ctrl+Alt+F — Rodeo: Modify › Send Forward (its menu key)
- [x] ✅ **Send to Back** — Ctrl+B — Rodeo: Modify › Send to Back (its menu key)
- [x] ✅ **Send Backward** — Ctrl+Alt+B — Rodeo: Modify › Send Backward (its menu key)
- [ ] 🟡 **Align to Grid** — Ctrl+- (hyphen) — Rodeo: Modify › Align › Align to Grid. This takes Rodeo's Ctrl+- (Zoom Out)
- [ ] 🟡 **Align/Distribute** — Ctrl+= — Rodeo: Modify › Align › Align/Distribute…. This takes Rodeo's Ctrl+= (Zoom In)
- [x] ✅ **Align/Distribute 3D** — Ctrl+Shift+= — Rodeo: Modify › Align › Align/Distribute 3D… (its menu key)
- [x] ✅ **Rotate Left 90°** — Ctrl+L — Rodeo: Modify › Rotate Left 90° (its menu key)
- [x] ✅ **Rotate Right 90°** — Ctrl+Shift+R — Rodeo: Modify › Rotate Right 90°. Rodeo's own Ctrl+Shift+L is left as it is
- [x] ✅ **Flip Horizontal** — Ctrl+Shift+H — Rodeo: Modify › Flip Horizontal
- [x] ✅ **Flip Vertical** — Ctrl+Shift+V — Rodeo: Modify › Flip Vertical
- [x] ✅ **Rotate Each Left 90°** — Ctrl+Shift+/ — Rodeo: Modify › Rotate Each Left 90°
- [x] ✅ **Rotate Each Right 90°** — Ctrl+Shift+\ — Rodeo: Modify › Rotate Each Right 90°
- [ ] 🟡 **Set Working Plane** — Ctrl+\ — Rodeo: Modify › Working Plane › Set Working Plane (a menu row, as for Shift+1)
- [ ] ⛔ **Trim** — Ctrl+T — Rodeo: — — the browser keeps Ctrl+T
- [x] ✅ **Join** — Ctrl+J — Rodeo: Modify › Join › Join (its menu key)
- [x] ✅ **Join (no Trim)** — Ctrl+Shift+J — Rodeo: Modify › Join › Join (No Trim) (its menu key)
- [x] ✅ **Join and Fillet** — Ctrl+Alt+J — Rodeo: Modify › Join › Join and Fillet (its menu key)
- [x] ✅ **Add Surface** — Ctrl+Alt+Shift+A — Rodeo: Modify › Surfaces › Add Surface
- [x] ✅ **Clip Surface** — Ctrl+Alt+Shift+C — Rodeo: Modify › Surfaces › Clip Surface
- [x] ✅ **Intersect Surface** — Ctrl+Alt+Shift+I — Rodeo: Modify › Surfaces › Intersect Surface
- [x] ✅ **Compose** — Ctrl+Alt+Shift+P — Rodeo: Modify › Compose

#### Model

- [x] ✅ **Extrude** — Ctrl+E — Rodeo: Model › Extrude… (its menu key)
- [x] ✅ **Multiple Extrude** — Ctrl+Alt+E — Rodeo: Model › Multiple Extrude… (its menu key)
- [x] ✅ **Extrude Along Path** — Ctrl+Alt+X — Rodeo: Model › Extrude Along Path… (its menu key)
- [x] ✅ **Tapered Extrude** — Ctrl+Alt+U — Rodeo: Model › Tapered Extrude… (its menu key)
- [x] ✅ **Sweep** — Ctrl+Alt+W — Rodeo: Model › Sweep…
- [x] ✅ **Add Solids** — Ctrl+Alt+A — Rodeo: Model › Add Solids
- [x] ✅ **Subtract Solids** — Ctrl+Alt+S — Rodeo: Model › Subtract Solids
- [x] ✅ **Intersect Solids** — Ctrl+Alt+I — Rodeo: Model › Intersect Solids (its menu key)
- [x] ✅ **Section Solids** — Ctrl+Alt+T — Rodeo: Model › Section Solids… (its menu key)
- [x] ✅ **3D Power Pack–Create Fillet Surface** — Ctrl+Alt+Y — Rodeo: Model › 3D Power Pack › Create Fillet Surface… (its menu key)
- [x] ✅ **3D Power Pack–Create Planar Caps** — Ctrl+Alt+Q — Rodeo: Model › 3D Power Pack › Create Planar Caps (its menu key)
- [x] ✅ **3D Power Pack–Create Surface from Curves** — Ctrl+Alt+K — Rodeo: Model › 3D Power Pack › Create Surface from Curves (its menu key)

#### Lighting, Spotlight, Tools, Text, Window and the rest

- [x] ✅ **Spotlight Numbering** — Ctrl+Shift+Alt+N — Rodeo: Stage › Lighting › Spotlight Numbering…
- [x] ✅ **Find and Modify** — Ctrl+Shift+Alt+M — Rodeo: Tools › Find and Modify…
- [x] ✅ **Lighting–Auto Number Positions** — Ctrl+Shift+Alt+O — Rodeo: Stage › Lighting › Auto Number Positions
- [ ] ➖ **Lighting–Focus Lighting Devices** — Ctrl+Shift+Alt+F — Rodeo: — — no focus command of this kind
- [x] ✅ **Lighting–Replace Lighting Devices** — Ctrl+Shift+Alt+R — Rodeo: Stage › Lighting › Replace Lighting Devices…
- [x] ✅ **Lighting–Label Legend Manager** — Ctrl+Shift+Alt+L — Rodeo: Stage › Lighting › Label Legend Manager…
- [x] ✅ **Refresh Lighting Devices** — Ctrl+/ — Rodeo: Stage › Lighting › Refresh Lighting Devices (its menu key)
- [ ] ➖ **Energos–Project Settings** — Ctrl+Shift+Alt+E — Rodeo: — — no Energos settings
- [x] ✅ **Palettes–Object Info** — Ctrl+I — Rodeo: Window › Palettes › Object Info (its menu key)
- [ ] ⛔ **Palettes–Navigation** — Ctrl+Shift+N — Rodeo: — — the browser keeps Ctrl+Shift+N (new private window)
- [x] ✅ **Palettes–Visualization** — Ctrl+Shift+Alt+V — Rodeo: Window › Palettes › Visualization
- [x] ✅ **Palettes–Attributes** — Ctrl+Shift+A — Rodeo: Window › Palettes › Attributes
- [ ] 🟡 **Palettes–Working Planes** — Ctrl+Shift+K — Rodeo: Window › Palettes › Working Planes. This takes Rodeo's Ctrl+Shift+K (Search Everything)
- [ ] ⛔ **Palettes–Resource Manager** — Ctrl+R — Rodeo: — — the browser keeps Ctrl+R (reload)
- [x] ✅ **Palettes–Activate Object Info Palette** — Ctrl+` (back quote) — Rodeo: Window › Palettes › Activate Object Info Palette
- [x] ✅ **Palettes–Hide Enabled Palettes** — Mac Cmd+Shift+Option+H (not on Windows) — Rodeo: Window › Palettes › Hide Enabled Palettes, on a Mac. Windows has none in the sheet
- [x] ✅ **Plug-ins–Plug-in Manager** — Ctrl+Shift+Z — Rodeo: Tools › Plug-ins › Plug-in Manager…
- [ ] ➖ **Origin–User Origin** — Ctrl+9 — Rodeo: — — Rodeo has no user origin
- [ ] ➖ **Workspaces–Edit Current Workspace** — Ctrl+Shift+Alt+W — Rodeo: — — Rodeo splits this into Window › Workspaces › Menus… and Tool Shortcuts…
- [x] ✅ **Organization** — Ctrl+Shift+O — Rodeo: Tools › Organization… (its menu key)
- [ ] ⛔ **Format Text** — Ctrl+Shift+T — Rodeo: — — the browser keeps Ctrl+Shift+T (reopen closed tab)

### Other keys

- [ ] ➖ **Toggle SmartCursor Cues** — Y — Rodeo: — — no SmartCursor cue toggle
- [x] ✅ **Set Datum** — G — Rodeo: Rodeo's own G over the drawing (the layout leaves it to Rodeo)
- [x] ✅ **Snap Loupe** — Z — Rodeo: Rodeo's own Z over the drawing (the layout leaves it to Rodeo)
- [ ] ➖ **Toggle Angles Relative to Prior Segment** — / — Rodeo: — — none
- [ ] ➖ **Set Smart Point, Edge, or Vector** — T — Rodeo: — — none
- [ ] ➖ **Toggle Automatic Working Plane** — \ (backslash) — Rodeo: — — none
- [ ] ➖ **Suspend Snapping** — ` (back quote) — Rodeo: — — Rodeo's ` opens Smart Options, which the layout keeps
- [ ] ➖ **X-ray Select Mode** — B — Rodeo: — — none (Window › File X-ray… is a different command)
- [x] ✅ **Coincident Selection** — J — Rodeo: Rodeo's own J (held over objects that coincide; the layout leaves it to Rodeo)
- [ ] ➖ **Close Polygon, Polyline, Polygonal Wall Network, or Path Objects** — K — Rodeo: — — Rodeo closes a shape by clicking its first point
- [x] ✅ **Multiple View Panes** — M — Rodeo: View › Multiple View Panes › Enable Multiple View Panes
- [x] ✅ **Launch Quick Search** — F — Rodeo: Tools › Quick Search… (Rodeo's own F, which the layout leaves to Rodeo)
- [x] ✅ **Repeat Last Command** — R — Rodeo: Edit › Repeat Last Command
- [ ] 🟡 **Cycle through modes on Tool bar, 1st group** — U — Rodeo: the active tool's first mode group (nextMode). Rodeo's groups are not checked against Vectorworks'
- [ ] 🟡 **Cycle through modes on Tool bar, 2nd group** — I — Rodeo: the second mode group (nextMode)
- [ ] 🟡 **Cycle through modes on Tool bar, 3rd group** — O — Rodeo: the third mode group (nextMode)
- [ ] 🟡 **Cycle through modes on Tool bar, 4th group** — P — Rodeo: the fourth mode group (nextMode)
- [ ] 🟡 **Cycle through modes on Tool bar, 5th group** — [ — Rodeo: the fifth mode group (nextMode)
- [ ] 🟡 **Cycle through modes on Tool bar, 6th group** — ] — Rodeo: the sixth mode group (nextMode)
- [ ] 🟡 **Num0: Top/Plan or Rotated Top/Plan** — Num 0 — Rodeo: View › Standard Views › Top/Plan. Not checked whether it toggles to Rotated
- [x] ✅ **Num1: Left Isometric** — Num 1 — Rodeo: View › Standard Views › Left Isometric
- [x] ✅ **Num2: Front** — Num 2 — Rodeo: View › Standard Views › Front
- [x] ✅ **Num3: Right Isometric** — Num 3 — Rodeo: View › Standard Views › Right Isometric
- [x] ✅ **Num4: Left** — Num 4 — Rodeo: View › Standard Views › Left
- [x] ✅ **Num5: Top** — Num 5 — Rodeo: View › Standard Views › Top
- [x] ✅ **Num6: Right** — Num 6 — Rodeo: View › Standard Views › Right
- [x] ✅ **Num7: Left Rear Isometric** — Num 7 — Rodeo: View › Standard Views › Left Rear Isometric
- [x] ✅ **Num8: Back** — Num 8 — Rodeo: View › Standard Views › Back
- [x] ✅ **Num9: Right Rear Isometric** — Num 9 — Rodeo: View › Standard Views › Right Rear Isometric
- [ ] 🟡 **Pan Drawing** — Arrow — Rodeo: the arrow pans the drawing a fixed 50 px (direction and step are guesses; Vectorworks' is not checked)
- [ ] 🟡 **Nudge Objects** — Shift+Arrow — Rodeo: moves the selection one grid step at this zoom (Vectorworks' nudge distance is not checked)
- [ ] 🟡 **Move Objects** — Shift+Ctrl+Arrow — Rodeo: moves the selection ten grid steps
- [ ] 🟡 **Switch Active Layer** — Ctrl+Arrow up and down — Rodeo: the previous and next design layer in the layer list (sheet layers are not taken)
- [ ] 🟡 **Switch Active Class** — Ctrl+Arrow left and right — Rodeo: the previous and next class in the class list
- [ ] ➖ **Switch Saved View** — Alt+Arrow — Rodeo: — — Rodeo's Previous and Next View go through the view history, not the saved views
- [ ] 🟡 **Increase zoom by a factor of 2** — Ctrl+1 — Rodeo: zooms in by two about the window's middle; a browser may take Ctrl+1 for its tabs (see Open questions)
- [x] ✅ **Decrease zoom by a factor of 2** — Ctrl+2 — Rodeo: zooms out by two about the window's middle

## Habits

Mouse moves, double-clicks, keys pressed twice or held, and the like.

- [x] ✅ **Selection, X X** — X X — Rodeo: X picks Select, and X pressed twice in quick succession (within half a second) deselects everything, as Vectorworks' help says; a single X in Select keeps the selection
- [ ] 🟡 **Zoom, C C** — C C — Rodeo: C picks Zoom, and C pressed twice quickly zooms in by two (the zoom tool's own click zooms by two as well)
- [ ] ➖ **Refresh the drawing view** — double-click the Pan tool — Rodeo: — — not built
- [ ] ➖ **Set the print page origin to the user origin** — double-click Move Page — Rodeo: — — no Move Page
- [ ] 🟡 **Increase zoom by a factor of 2** — double-click the Zoom tool — Rodeo: a click of the zoom tool zooms in by two; a double-click is not checked
- [ ] 🟡 **Decrease zoom by a factor of 2** — Alt-double-click the Zoom tool — Rodeo: Alt makes the zoom tool's click zoom out by two; a double-click is not checked
- [ ] ➖ **Make the layer plane the current working plane** — double-click the Set Working Plane tool — Rodeo: — — not checked, nothing found in the code
- [ ] ➖ **Open or edit a resource** — Ctrl-double-click a resource name or thumbnail — Rodeo: — — Rodeo's double-click on resource names opens the editor for some kinds (Resource Manager); the Ctrl form is not checked
- [ ] 🟡 **Activate a class, design layer or sheet layer** — double-click its name in Navigation — Rodeo: a double-click on a layer or class name renames it, not activates it; a single click is not checked
- [ ] 🟡 **Switch to a saved view** — double-click its name in Navigation — Rodeo: a click on a view's name restores it after a short wait (so a double-click can tell it from a rename)
- [ ] ➖ **Activate Selection tool** — double-click in the drawing — Rodeo: — — not found in the code (the second press of a double-click in the drawing is not checked)
- [ ] ➖ **Duplicate an object** — Ctrl-drag (Option-drag on a Mac) with Selection — Rodeo: — — not found in the code; Rotate, Mirror and Move by Points copy with Alt
- [ ] ➖ **Create a similar object** — Ctrl+Alt-click (Cmd+Option-click on a Mac) — Rodeo: — — Edit › Create Similar Object is there, but has no click
- [ ] ➖ **Temporarily activate Selection** — hold Alt while Rotate, Mirror, Offset, Clip or Move by Points is in use (Cmd on a Mac) — Rodeo: — — Alt is used by those tools for their own options; not checked
- [ ] 🟡 **Temporarily activate another tool** — hold Space — Rodeo: Space held pans in any tool; no other tool is picked
- [ ] ➖ **Temporarily activate Flyover** — hold Ctrl and roll the wheel — Rodeo: — — Ctrl-roll zooms in Rodeo
- [x] ✅ **Zoom in and out** — roll the wheel — Rodeo: the wheel zooms by default (Preferences › Edit › Mouse wheel zooms)
- [ ] ➖ **Scroll** — Ctrl-roll up and down; Shift-roll sideways — Rodeo: — — with the wheel zooming (its default), Ctrl-roll and Shift-roll zoom rather than scroll
- [x] ✅ **Pan the drawing** — press and hold the wheel button, and drag — Rodeo: the middle button drags the drawing
- [x] ✅ **Select in 3D by a box** — a plain left drag in the 3D view — Rodeo: the box takes the objects wholly inside it, or touching it when drawn leftwards, as the 2D rectangle does; Shift adds; a click on empty space clears (view3d.ts `boxPress`, app.ts `box3d`). Checked in a browser with Playwright
- [x] ✅ **Orbit in 3D with the middle button** — Ctrl + middle drag (Cmd + middle drag on a Mac) — Rodeo: Ctrl or Cmd with the middle button orbits, and the middle drag alone pans (view3d.ts `middleOrbit`); the view cube and the Flyover tool orbit as before. Checked in a browser with Ctrl and Meta held
- [x] ✅ **Object menu in 3D** — right-click in the 3D view — Rodeo: a right-click without a drag selects the object under the pointer (keeping a selection of several when it is one of them) and opens the object menu; the rows that need a point of the 2D drawing (vertices, coincident objects, Force Select) are left out. A right-drag does not open it
- [ ] ➖ **Switch to the next or previous view in history** — mouse button 4 or 5 — Rodeo: — — no mouse buttons 4 and 5
- [x] ✅ **Exit Group** — Esc Esc — Rodeo: Esc Esc leaves the group (Window › Edit Group and Object Visibility Options, on by default)
- [ ] 🟡 **Undo the last clicked point** — Backspace (Delete on a Mac) — Rodeo: Backspace takes back the last point of a dimension (chain, baseline) and of a path being drawn with the Select tool; the drawing tools delete the selection instead
- [ ] ➖ **Edit a selected field in a list box row** — F2 (Space bar on a Mac) — Rodeo: — — not checked
- [ ] ➖ **Expand/Collapse all widget groups** — Alt-click a disclosure button (Option-click on a Mac) — Rodeo: — — not checked

## Open questions

- **Ctrl+1, Ctrl+2 in Chrome.** Chrome may take Ctrl+1 to Ctrl+8 for tabs. Not checked in a browser; the autocad layout also binds Ctrl+1, so it may work.
- **Layer Options Show/Snap/Modify Others, Mac.** The sheet gives Cmd+Option+9 for the Mac; Cmd+Option+8 is in the list of keys macOS keeps. Used as the sheet gives it.
- **Keys this layout takes from Rodeo's menus.** Ctrl+0 (Fit to Window → Set 3D View), Ctrl+- (Zoom Out → Align to Grid), Ctrl+= (Zoom In → Align/Distribute), Ctrl+Shift+K (Search Everything → Working Planes), Ctrl+Shift+Z (Redo → Plug-in Manager; Redo is Ctrl+Y). The menus show this layout's keys, and no key on the rows it takes them from; Zoom In and Zoom Out still work from the menu and Ctrl+1 and Ctrl+2.
- **The number row on AZERTY.** The number keys go by their place, so the unshifted & é " ' ( § è ! ç à pick the tools 1 to 0, as an AZERTY Vectorworks does (reported by a user there, 2026-12-30). With Shift they type digits and pick the same tools unless the layout has a Shift key there. A key that types - there (PC AZERTY's 6) is - first. Which keys such a Vectorworks takes for [ and ] isn't known.
- **The number row's 0 and 3.** 0 is the 2D Locus here (Rodeo: fit). Rodeo's 3 (3D View) is kept, as the sheet has no 3 key.
- **Left out of the sheet on purpose:** Trigger Smart Options Display (undefined by default), the Snapping toggles (no default keys), Snap Lock (the sheet gives it no key), Heliodon (Rodeo's, not in the sheet), and the worksheet keys (arrows, Tab, Enter in a worksheet, not checked).
- **Windows keys not run.** The key check ran on a Mac, so the Windows key for each row where the two differ (Attribute Mapping, Connect, Clip, Window, Analysis, Layer Options, Hide Palettes) is only checked by reading `IS_MAC` in the look.
- **Checked in a browser** by `web/scripts/worklike-check/vectorworks.cjs`: X X, C C, Ctrl+2, the number and Option keys, U, the number pad's views, the arrows' pan (the drawing moves the way a scroll bar moves it) and Shift+arrow's nudge, the tips and Help › Keyboard Shortcuts. **Not checked:** the arrows' step size (50 pixels, a guess), the double-click habits, Space-held pan and the Backspace habit. Their lines say so.
- **Vectorworks 2025.** Not checked line by line against the 2025 sheet (`vw2025.txt`), which was only read for changes.

## Next

1. Add the Rotate View tool (Shift+W) and Create Contours (Shift+H) tools, and Component Join and Move Page, where Rodeo has them: these are ➖ on the list.
2. Check the double-click habits (Pan, Zoom, Selection in the drawing, the Navigation palette) in a browser, and build the Ctrl-drag copy and the Ctrl+Alt-click similar object, if the team wants them.
3. Key Lighting–Focus Lighting Devices and Hide Guides when Rodeo has the commands.
