# Archicad layout

| | |
|---|---|
| Look | `web/src/app/looks/archicad.ts` |
| Application | ARCHICAD 29 (command keys from its Help; the support article's version is not stated, and it is current for 29) |
| Source | [Graphisoft Support: Keyboard Shortcuts](https://support.graphisoft.com/hc/en-us/articles/52110800113681-Keyboard-Shortcuts) (Mac and Windows keys); [ARCHICAD 29 Help: Navigation](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-2.htm), [Dragging Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-71.htm), [Rotating Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-72.htm), [Mirroring Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-73.htm), [Elevating Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-74.htm), [Splitting Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-85.htm), [Adjusting Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-86.htm), [Group Elements](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-100.htm) |
| Last checked | 2026-12-21 |

The layout covers Archicad's menus, the Toolbox, the Info Box, the Navigator and the Quick Options. Its keys now match the support article and the Archicad 29 help for the Edit menu's move commands, the View menu's navigation keys, grouping and the eyedropper. The biggest gaps are Archicad's Elevate (Ctrl+9), its tracker and quick selection habits, and Mac Cmd+M. Only the Archicad 29 help topics in the Interaction folder were read (116 pages); the rest of the help was not crawled.

## Keys

### Tools

- [x] ✅ **Measure** — M — Rodeo: Measure tool (key `m` in this look; Rodeo's own M is Mirror here)
- [ ] ➖ **Magic Wand** — Spacebar (+ click) — Rodeo: — — Rodeo has no Magic Wand tool; Space held is pan in Rodeo
- [ ] ⬜ **Element Snap on or off** — E — Rodeo: View › Snap to Objects is the nearest command; E is Rodeo's Offset tool letter here, so not bound
- [ ] ⬜ **Guide Lines on or off** — L — Rodeo: Modify › Guides › Show Guides is the nearest command; L is Rodeo's Line tool letter, so not bound
- [ ] ➖ **Tracker on the fly** — N — Rodeo: — — N is Rodeo's Measure letter; Rodeo has no on-the-fly tracker
- [ ] ➖ **Force Snap Reference** — Q — Rodeo: — — Rodeo has no snap reference to force
- [ ] ➖ **Pet palette: next and previous item** — F and Shift+F — Rodeo: — — F is Rodeo's Quick Search key here (Tools › Quick Search…)
- [ ] ➖ **Last used tool** — W — Rodeo: — — W is Rodeo's Double Line tool letter here; Rodeo has no toggle back to the last tool
- [ ] ➖ **Previous or next tool in the Toolbox** — Page Up and Page Down — Rodeo: — — Rodeo has no toolbox cycling
- [ ] ➖ **Shift-held Arrow tool** — Shift (held while another tool is active) — Rodeo: — — Rodeo's Shift constrains instead
- [ ] ➖ **Quick selection toggle** — Spacebar with the Arrow tool — Rodeo: — — Space held pans in Rodeo, it does not select by surface

### Menu commands

- [ ] 🟡 **Select All** — Ctrl+A — Rodeo: Edit › Select All — Archicad's selects the current story only (its help: "selects elements on current story only"); Rodeo's selects everything in view
- [x] ✅ **Group** — Ctrl+G — Rodeo: Modify › Group
- [x] ✅ **Ungroup** — Ctrl+Shift+G — Rodeo: Modify › Ungroup
- [ ] ➖ **Autogroup** — Alt+G — Rodeo: — — Rodeo has no autogroup
- [ ] ➖ **Elevate** — Ctrl+9 (Mac Cmd+9) — Rodeo: — — Rodeo has no elevate command (Modify › Move 3D… is not the same)
- [x] ✅ **Drag** — Ctrl+D (Mac Cmd+D) — Rodeo: Move by Points, Move mode
- [x] ✅ **Drag a Copy** — Ctrl+Shift+D (Mac Cmd+Option+D, named Ctrl+Alt+D in the look) — Rodeo: Move by Points, Copy mode
- [x] ✅ **Rotate** — Ctrl+E (Mac Cmd+E) — Rodeo: Rotate tool, turn mode
- [x] ✅ **Quick Rotate 90° counterclockwise** — Ctrl+R (Mac Cmd+R, not tried) — Rodeo: Modify › Rotate Left 90°
- [x] ✅ **Quick Rotate 90° clockwise** — Ctrl+Shift+R (Mac Cmd+Shift+R, not tried) — Rodeo: Modify › Rotate Right 90°
- [x] ✅ **Rotate a Copy** — Ctrl+Shift+E (Mac Cmd+Option+E, named Ctrl+Alt+E in the look) — Rodeo: Rotate tool, copy mode
- [ ] 🟡 **Mirror** — Ctrl+M — Rodeo: Mirror tool — Windows only; on a Mac, Cmd+M is ⛔ (kept by macOS; not tried)
- [x] ✅ **Mirror a Copy** — Ctrl+Shift+M (Mac Cmd+Option+M, named Ctrl+Alt+M in the look) — Rodeo: Mirror tool, copy mode
- [x] ✅ **Grid Snap on or off** — Alt+S — Rodeo: View › Snap to Grid (the same toggle)
- [x] ✅ **Pick Up Parameters** — Alt+C — Rodeo: Eyedropper tool, pick mode (Alt+C and Ctrl+Alt+C are the vendor's stated keys for both modes)
- [x] ✅ **Inject Parameters** — Ctrl+Alt+C (Mac Cmd+Option+C) — Rodeo: Eyedropper tool, put mode

### Other keys

- [ ] ➖ **Element highlight toggle** — Tab — Rodeo: — — Rodeo has no overlap toggle; Tab is not bound
- [x] ✅ **last Floor Plan** — F2 — Rodeo: View › Projection › 2D Plan (the vendor says only one Floor Plan window is open at a time)
- [x] ✅ **last 3D** — F3 — Rodeo: View › 3D View
- [ ] ⬜ **3D (Perspective)** — Shift+F3 — Rodeo: View › Projection › Normal Perspective sets the 3D view's projection rather than opening a 3D window, so not bound
- [ ] ⬜ **3D (Axonometry)** — Ctrl+F3 — Rodeo: View › Projection › Orthogonal, the same difference, so not bound
- [ ] ➖ **last Section** — F6 — Rodeo: — — Rodeo has no recall of the last section view
- [ ] ➖ **last Layout** — F7 — Rodeo: — — Rodeo has no recall of the last layout; Window › Drawings › Next Drawing moves between open files
- [ ] 🟡 **Show Selection in 3D** — F5 (Mac F4) — Rodeo: View › 3D View — shows the whole model, not only the selection (Rodeo has no selection-only 3D view)
- [x] ✅ **Show all in 3D** — Ctrl+F5 (Mac Cmd+F4, named Ctrl+F4 in the look) — Rodeo: View › 3D View
- [ ] ⛔ **Next file tab / Previous file tab** — Ctrl+Tab and Ctrl+Shift+Tab (Mac Cmd+Tab, Cmd+Shift+Tab) — Rodeo: — — kept by the browser (Ctrl+Tab) and macOS (Cmd+Tab)

## Habits

- [ ] 🟡 **Pick up and inject while holding Alt** — hold Alt (pick up), Ctrl+Alt (inject) — Rodeo: Eyedropper — Alt switches to pick up while the tool is in put mode, as its hint says; holding Ctrl+Alt to inject is not tested
- [ ] ➖ **Quick selection by surface** — Spacebar held with the Arrow tool — Rodeo: — — not in Rodeo (see Tools)
- [ ] ➖ **Magic Wand while Space is held** — Spacebar and click — Rodeo: — — Rodeo has no Magic Wand (see Tools)
- [ ] ➖ **Temporary orbit** — Shift held with the middle button — Rodeo: — — the look's middle button pans; no Shift-middle orbit was found in the code, and it was not tested in a browser
- [ ] ➖ **Fit in Window on a middle double-click** — middle double-click — Rodeo: — — not checked against Rodeo's double-click handling
- [ ] ➖ **Split and Adjust by an edge** — Ctrl-click an edge with the Split or Adjust tool (the element's tool active) — Rodeo: — — not checked

## Open questions

- **The full Archicad 29 default list is not read.** The support article lists about 25 keys and habits. The Archicad 29 Help topics read here give the keys of their own commands. The Offset, Intersect, Resize, Lock/Unlock and Show/Hide commands have no key on the topics read, so they have no line. Those topics were in the Interaction folder only; Archicad's full in-app list (Options › Work Environment › Keyboard Shortcuts › Show Shortcut List in Browser) is the place to check the rest.
- **Keys the look binds that the vendor's pages don't confirm:** Delete, Ctrl+Z and Ctrl+Shift+Z. They pass the key check, but their Archicad keys are not on the pages read.
- **Rodeo's plain letters that Archicad uses for other commands**: M is Measure here (done), E is Element Snap (Rodeo's Offset), L is Guide Lines (Rodeo's Line), N is Tracker (Rodeo's Measure), F is Pet Palette (Rodeo's Quick Search), W is Last Tool (Rodeo's Double Line). Only M is changed; the others are left as Rodeo has them and marked ⬜ or ➖.
- **Mac keys are set in the look by `IS_MAC`**, as Vectorworks does: a Mac's Cmd is Ctrl in the look's names, so Cmd+Option+D/E/M is bound as Ctrl+Alt+D/E/M, and Show all in 3D (Cmd+F4) as Ctrl+F4. Only the Windows key was run through `keys.cjs`, which runs on Windows names; the Mac bindings are not tried in a browser.
- **Mac Mirror (Cmd+M)** is ⛔ on a Mac: left as it is, not tried.
- **F5 is bound on a Mac too** (an alias for F4, which is Archicad's Mac key for Show Selection in 3D), so the browser's reload does not catch it. Archicad's Mac list does not give F5; the alias is ours.

## Next

1. Read the Archicad 29 in-app list (Show Shortcut List in Browser) on Windows and Mac, and add a line for each key not on the pages read here.
2. Try the Mac bindings in a browser on a Mac (Ctrl+Alt+D/E/M, Ctrl+F4, F4, Cmd+R, Cmd+Shift+R), and whether Cmd+M can be taken.
3. Add Elevate (Ctrl+9) if Rodeo gets an elevate command.
