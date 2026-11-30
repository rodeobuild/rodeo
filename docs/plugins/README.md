# Plug-ins from other CAD programs

Rodeo aims to run the plug-ins, add-ons and scripts people already have for other CAD programs:
drop the file on the window and its commands, tools and dialogs appear, working on the open drawing.
This folder is the ledger of that work: what each program lets a plug-in do, and which parts Rodeo
runs today. It is here so anyone can pick a row and add it.

| Program | What runs | Ledger |
|---|---|---|
| Vectorworks | Plug-in Manager plug-ins (`.vsm`, `.vst`, `.vso`), Python and Vectorscript | [vectorworks.md](vectorworks.md) |
| AutoCAD and the programs that run its LISP (BricsCAD, ZWCAD, GstarCAD, progeCAD, DraftSight, nanoCAD) | AutoLISP (`.lsp`), dialogs (`.dcl`), scripts (`.scr`) | [autocad.md](autocad.md) |
| SketchUp | Ruby extensions (`.rb`, `.rbz`) | [sketchup.md](sketchup.md) |
| Rhino and Grasshopper | Python scripts (`rhinoscriptsyntax`), RhinoScript, Grasshopper definitions | [rhino.md](rhino.md) |
| Revit, Blender, FreeCAD, Archicad, Fusion, OpenSCAD and the rest | see the page | [others.md](others.md) |

Rodeo's own plug-ins are JavaScript: see [the plug-in API](../../web/src/features/plugins/API.md).
How to use any of this in the editor is in the user guide:
[Symbols and plug-in objects](../guide/symbols-plugins.md) and [Scripts](../guide/scripting.md).

## How a plug-in from another program runs

A plug-in is never run by the program it was written for. Rodeo has a host for each language:

- **AutoLISP**: an interpreter written in TypeScript (`web/src/features/cadplugins/lisp/`).
- **Ruby**: CRuby built for WebAssembly ([ruby.wasm](https://github.com/ruby/ruby.wasm)), with the
  SketchUp API written in Ruby over Rodeo's drawing (`web/src/features/cadplugins/ruby/`).
- **Python**: [Pyodide](https://pyodide.org), with a `vs` module for Vectorworks and
  `rhinoscriptsyntax`, `scriptcontext` and `Rhino` modules for Rhino (`web/src/features/python/`).

Each host gives the plug-in the calls its own program has, by the same names, and maps them onto the
open drawing through one shared view (`web/src/features/cadplugins/guestDoc.ts`). A call Rodeo lacks
fails with its name, so the missing rows of this ledger are what real plug-ins report.

What can't run, in any program: plug-ins compiled to machine code or .NET (`.arx`, `.dll`, `.rhp`,
`.gha`, `.vlb`, C extensions), and plug-ins their author encrypted (`.rbe`, `.rbs`, `.fas`, `.vlx`,
encrypted Vectorscript). Rodeo refuses these by name and never tries to decode them. It also never
answers a plug-in's licence check for it.

## Reading a ledger page

Every page has the same sections:

1. **What people ship**: the kinds of file, and whether Rodeo can run each.
2. **The ledger**: one row for each thing a plug-in can use, grouped under headings.
   `- [x]` runs today and has a check. `- [ ]` doesn't yet. A row that works in part is still
   `- [ ]`, with *Partly:* and what works. A row names the calls it covers, as the program's own
   documentation names them, so it can be searched for.
3. **Calls**: for the programs with a published list of calls, how many of each family Rodeo has. The
   full list of names, one line per call, is generated into [calls/](calls/) by
   `web/scripts/plugin-ledger.ts` from what the hosts really define, so it can't drift.
4. **Tested against**: the public plug-ins the host was run on, and what came of it.

## Adding a row

1. Pick an open row. Rows near the top of a section are used by more plug-ins: the order comes from
   counting calls in public plug-ins.
2. Find the host's folder (above) and the file for that family of calls. Add the call next to its
   neighbours, in the same style, working through the shared view of the drawing.
3. Add a check: a small script you write yourself in that language, run by the family's
   `*.check.ts`, that would fail without your change.
4. Tick the row, run `npx tsx scripts/plugin-ledger.ts` from `web/` to refresh the call lists, and
   open a pull request. [CONTRIBUTING.md](../../CONTRIBUTING.md) has the rest.

Never commit someone else's plug-in, or text copied from one, as a test: licences differ and most
don't allow it. Describe what it does and write a small script that does the same.

## Sources

The lists of calls come from each program's public documentation and open-source reference files:
SketchUp's [Ruby API stubs](https://github.com/SketchUp/ruby-api-stubs), Autodesk's
[AutoLISP extension](https://github.com/Autodesk-AutoCAD/AutoLispExt) for VS Code, McNeel's
[rhinoscriptsyntax](https://github.com/mcneel/rhinoscriptsyntax), and Vectorworks'
[scripting reference](https://github.com/Vectorworks/developer-scripting). Only names and
behaviour are taken from them; Rodeo's hosts are written from scratch.

## A plug-in library

Today plug-ins are installed from files: **Plug-ins › Install Plug-in…**, or drop them on the window.
A library of plug-ins to browse and install from inside Rodeo is planned; its rows are at the end of
each page under **Sharing**.
