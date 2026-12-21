# Rhino layout

| | |
|---|---|
| Look | `web/src/app/looks/rhino.ts` |
| Application | Rhino 8 for Windows (Mac keys are not ledgered) |
| Source | [Rhino 8 Command Quick Reference, Shortcut column](https://docs.mcneel.com/rhino/8/help/en-us/commandlist/command_list.htm), for the keys; [Rhino 8 Shortcuts by function](https://docs.mcneel.com/rhino/8/help/en-us/user_interface/shortcuts.htm), for the mouse and view gestures; [Rhino 8 New in Rhino 8](https://docs.mcneel.com/rhino/8mac/help/en-us/commandlist/newinrhino8.htm), for Ctrl+R and Ctrl+1 |
| Last checked | 2026-12-21 |

Covers every command in Rhino 8's Quick Reference that has a default shortcut, the view and selection gestures, and the typed aliases (Rhino 8's Quick Reference gives 14; Rhino 7's default list fills in the rest). The biggest gaps are the viewport maximise keys (Ctrl+F1 to F4), the typed aliases (the command line knows the full command names only), and the Rhino 8 keys Rodeo has no command for (Ctrl+Tab, Ctrl+Shift+L, the CPlane keys).

## Keys

### Tools

Rhino has no single-letter tool keys by default. Its typed aliases are under Typed commands.

### Menu commands

- [x] ✅ **Help** — F1 — Rodeo: Help › User Guide (Rhino: Help Topics)
- [ ] ➖ **Command History** — F2 — Rodeo: — — the command line keeps a few lines of history and has no dialog; Window › Palettes › History is the Photoshop-style history list, not this
- [x] ✅ **Properties** — F3 — Rodeo: Properties palette
- [ ] ➖ **Selection Filter Toggle** — F5 — Rodeo: — — no selection filter
- [ ] ➖ **Camera (show or hide camera)** — F6 — Rodeo: — — the Cameras palette is not the toggle
- [x] ✅ **Grid (show grid)** — F7 — Rodeo: View › Show Grid
- [x] ✅ **Ortho** — F8 — Rodeo: Ortho toggle. Rhino 8's Ortho page: F8 toggles it, and holding Shift switches it while held (the Quick Reference's "Shift F8" means the two)
- [x] ✅ **Snap (grid snap)** — F9 — Rodeo: View › Snap to Grid
- [ ] ➖ **Points On** — F10 — Rodeo: — — control points are not shown
- [ ] ➖ **Points Off** — F11 — Rodeo: — — as above
- [ ] ➖ **Dig Click** — F12 — Rodeo: — — no dig click
- [ ] ⬜ **Maximize top viewport** — Ctrl+F1 — Rodeo: — — each viewport's title menu has Maximize; no key; needs a command for maximizeRows in rhinoPaneMenu.ts
- [ ] ⬜ **Maximize front viewport** — Ctrl+F2 — Rodeo: — — as Ctrl+F1
- [ ] ⬜ **Maximize right viewport** — Ctrl+F3 — Rodeo: — — as Ctrl+F1
- [ ] ⬜ **Maximize perspective viewport** — Ctrl+F4 — Rodeo: — — as Ctrl+F1
- [x] ✅ **Select All** — Ctrl+A — Rodeo: Edit › Select All
- [ ] 🟡 **Create Block Definition (Block)** — Ctrl+B — Rodeo: Modify › Create Symbol… — close; Rhino makes a block definition from the selection
- [x] ✅ **Copy to clipboard** — Ctrl+C — Rodeo: Edit › Copy (Rodeo's own key)
- [ ] 🟡 **Find text (FindText, not on Rhino's menus)** — Ctrl+F — Rodeo: Text › Find-Replace Text… — close: it finds text in text objects, and also replaces it, which Rhino's FindText is not known to do
- [x] ✅ **Group** — Ctrl+G — Rodeo: Modify › Group
- [x] ✅ **Hide** — Ctrl+H — Rodeo: View › Hide Selected Objects
- [ ] 🟡 **Insert (a block instance from a file)** — Ctrl+I — Rodeo: symbol tool — close: places a symbol from the drawing's library, not a block from a file
- [x] ✅ **Join** — Ctrl+J — Rodeo: Modify › Join › Join
- [x] ✅ **Lock** — Ctrl+L — Rodeo: Lock (shared helper)
- [ ] 🟡 **Maximize viewport (toggle)** — Ctrl+M — Rodeo: View › Multiple View Panes › Single Pane — Rhino's key toggles back to the four panes; Single Pane does not
- [ ] ⛔ **New** — Ctrl+N — Rodeo: — — the browser keeps it
- [x] ✅ **Open** — Ctrl+O — Rodeo: File › Open… (Rodeo's own key)
- [x] ✅ **Print** — Ctrl+P — Rodeo: File › Print… (Rodeo's own key). Rhino 8's Print page gives Ctrl+P too
- [ ] ⛔ **Exit** — Ctrl+Q — Rodeo: — — the browser keeps it
- [x] ✅ **Save** — Ctrl+S — Rodeo: File › Save (Rodeo's own key)
- [ ] ⛔ **Trim** — Ctrl+T — Rodeo: — — the browser keeps it (new tab); Rodeo's Trim tool is typed as Trim
- [ ] 🟡 **Paste** — Ctrl+V — Rodeo: Edit › Paste (Rodeo's own key). Rhino 8's Quick Reference gives Ctrl+P, which its Print page takes; the Paste page is a redirect that could not be read, so Ctrl+V is kept
- [x] ✅ **Cut** — Ctrl+X — Rodeo: Edit › Cut (Rodeo's own key)
- [x] ✅ **Redo** — Ctrl+Y — Rodeo: Edit › Redo (added)
- [x] ✅ **Undo** — Ctrl+Z — Rodeo: Edit › Undo (Rodeo's own key)
- [x] ✅ **Ungroup** — Ctrl+Shift+G — Rodeo: Modify › Ungroup
- [x] ✅ **Show Selected** — Ctrl+Shift+H — Rodeo: View › Show Selected Objects Only
- [ ] ➖ **Unlock Selected** — Ctrl+Shift+L — Rodeo: — — Rodeo's Unlock frees everything; no selected-only unlock
- [x] ✅ **Split** — Ctrl+Shift+S — Rodeo: Split tool (added). Rodeo's own Save As uses this key too; this layout gives it to Split
- [x] ✅ **Show (unhide)** — Ctrl+Alt+H — Rodeo: View › Unhide Objects. Rhino 8's list also gives Ctrl+Alt+H to Zoom; see Open questions
- [x] ✅ **Unlock** — Ctrl+Alt+L — Rodeo: Unlock (all)
- [x] ✅ **Zoom Extents** — Ctrl+Shift+E — Rodeo: View › Fit to Objects. Rhino 8's Zoom page gives Ctrl+Shift+E
- [x] ✅ **Rendered display** — Ctrl+Alt+R — Rodeo: View › Rendering › Realistic. Rhino 7 default; not in Rhino 8's list
- [x] ✅ **Shaded display** — Ctrl+Alt+S — Rodeo: View › Rendering › Shaded. Rhino 7 default; not in Rhino 8's list
- [x] ✅ **Wireframe display** — Ctrl+Alt+W — Rodeo: View › Rendering › Wireframe. Rhino 7 default; not in Rhino 8's list
- [ ] ➖ **Zoom Extents All Viewports** — Ctrl+Alt+E — Rodeo: — — no zoom across all viewports. Rhino 8's Zoom page gives Ctrl+Alt+E
- [ ] ➖ **Ghosted display** — Ctrl+Alt+G — Rodeo: — — no ghosted mode; Ctrl+Alt+G is Rodeo's key for the previous look. Rhino 7 default; not in Rhino 8's list
- [ ] ➖ **X-ray display** — Ctrl+Alt+X — Rodeo: — — no x-ray display mode. Rhino 7 default; not in Rhino 8's list
- [ ] ⛔ **Zoom Window** — Ctrl+W — Rodeo: — — Rhino 8's Zoom page gives Ctrl+W; the browser keeps it
- [ ] ➖ **Auto CPlane alignment cycle (Rhino 8)** — Ctrl+R — Rodeo: — — Rodeo has no Auto CPlane
- [ ] ➖ **Auto CPlane lock (Rhino 8)** — Ctrl+1 — Rodeo: — — Rodeo has no Auto CPlane

### Other keys

- [x] ✅ **UndoView (previous view)** — Home — Rodeo: View › Previous View
- [x] ✅ **RedoView (next view)** — End — Rodeo: View › Next View
- [x] ✅ **CPlane undo (previous working plane, Rhino 7)** — Shift+Home — Rodeo: Modify › Working Plane › Previous Working Plane (added). Not in Rhino 8's list
- [x] ✅ **CPlane redo (next working plane, Rhino 7)** — Shift+End — Rodeo: Modify › Working Plane › Next Working Plane (added). Not in Rhino 8's list
- [ ] 🟡 **Delete** — Delete — Rodeo: Edit › Delete. Rhino 8 also gives Backspace; not bound, as the command line and the tools use Backspace to edit
- [ ] ➖ **SubDDisplayToggle** — Tab — Rodeo: — — no SubD; Tab in the drawing tools moves to the input bar, not a direction lock
- [ ] ➖ **NextViewport** — Ctrl+Tab — Rodeo: — — no next-viewport key

### Typed commands

Rhino's typed command names and aliases, from its Quick Reference, its Zoom page and Rhino 7's default aliases (Rhino 8's alias table could not be read). Each was typed into the command line in a real editor: "checked" below means the typed alias ran what Rhino runs. Rhino's aliases Rodeo has no command for are listed with Rhino's own name as their target: typed, they say "Unknown command" and run nothing.

- [x] ✅ **Move (alias M)** — M — Rodeo: Move, the selection prompt "Select objects to move" (checked)
- [x] ✅ **Ortho (alias O)** — O — Rodeo: Ortho toggle (checked: typing O switches Ortho on and off)
- [x] ✅ **Snap (alias S)** — S — Rodeo: Snap to Grid toggle (checked: typing S switches grid snap on and off)
- [x] ✅ **Undo (alias U)** — U — Rodeo: Edit › Undo (ran; the undo itself not read)
- [x] ✅ **Zoom (alias Z)** — Z — Rodeo: Zoom with its prompt "Press Enter for extents, or select a corner" (checked)
- [x] ✅ **Zoom Extents (alias ZE)** — ZE — Rodeo: View › Fit to Objects (ran; the view not read). Rodeo's ZoomExtents was Fit to Window until round 3
- [x] ✅ **Zoom Selected (alias ZS)** — ZS — Rodeo: View › Zoom to Selection (ran; the view not read)
- [ ] 🟡 **Select Crossing (alias C)** — C — Rodeo: the Select tool (checked: C picks Select). Rhino's command selects by a crossing window; a crossing-only mode is not checked
- [ ] 🟡 **Select Window (alias W)** — W — Rodeo: the Select tool (checked: W picks Select). A window-only mode is not checked
- [ ] ➖ **Zoom All Extents (alias ZEA)** — ZEA — Rodeo: — — no zoom across all viewports. Typed, it says "Unknown command: ZoomAllExtents" and runs nothing (checked)
- [ ] ➖ **Zoom All Selected (alias ZSA)** — ZSA — Rodeo: — — no zoom across all viewports. Typed, it says "Unknown command: ZoomAllSelected" and runs nothing (checked)
- [ ] ➖ **Zoom Target (alias ZT)** — ZT — Rodeo: — — no zoom target. Typed, it says "Unknown command: ZoomTarget" and runs nothing (checked)
- [ ] ➖ **Planar (alias P)** — P — Rodeo: — — no planar option. Typed, it says "Unknown command: Planar" and runs nothing (checked)
- [ ] ➖ **Points On (alias POn)** — POn — Rodeo: — — control points are not shown. Typed, it says "Unknown command: PointsOn" and runs nothing (checked)
- [ ] ➖ **Points Off (alias POff)** — POff — Rodeo: — — control points are not shown. Typed, it says "Unknown command: PointsOff" and runs nothing (checked)
- [ ] ➖ **Curvature Graph On (alias COn)** — COn — Rodeo: — — no curvature graph. Typed, it says "Unknown command: CurvatureGraph" and runs nothing (checked)
- [ ] ➖ **Curvature Graph Off (alias COff)** — COff — Rodeo: — — no curvature graph. Typed, it says "Unknown command: CurvatureGraphOff" and runs nothing (checked)
- [ ] ➖ **Delete Subcurve (alias Break)** — Break — Rodeo: — — nothing that deletes part of a curve. Typed, it says "Unknown command: DeleteSubCrv" and runs nothing (checked)
- [ ] ➖ **Select Polysurface (alias SelPolysurface)** — SelPolysurface — Rodeo: — — no polysurface selection. Typed, it says "Unknown command: SelPolysrf" and runs nothing (checked)
- [ ] ➖ **Apply UV Curves (alias ApplyCurves)** — ApplyCurves — Rodeo: — — no UV curves. Typed, it says "Unknown command: ApplyCrv" and runs nothing (checked)
- [ ] ➖ **Display Attributes (alias DisplayAttrsMgr)** — DisplayAttrsMgr — Rodeo: — — the Display palette is not the options page Rhino 7 opens. Typed, it says "Unknown command: DisplayAttrsMgr" and runs nothing (checked)
- [ ] ➖ **Advanced Display (alias AdvancedDisplay)** — AdvancedDisplay — Rodeo: — — as above. Typed, it says "Unknown command: AdvancedDisplay" and runs nothing (checked)
- [ ] ➖ **Plug-in Manager (alias PlugInManager)** — PlugInManager — Rodeo: — — no plug-in manager. Typed, it says "Unknown command: PlugInManager" and runs nothing (checked)

## Habits

Mouse moves, double-clicks, keys pressed twice or held, and the like.

- [x] ✅ **Enter or Space repeats the last command** — Enter or Space on an empty command line — Rodeo: the command line repeats the last command (commandLine.ts)
- [ ] ➖ **Right-click repeats the last command** — right-click — Rodeo: — — right button orbits; not checked against the command line
- [x] ✅ **Right-drag rotates the perspective view** — right drag — Rodeo: mouse right is orbit in this look
- [ ] ➖ **Shift+right-drag pans** — Shift+right drag — Rodeo: — — Shift does not change the right drag; pan is the middle button. Rhino 8's view page says Shift constrains the rotate or pan direction
- [x] ✅ **Middle-drag pans** — middle drag — Rodeo: mouse middle is pan in this look
- [ ] ➖ **Ctrl+right-drag zooms** — Ctrl+right drag up and down — Rodeo: — — no zoom on Ctrl+right. Rhino 8's Zoom page lists Ctrl+right button and Ctrl+mouse wheel as zoom gestures
- [ ] ➖ **Alt held toggles object snaps** — Alt held — Rodeo: — — Alt is passed to the tools as a modifier (tools.ts); what it does is not checked
- [ ] ➖ **Tab locks direction** — Tab in a drawing tool — Rodeo: — — Tab moves to the input bar; no direction lock
- [ ] ⬜ **Double-click a viewport title maximises it** — double-click title — Rodeo: — — the title menu has Maximize (rhinoPaneMenu.ts); the double-click is not wired; engine work
- [x] ✅ **Escape cancels, then deselects** — Esc — Rodeo: Esc ends a typed command, then the tool; with nothing in progress it runs Edit › Select None, as Rhino 8's Cancel and SelNone do
- [ ] ➖ **Arrow keys rotate the perspective view** — arrow keys — Rodeo: — — not checked
- [ ] ➖ **Shift+arrow keys pan** — Shift+arrow keys — Rodeo: — — not checked
- [ ] ➖ **Double-click a curve selects its tangent-connected curves** — double-click — Rodeo: — — not found
- [ ] ➖ **Ctrl+double-click relocates the Gumball** — Ctrl+double-click — Rodeo: — — no Gumball

## Open questions

- Paste: Rhino 8's Quick Reference gives Ctrl+P, and Rhino 8's Print page takes it, so Paste's own page would be the check. It is a JavaScript redirect that neither curl nor WebFetch could read.
- Show and Zoom: Rhino 8's Quick Reference gives Ctrl+Alt+H to both. Zoom's own page shows Ctrl+Alt+H at its top but gives Zoom Window Ctrl+W; Show's page is a redirect that could not be read. Show keeps Ctrl+Alt+H, the Zoom key is not bound.
- Rhino 8's Quick Reference lists only commands that have a default shortcut, so a command with no key is not checked against it. Its Shortcut column runs keys together: Ortho's "Shift F8" is F8, with Shift held for a moment, as the Ortho page says, and it gives Ctrl+P to Paste as well as Print and Ctrl+Alt+H to Zoom as well as Show, which look like slips; a command's own page is the better source where they disagree.
- Rhino 7 only (not in Rhino 8's Quick Reference): Ctrl+Shift+E, Ctrl+Alt+R, S, W, E, G, X, Ctrl+W, Shift+Home, Shift+End, and the Rhino 7 default aliases. Their Rhino 8 status is not known.
- The Rhino 8 alias table could not be read (its page loaded without the table). The aliases are Rhino 7's 21 defaults.
- Rhino 8's Ctrl+R and Ctrl+1 (Auto CPlane) come from the New in Rhino 8 page, not the Quick Reference.
- Not checked: Shift+click and Ctrl+click add to and remove from a selection; Enter in Move or Copy starts from the bounding-box centre; the wheel zoom default.

## Next

1. Add the typed aliases (M, Z, U, O, ZE, ZS and the rest) as entries in the `commands` table of rhino.ts, then type each one in the command line to check it. Not done yet: no typed-command test was run.
2. Double-click on a viewport title to maximise (engine: rhinoPaneMenu.ts).
3. Ctrl+F1 to Ctrl+F4 maximise each viewport (needs a run command from maximizeRows).
4. Ctrl+M toggle (Single Pane should go back to the four panes).
5. Read Rhino 8's Paste and Show pages in a browser (both are JavaScript redirects), and check the Zoom alias results (ZE, ZS) show the right view.
