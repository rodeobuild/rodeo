<p align="center">
  <a href="https://rodeo.build">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="brand/rodeo-logo-white.svg">
      <img src="brand/rodeo-logo.svg" alt="Rodeo" width="280">
    </picture>
  </a>
</p>

<p align="center">
  <b>Free, open-source CAD that runs in your browser and on your desktop.</b><br>
  2D drafting, 3D modelling, sheets and rendering. Opens files from Vectorworks, AutoCAD, Revit, Archicad, SketchUp, Rhino and more, and works like the program you already know.
</p>

<p align="center">
  <a href="https://app.rodeo.build"><b>Open the editor</b></a> ·
  <a href="https://rodeo.build">Website</a> ·
  <a href="docs/guide/README.md">User guide</a> ·
  <a href="https://rodeo.build/learn">Tutorials</a> ·
  <a href="https://rodeo.build/forum">Forum</a> ·
  <a href="#progress-ledgers">Progress ledgers</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence: AGPL-3.0" src="https://img.shields.io/github/license/rodeobuild/rodeo"></a>
  <a href="https://github.com/rodeobuild/rodeo/releases/latest"><img alt="Desktop app for macOS, Windows and Linux" src="https://img.shields.io/badge/desktop-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-FF5A1F"></a>
  <a href="https://www.npmjs.com/package/@rodeo.build/cli"><img alt="npm: @rodeo.build/cli" src="https://img.shields.io/npm/v/@rodeo.build/cli?label=npx%20%40rodeo.build%2Fcli"></a>
  <a href="https://rodeo.build/forum"><img alt="Forum" src="https://img.shields.io/badge/forum-rodeo.build-FF5A1F"></a>
</p>

<p align="center">
  <a href="https://app.rodeo.build"><img src="docs/img/rodeo-editor.webp" alt="The Rodeo editor with a house model path traced in the 3D view and the Render palette open beside it" width="100%"></a>
  <br><sub>A house opened from IFC and path traced on the graphics card, in a browser tab. Model: AC20-FZK-Haus, Karlsruhe Institute of Technology.</sub>
</p>

## What is Rodeo?

Rodeo is a CAD app for drawing and modelling buildings, sites, interiors, stages and parts. It has the tools of a full desktop CAD program (walls, doors and windows, dimensions, sheets and viewports, worksheets and schedules, 3D solids, rendering) and runs in a browser tab, with no install and no account.

It opens the files of the programs people already use and saves to them, so you can open a drawing someone sent you without owning the program it came from, change it, and send it back. Files you open stay on your computer unless you save them to the cloud.

