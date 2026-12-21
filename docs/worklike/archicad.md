# Archicad layout

| | |
|---|---|
| Look | `web/src/app/looks/archicad.ts` |
| Application | ARCHICAD 29 (the navigation page gives Windows keys; no Mac keys given there) |
| Source | [ARCHICAD 29 Help: Navigation](https://help.graphisoft.com/AC/29/INT/_AC29_Help/030_Interaction/030_Interaction-2.htm) (Graphisoft). The full default list is generated in the app, see Open questions |
| Last checked | 2026-12-21 |

The layout covers Archicad's menus, the Toolbox, the Info Box, the Navigator and the Quick Options. Only the navigation keys (F2, F3, Shift+F3, Ctrl+F3, F6, F7) are confirmed here against Graphisoft's own page. The biggest gap is that the full default key list could not be read: Archicad's own list is produced inside the application, and the Graphisoft pages reached here do not carry it.

## Keys

### Tools

No tool keys confirmed. Graphisoft's Archicad 29 pages reached here do not list the Toolbox's single keys. Rodeo's own tool letters are not checked against Archicad's list (see Open questions).

### Menu commands

None confirmed on the reached pages beyond the navigation keys below.

### Other keys

- [x] ✅ **last Floor Plan** — F2 — Rodeo: View › Projection › 2D Plan — the vendor page says only one Floor Plan window is open at a time; Rodeo's 2D plan switches the one view
- [x] ✅ **last 3D** — F3 — Rodeo: View › 3D View
- [ ] ⬜ **3D (Perspective)** — Shift+F3 — Rodeo: — — Rodeo has View › Projection › Normal Perspective, but it sets the 3D view's projection rather than opening a 3D window, so the key is not bound
- [ ] ⬜ **3D (Axonometry)** — Ctrl+F3 — Rodeo: — — Rodeo has View › Projection › Orthogonal, with the same difference, so the key is not bound
- [ ] ➖ **last Section** — F6 — Rodeo: — — Rodeo has no recall of the last section view
- [ ] ➖ **last Layout** — F7 — Rodeo: — — Rodeo has no recall of the last layout; Window › Drawings › Next Drawing moves between open files, not layouts

## Habits

No habits confirmed from the pages reached. Rodeo's mouse setting (middle button pans, right button opens the menu) is set in the look file; its match to Archicad's habits has not been checked against a vendor source.

## Open questions

- **The full default key list is not reached.** Graphisoft's Shortcuts topic says the list is shown in the application: Options › Work Environment › Keyboard Shortcuts › Show Shortcut List in Browser. Search and the Graphisoft pages reached here gave no static copy. Third-party lists were not used. Someone with Archicad 29 should run that button and copy the list into the Tools, Menu commands and Other keys sections, with the Mac keys.
- **Keys the look binds that the reached pages don't confirm:** Delete, Ctrl+A, Ctrl+Z, Ctrl+Shift+Z, Ctrl+G, Ctrl+Shift+G, Ctrl+M, Ctrl+D, Ctrl+E, Ctrl+Shift+D and F5. They pass the key check (`keys.cjs archicad`: 13 keys, 0 failing), but their Archicad command is unconfirmed.
- **F5 may not match Archicad.** The look binds F5 to View › 3D View, the same as F3. Archicad's F5 is not on the navigation page. A community post says F5 isolates an element in 3D, which would be a different command. Not changed, because the vendor page doesn't say.
- **Tool letters.** The look leaves plain letters to Rodeo's tool letters (toolKeys.ts). Those letters are not compared with Archicad's tool keys, because the vendor list is not reached. Check them against the in-app list once it is read.

## Next

1. Read the in-app shortcut list (Options › Work Environment › Keyboard Shortcuts › Show Shortcut List in Browser) on Archicad 29, Windows and Mac, and add a line for each key in it.
2. Decide F5: confirm what it does in Archicad, then keep, change or drop the 3D View binding.
3. Decide whether Shift+F3 and Ctrl+F3 should open or switch to a perspective or axonometric 3D view once the list confirms their exact command.
