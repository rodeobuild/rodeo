# Rhino layout

| | |
|---|---|
| Look | `web/src/app/looks/rhino.ts` |
| Application | Rhino 8 for Windows (its own default table could not be read, see Open questions); Rhino for Mac noted where it differs |
| Source | [Rhino 8 Shortcuts by function](https://docs.mcneel.com/rhino/8/help/en-us/user_interface/shortcuts.htm), [Rhino 7 Shortcuts by function, default key table](https://docs.mcneel.com/rhino/7/help/en-us/user_interface/shortcuts.htm), [Rhino 8 New in Rhino 8, keyboard section](https://docs.mcneel.com/rhino/8mac/help/en-us/commandlist/newinrhino8.htm), [Rhino 7 default aliases](https://docs.mcneel.com/rhino/7/help/en-us/options/aliases.htm) |
| Last checked | 2026-12-21 |

Covers the Rhino 7 Windows default key table (F-keys and Ctrl letters), the Rhino 8 additions, the Rhino 7 default aliases and the view and selection mouse habits. The biggest gaps are the viewport maximise keys (Ctrl+F1 to F4), the typed aliases (the command line knows the full command names only), Ctrl+Alt+E and Ctrl+Alt+X, and the Rhino 8 Auto CPlane keys.

## Keys

### Tools

Rhino has no single-letter tool keys by default. Its typed aliases stand in for them, in the command line.

- [ ] ⬜ **Move (alias M)** — M — Rodeo: Move command typed in full; no alias
- [ ] ⬜ **Zoom (alias Z)** — Z — Rodeo: Zoom typed in full; no alias
- [ ] ⬜ **Ortho (alias O)** — O — Rodeo: F8 toggles Ortho; the typed command is not in the table
- [ ] ⬜ **Snap (alias S)** — S — Rodeo: F9 toggles grid snap; the typed command is not in the table
- [ ] ⬜ **Undo (alias U)** — U — Rodeo: Undo typed in full; no alias
- [ ] ⬜ **Zoom Extents (alias ZE)** — ZE — Rodeo: ZoomExtents typed in full; no alias
- [ ] ⬜ **Zoom Selected (alias ZS)** — ZS — Rodeo: ZoomSelected typed in full; no alias
- [ ] ⬜ **Display Attributes (alias DisplayAttrsMgr, AdvancedDisplay)** — DisplayAttrsMgr — Rodeo: Display palette typed as Display; no alias
- [ ] ⬜ **Curvature Graph On/Off (aliases COn, COff)** — COn, COff — Rodeo: — — nothing typed; Rodeo has no curvature graph
- [ ] ➖ **Planar (alias P)** — P — Rodeo: — — no planar option
- [ ] ➖ **Select Crossing (alias C)** — C — Rodeo: — — no SelCrossing command
- [ ] ➖ **Select Window (alias W)** — W — Rodeo: — — the Select tool has no typed window command
- [ ] ➖ **Points On / Points Off (aliases POn, POff)** — POn, POff — Rodeo: — — control points are not shown
- [ ] ➖ **Zoom All Extents (alias ZEA)** — ZEA — Rodeo: — — no zoom across all viewports
- [ ] ➖ **Zoom All Selected (alias ZSA)** — ZSA — Rodeo: — — no zoom across all viewports
- [ ] ➖ **Delete Sub-curve (alias Break)** — Break — Rodeo: — — nothing
- [ ] ➖ **Select Polysurface (alias SelPolysurface)** — SelPolysurface — Rodeo: — — no polysurface selection
- [ ] ➖ **Plug-in Manager (alias PlugInManager)** — PlugInManager — Rodeo: — — no plug-in manager

### Menu commands

- [x] ✅ **Help** — F1 — Rodeo: Help › User Guide
- [ ] ⬜ **Command History** — F2 — Rodeo: — — Window › Palettes › History exists; not keyed, and not sure it is the same thing
- [x] ✅ **Properties** — F3 — Rodeo: Properties palette
- [ ] ➖ **Selection Filter Toggle** — F5 — Rodeo: — — no selection filter
- [ ] ➖ **Toggle Camera (show or hide cameras)** — F6 — Rodeo: — — the Cameras palette is not the toggle
- [x] ✅ **Show Grid** — F7 — Rodeo: View › Show Grid
- [x] ✅ **Ortho** — F8 — Rodeo: Ortho toggle
- [x] ✅ **Snap (grid snap)** — F9 — Rodeo: View › Snap to Grid
- [ ] ➖ **Points On** — F10 — Rodeo: — — control points not shown
- [ ] ➖ **Points Off** — F11 — Rodeo: — — as above
- [ ] ➖ **Dig Click** — F12 — Rodeo: — — no dig click
- [ ] ⬜ **Maximize top viewport** — Ctrl+F1 — Rodeo: — — each viewport's title menu has Maximize; no key; needs a command for maximizeRows in rhinoPaneMenu.ts
- [ ] ⬜ **Maximize front viewport** — Ctrl+F2 — Rodeo: — — as Ctrl+F1
- [ ] ⬜ **Maximize right viewport** — Ctrl+F3 — Rodeo: — — as Ctrl+F1
- [ ] ⬜ **Maximize perspective viewport** — Ctrl+F4 — Rodeo: — — as Ctrl+F1
- [x] ✅ **Select All** — Ctrl+A — Rodeo: Edit › Select All
- [ ] 🟡 **Block (block definition)** — Ctrl+B — Rodeo: Modify › Create Symbol… — close; Rhino's Block is a block definition from the selection
- [x] ✅ **Copy to clipboard** — Ctrl+C — Rodeo: Edit › Copy (Rodeo's own key)
- [ ] ⬜ **Find text** — Ctrl+F — Rodeo: — — Text › Find-Replace Text… exists; not keyed, not sure it is the same
- [x] ✅ **Group** — Ctrl+G — Rodeo: Modify › Group
- [x] ✅ **Hide** — Ctrl+H — Rodeo: View › Hide Selected Objects
- [ ] ⬜ **Insert (a block from a file)** — Ctrl+I — Rodeo: — — Insert is the symbol tool; not keyed, not sure it is the same
- [x] ✅ **Join** — Ctrl+J — Rodeo: Modify › Join › Join
- [x] ✅ **Lock** — Ctrl+L — Rodeo: Lock (shared helper)
- [ ] 🟡 **Maximize viewport (toggle)** — Ctrl+M — Rodeo: View › Multiple View Panes › Single Pane — Rhino's key toggles back to the four panes; Single Pane does not
- [ ] ⛔ **New** — Ctrl+N — Rodeo: — — the browser keeps it
- [x] ✅ **Open** — Ctrl+O — Rodeo: File › Open… (Rodeo's own key)
- [x] ✅ **Print** — Ctrl+P — Rodeo: File › Print… (Rodeo's own key)
- [ ] ⛔ **Exit** — Ctrl+Q — Rodeo: — — the browser keeps it
- [x] ✅ **Save** — Ctrl+S — Rodeo: File › Save (Rodeo's own key)
- [ ] ⛔ **Trim** — Ctrl+T — Rodeo: — — the browser keeps it (new tab); Rodeo's Trim tool is typed as Trim
- [x] ✅ **Paste** — Ctrl+V — Rodeo: Edit › Paste (Rodeo's own key)
- [ ] ⛔ **Zoom window (Ctrl+W, Rhino's Zoom)** — Ctrl+W — Rodeo: — — the browser keeps it (close tab); Zoom is typed as Zoom
- [x] ✅ **Cut** — Ctrl+X — Rodeo: Edit › Cut (Rodeo's own key)
- [x] ✅ **Redo** — Ctrl+Y — Rodeo: Edit › Redo (added)
- [x] ✅ **Undo** — Ctrl+Z — Rodeo: Edit › Undo (Rodeo's own key)
- [x] ✅ **Zoom Extents** — Ctrl+Shift+E — Rodeo: View › Fit to Objects
- [x] ✅ **Ungroup** — Ctrl+Shift+G — Rodeo: Modify › Ungroup
- [x] ✅ **Show Selected** — Ctrl+Shift+H — Rodeo: View › Show Selected Objects Only
- [ ] ➖ **Unlock Selected** — Ctrl+Shift+L — Rodeo: — — Rodeo's Unlock frees everything; no selected-only unlock
- [x] ✅ **Split** — Ctrl+Shift+S — Rodeo: Split tool (added; Rodeo's Save As uses this key too, and this layout gives it to Split)
- [ ] ➖ **Zoom All Extents** — Ctrl+Alt+E — Rodeo: — — no zoom across all viewports
- [ ] ➖ **Ghosted display** — Ctrl+Alt+G — Rodeo: — — no ghosted mode; Ctrl+Alt+G is Rodeo's key for the previous look
- [x] ✅ **Show (unhide all)** — Ctrl+Alt+H — Rodeo: View › Unhide Objects
- [x] ✅ **Unlock** — Ctrl+Alt+L — Rodeo: Unlock (all)
- [x] ✅ **Rendered display** — Ctrl+Alt+R — Rodeo: View › Rendering › Realistic
- [x] ✅ **Shaded display** — Ctrl+Alt+S — Rodeo: View › Rendering › Shaded
- [x] ✅ **Wireframe display** — Ctrl+Alt+W — Rodeo: View › Rendering › Wireframe
- [ ] ➖ **X-ray display** — Ctrl+Alt+X — Rodeo: — — no x-ray display mode
- [ ] ➖ **Auto CPlane alignment cycle (Rhino 8)** — Ctrl+R — Rodeo: — — Rodeo has no Auto CPlane (its status-bar button says so)
- [ ] ➖ **Auto CPlane lock (Rhino 8)** — Ctrl+1 — Rodeo: — — Rodeo has no Auto CPlane

### Other keys

- [x] ✅ **Previous view (undo view change)** — Home — Rodeo: View › Previous View
- [x] ✅ **Next view (redo view change)** — End — Rodeo: View › Next View
- [x] ✅ **Previous working plane** — Shift+Home — Rodeo: Modify › Working Plane › Previous Working Plane (added)
- [x] ✅ **Next working plane** — Shift+End — Rodeo: Modify › Working Plane › Next Working Plane (added)
- [x] ✅ **Delete** — Delete — Rodeo: Edit › Delete
- [ ] ➖ **Toggle sub-object display (SubD)** — Tab — Rodeo: — — no SubD; Tab in the drawing tools moves to the input bar, not a direction lock

## Habits

Mouse moves, double-clicks, keys pressed twice or held, and the like.

- [x] ✅ **Enter or Space repeats the last command** — Enter or Space on an empty command line — Rodeo: the command line repeats the last command (commandLine.ts)
- [ ] ➖ **Right-click repeats the last command** — right-click — Rodeo: — — right button orbits; not checked against the command line
- [x] ✅ **Right-drag rotates the perspective view** — right drag — Rodeo: mouse right is orbit in this look
- [ ] ➖ **Shift+right-drag pans** — Shift+right drag — Rodeo: — — Shift does not change the right drag; pan is the middle button (Rhino 8 says Shift constrains the rotate or pan direction)
- [x] ✅ **Middle-drag pans** — middle drag — Rodeo: mouse middle is pan in this look
- [ ] ➖ **Ctrl+right-drag zooms** — Ctrl+right drag up and down — Rodeo: — — no zoom on Ctrl+right
- [ ] ➖ **Alt held toggles object snaps** — Alt held — Rodeo: — — Alt is passed to the tools as a modifier (tools.ts); what it does is not checked
- [ ] ➖ **Tab locks direction** — Tab in a drawing tool — Rodeo: — — Tab moves to the input bar; no direction lock
- [ ] ⬜ **Double-click a viewport title maximises it** — double-click title — Rodeo: — — the title menu has Maximize (rhinoPaneMenu.ts); the double-click is not wired; engine work
- [x] ✅ **Escape cancels** — Esc — Rodeo: Esc ends a typed command, then the tool
- [ ] ➖ **Arrow keys rotate the perspective view** — arrow keys — Rodeo: — — not checked
- [ ] ➖ **Shift+arrow keys pan** — Shift+arrow keys — Rodeo: — — not checked
- [ ] ➖ **Double-click a curve selects its tangent-connected curves** — double-click — Rodeo: — — not found
- [ ] ➖ **Ctrl+double-click relocates the Gumball** — Ctrl+double-click — Rodeo: — — no Gumball

## Open questions

- Rhino 8's own default key table (F-keys, Ctrl letters) could not be read: the Rhino 8 Shortcuts page on docs.mcneel.com has view, selection and toolbar gestures only, and the Rhino 8 Keyboard options page returned 403. The key table here is Rhino 7's, from its Windows Shortcuts page; Rhino 8 is assumed the same where its own pages say nothing new, and this is not confirmed.
- The Rhino 8 Aliases page loaded but its table did not come through the fetch. The alias list here is Rhino 7's (21 entries). Rhino 8 may differ.
- Rhino for Mac: McNeel's Mac pages found are older (Rhino for Mac 2017 footer, Rhino 8 Mac "New in Rhino 8"). Their Mac keys (⌘ and ⌥ forms) are not ledgered here; the Mac page for Rhino 8 gives ⌘⇞, ⇧⌘E and the like and could be added later.
- Not checked: Shift+click and Ctrl+click add to and remove from a selection; Enter in Move or Copy starts from the bounding-box centre; the wheel zoom default.
- Rhino's Layers panel note (Delete no longer deletes layers) has no Rodeo equivalent to check.

## Next

1. Add the typed aliases (M, Z, U, O, ZE, ZS and the rest) as entries in the `commands` table of rhino.ts, then type each one in the command line to check it. Not done this round: no typed-command test was run.
2. Double-click on a viewport title to maximise (engine: rhinoPaneMenu.ts).
3. Ctrl+F1 to Ctrl+F4 maximise each viewport (needs a run command from maximizeRows).
4. Read Rhino 8's own key table when McNeel's page can be reached, and check it against this page.
5. Ctrl+M toggle (Single Pane should go back to the four panes).