It is free, and its source is here under the [AGPL](LICENSE); its file format readers and writers are packages anyone can use, under MIT or Apache-2.0. The file formats it reads are worked out in the open, and what is known about each one is written down in [ledgers](#progress-ledgers) anyone can read and add to.

## What it does

- **Any file in, any file out.** Rodeo opens 33 file formats and saves 23. Vectorworks `.vwx` is read and written through a reverse-engineered model of the format ([FORMAT.md](FORMAT.md)); DWG and Archicad through readers written for Rodeo, Allplan through a port of the Open BIM Suite's reader, and Revit, SketchUp, Rhino, IFC and STEP through open libraries. [docs/VERSIONS.md](docs/VERSIONS.md) lists every version of every format and what each has been checked against.
- **Rodeo's own file, `.rodeo`.** A drawing and every file it came from, kept unchanged in one ZIP file ([docs/RODEO-FORMAT.md](docs/RODEO-FORMAT.md)).
- **Work Like.** **View › Work Like** lays out the menus, palettes, command line, words and shortcuts like Vectorworks, AutoCAD, Revit, Archicad, Rhino, SketchUp, Illustrator or Photoshop.
- **A full editor.** Tool sets for architecture, site and landscape, interiors, MEP, detailing and stage lighting, built to match Vectorworks feature by feature ([PARITY.md](PARITY.md): 673 of 724 ticked).
- **Rendering in the tab.** Live shading and path tracing on your own graphics card (WebGL and WebGPU), with a cloud GPU for big stills.
- **Plug-ins from other programs.** Vectorworks plug-ins and Vectorscript, AutoLISP, SketchUp Ruby, Rhino Python and Grasshopper definitions run on the open drawing ([docs/plugins](docs/plugins/README.md)).
- **Agents.** Built-in AI agents draw and model alongside you, and Claude, ChatGPT, Cursor and other MCP agents can work on the drawing you have open.
- **Together.** Live editing with other people, branches you can merge back, share links, a gallery, and a one-line embed for any web page.
- **Desktop and command line.** An app for macOS, Windows and Linux that works offline, and `npx @rodeo.build/cli` to convert files from a terminal.
- **In 17 languages.**

<table>
  <tr>
    <td width="50%"><img src="docs/img/work-like.webp" alt="One house model in four Work Like layouts: AutoCAD, Rhino, Revit and SketchUp"></td>
    <td width="50%"><img src="docs/img/stage-rig.webp" alt="A stage with truss and moving lights drawn in Rodeo, the beams lit in the 3D view"></td>
  </tr>
  <tr>
    <td><sub><b>View › Work Like</b>: one model laid out like AutoCAD, Rhino, Revit and SketchUp.</sub></td>
    <td><sub>A stage rig drawn from a blank page: the instruments light the 3D view.</sub></td>
  </tr>
</table>

> [!NOTE]
> **Check saved Vectorworks files.** Rodeo reads Vectorworks files in the 2013, 2016, 2017 and 2018 to 2027 formats. Files it writes re-read cleanly in both of its implementations and are compared record by record with Vectorworks' own saves, but they have not yet been opened in Vectorworks itself. Keep originals, and check an edited copy in Vectorworks or the free Vectorworks Viewer before relying on it.

## Progress ledgers

The goal is every byte of every CAD, BIM and 3D file format, in every version, understood, and every feature people rely on in the programs they come from. The work is tracked in these ledgers, kept up to date in the same commit as the code they describe:

| Ledger | What it tracks | Where it stands |
|---|---|---|
| **[Format ledger](docs/formats/README.md)** | Every format part by part (header, sections, records, entities, fields): how far each is decoded, what Rodeo does with it, and what is still unknown | 65 formats, 3,489 parts |
| **[Version ledger](docs/VERSIONS.md)** | Every version of every format, whether Rodeo opens and saves it, and the file it was checked against | 257 versions of 58 formats |
| **[Feature parity](PARITY.md)** | Vectorworks' features, menu by menu, ticked as they land | 673 of 724 |
| **[Plug-in ledger](docs/plugins/README.md)** | What plug-ins for Vectorworks, AutoCAD, SketchUp, Rhino and other programs can do, and which calls Rodeo runs | AutoLISP 421 of 502, rhinoscriptsyntax 636 of 920, SketchUp Ruby 1,055 of 2,239 |
| **[Format backlog](docs/formats/backlog.md)** | Programs and formats with no ledger page yet | 136 programs and standards |

The byte-level notes for Vectorworks are in [FORMAT.md](FORMAT.md), and the `.rodeo` file is specified in [docs/RODEO-FORMAT.md](docs/RODEO-FORMAT.md). Each format page ends with a **Next** list, best lead first: together they are the roadmap. Lines are marked ✅ done, 🟡 partly decoded, 🟠 located only and ⬜ not started ([what the marks mean](docs/formats/README.md#status-marks)). `node web/scripts/format-ledger.ts write` checks every page and rewrites the index.

## Get Rodeo

- **In the browser:** [app.rodeo.build](https://app.rodeo.build). No account needed.
- **Desktop:** download "Rodeo desktop" for macOS, Windows or Linux from the [releases page](https://github.com/rodeobuild/rodeo/releases). It works with the network off ([desktop/README.md](desktop/README.md)).
- **Convert files** without opening them at [rodeo.build/convert](https://rodeo.build/convert), or from a terminal:

  ```bash
  npx @rodeo.build/cli convert model.rvt model.ifc
  ```

  ([cli/README.md](cli/README.md))
- **Your own agents:** Claude (web, desktop and phone), ChatGPT, Claude Code, Cursor and other MCP agents sign in and drive your open drawing (**Window › Connect an Agent…**), or work on files on your computer with `npx -y @rodeo.build/cli mcp`.

## Using Rodeo

The **[user guide](docs/guide/README.md)** covers the app menu by menu and tool by tool, and the **[tutorials](https://rodeo.build/learn)** (741 of them, written in [docs/learn](docs/learn)) walk through single tasks step by step.

| Area | Pages |
|---|---|
| Getting around | [Files](docs/guide/files.md) · [Workspace](docs/guide/workspace.md) · [Layers and classes](docs/guide/layers-classes.md) · [Import and export](docs/guide/import-export.md) · [Branches](docs/guide/branches.md) |
| Drawing and editing | [Drawing and attributes](docs/guide/drawing.md) · [Dimensions](docs/guide/dimensions.md) · [Selecting and editing](docs/guide/editing.md) · [Symbols and plug-in objects](docs/guide/symbols-plugins.md) · [Pictures](docs/guide/pictures.md) |
| 3D | [3D view and rendering](docs/guide/3d-view-rendering.md) · [3D modelling](docs/guide/3d-modeling.md) · [Studies](docs/guide/studies.md) |
| Documents | [Sheets, viewports and worksheets](docs/guide/sheets.md) |
| Disciplines | [Architecture](docs/guide/architecture.md) · [Site and landscape](docs/guide/site.md) · [Interiors](docs/guide/interiors.md) · [MEP](docs/guide/mep.md) · [Detailing and machine parts](docs/guide/detailing-machine.md) · [Stage and lighting](docs/guide/stage.md) · [ConnectCAD](docs/guide/connectcad.md) |
| Automating | [Scripts](docs/guide/scripting.md) · [Plug-ins](docs/guide/plugins.md) |

Questions, work and ideas go on the [forum](https://rodeo.build/forum), with the same account as the editor. Bugs go in [issues](https://github.com/rodeobuild/rodeo/issues).

## Contributing

Rodeo is built in the open, and contributions of any size are welcome: a bug report, a clearer paragraph in the guide, a fix, a new format. Good places to start:

- **A version marked ❔ in the [version ledger](docs/VERSIONS.md).** It should work and only needs a public test file of that version.
- **Open a file Rodeo wrote in the program it's for**, if you own it, and say what happened. Vectorworks and SketchUp checks are the most useful.
- **A 🟡 line with `Rodeo: —` in a [format page](docs/formats/README.md).** It is decoded but unused, usually the easiest work left.
- **An unticked row in [PARITY.md](PARITY.md)**, or an issue labelled [good first issue](https://github.com/rodeobuild/rodeo/labels/good%20first%20issue) or [help wanted](https://github.com/rodeobuild/rodeo/labels/help%20wanted).

[CONTRIBUTING.md](CONTRIBUTING.md) explains how to set up, check and send a change. Report security problems privately, as [SECURITY.md](SECURITY.md) describes.

Never commit or publish a drawing you don't own, or names and text from one: real drawings carry client names, addresses and phone numbers. `samples/` is git-ignored for that reason. The checks and the Python tests read `samples/sample.vwx` when it is there, and the dev server serves it at `/__sample.vwx` for the "Try sample" button; it is never copied into the build.

### Running it yourself

The editor is a static site and needs no server:

```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in web/dist (typecheck + bundle)
```

Accounts, cloud drawings, sharing and live collaboration come from the optional server in `server/`. [docs/SETUP.md](docs/SETUP.md) explains how to run your own, and [docs/PLATFORM.md](docs/PLATFORM.md) lists its API and settings.

### The repository

| Path | What it holds |
|---|---|
| `web/packages/` | the format packages (`@rodeo.build/*`), one a format; `vwx/` is the Vectorworks format and the document model the editor edits: container, Snappy, records, geometry, attributes, edit session with undo |
| `web/src/app/` | the editor: canvas renderer, tools, panels, file I/O, the 3D view |
| `web/src/import/`, `web/src/export/` | the other formats: DWG, DXF, PDF, IFC, Revit, Archicad, SketchUp, meshes |
| `web/src/features/` | self-contained features (agents, collaboration, plug-ins, search, stage, ...) |
| `web/src/convert/` | the converter: any format read into a drawing and written out without the editor (the converter page, the `rodeo` command and MCP use it) |
| `web/src/platform/` | the editor's side of the server's API |
| `web/src/landing/` | the site's front page (`web/landing.html`), served at the site's root once the editor has an address of its own (`APP_URL`, [docs/SETUP.md](docs/SETUP.md)) |
| `web/scripts/` | command-line tools: `vwx.ts`, and the scripts that write the ledgers |
| `web/vendor/` | generated third-party builds (rvt-rs) |
| `cli/` | the npm package `@rodeo.build/cli`, the `rodeo` command |
| `desktop/` | the desktop app: the native shell around the web build, and its build, tests and release |
| `server/` | accounts, cloud drawings, collaboration, billing; `server/scripts/` holds its tests |
| `cloudrender/` | the GPU worker behind Render Image's cloud option (Modal) |
| `openvwx/`, `tests/` | the original Python reader and command-line tool, and its tests |
| `docs/guide/`, `docs/learn/` | the user guide and the tutorials |
| `docs/formats/`, `docs/plugins/` | the format and plug-in ledgers |
| `brand/` | the Rodeo logo and icons |

The project was called openvwx before it became Rodeo, and that name remains inside: the Python package, storage keys, the plug-in API's namespace.

### How Rodeo edits a file it didn't write

A Vectorworks file is a Snappy-compressed stream of records forming a tree ([FORMAT.md](FORMAT.md)). Rodeo keeps every record's bytes and rewrites only what an edit touches, so anything it doesn't understand (plug-in objects, record data, parts not yet decoded) passes through unchanged, and an unedited file re-encodes to an identical record stream. A `.rodeo` file goes further and keeps every source file byte for byte beside the drawing.

### Python tool

The Python reader in `openvwx/` has no dependencies and is kept as an independent second implementation of the format.

```bash
python3 -m openvwx info drawing.vwx        # version, record counts
python3 -m openvwx layers drawing.vwx      # layer list
python3 -m openvwx classes drawing.vwx     # classes and usage counts
python3 -m openvwx tree drawing.vwx --depth 3
python3 -m openvwx svg drawing.vwx out.svg --layer "Ground Floor"
python3 -m openvwx edit drawing.vwx "Ground Floor" out.vwx --rename "GF Plan" --visibility visible --move-to 0
python3 -m openvwx verify drawing.vwx      # lossless re-encode check
python3 -m openvwx serve drawing.vwx       # small layer/class viewer
```

## Third-party code

The editor's dependencies are listed in `web/package.json` and are MIT, ISC, BSD, Apache-2.0 or MPL-2.0 licensed. web-ifc (MPL-2.0) reads IFC, rvt-rs (Apache-2.0, built into `web/vendor/`) reads Revit, [OpenSKP](https://github.com/iamahsanmehmood/openskp) (MIT) reads and writes SketchUp, [cadkit](https://github.com/TNYCL/cadkit) (MIT or Apache-2.0) reads MicroStation V8, a port of [NwcIO](https://github.com/IOExtend/NwcIO) (MIT) reads Navisworks, Adobe's CMap resources (BSD-3-Clause, `web/public/cmaps/`) give Japanese PDF text its characters, and the SCOWL dictionaries (MIT and BSD) back Check Spelling; their licences ship in `web/public/licences/` and are linked from **Help › About**. The 3D view's solid subtraction follows Evan Wallace's csg.js (MIT), and the DWG reader follows the Open Design Alliance's published specification, cross-checked against ACadSharp (MIT). The DWF and DWFx readers follow [dwf-viewer](https://github.com/flyfish-dev/dwf-viewer) (AGPL-3.0). The agents' picture cut-outs run Google's MediaPipe Tasks Vision (Apache-2.0) with its magic touch and selfie multiclass models, shipped in `web/public/models/mediapipe/` (`web/public/licences/mediapipe.txt`). Run Script loads Pyodide (MPL-2.0) from jsDelivr when first used.

## Licence

Rodeo is free software: you can redistribute it and modify it under the terms of the [GNU Affero General Public License v3.0](LICENSE). If you run a modified copy as a service that others use over a network, you must offer them its source code; point `SOURCE_URL` in `web/src/app/menubar.ts` (**Help › About**) at your own.

The file format packages in `web/packages` (on npm as `@rodeo.build/*`) are licensed under MIT OR Apache-2.0, at your option, so any program can use them. Five keep the licence of the code they follow: `dwg`, `dwf`, `tekla` and `blend` are AGPL-3.0-only, and `allplan` is LGPL-3.0-or-later. Each package's `package.json`, README and NOTICES.md say which and why; [web/packages/README.md](web/packages/README.md#licence) has the rules.

Rodeo reads and writes other programs' files by reverse engineering their formats for interoperability, which the EU Software Directive (Art. 6) and US law (DMCA §1201(f)) permit. It uses no Vectorworks program code or libraries; a drawing it starts carries only the fixed bytes every Vectorworks file shares, such as the default colour table.

Copyright © 2026 Cal Bass and the Rodeo contributors.

Vectorworks is a registered trademark of Vectorworks, Inc., part of the Nemetschek Group. AutoCAD, DWG and Revit are trademarks of Autodesk, Inc., Archicad of Graphisoft SE, SketchUp of Trimble Inc., and Rhinoceros of Robert McNeel & Associates. Rodeo is not affiliated with or endorsed by any of them; their names are used only to say which files Rodeo reads and writes.
