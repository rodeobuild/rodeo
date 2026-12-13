Not yet run inside SketchUp.

# Rodeo CAD Import for SketchUp

A SketchUp extension that adds **File › Import** entries for Revit, Archicad, Vectorworks, IFC, DWG, Rhino and STEP files. Each file is converted by Rodeo's converter on your computer (nothing is uploaded) to a `.skp`, and the result is placed in the open model as one component at the origin.

GPL-3.0-or-later.

## Install

Copy `rodeo_import.rb` and the `rodeo_import` folder into SketchUp's Plugins folder (the usual place: on a Mac, `~/Library/Application Support/SketchUp 2025/SketchUp/Plugins/`; on Windows, `%APPDATA%\SketchUp\SketchUp 2025\SketchUp\Plugins\`; not checked on a machine with SketchUp). Restart SketchUp.

Install the converter, one of:

- Node 22 or later (nodejs.org). The extension then runs `npx -y @rodeo.build/cli` the first time.
- Or `npm install -g @rodeo.build/cli`, which puts `rodeo` on your PATH.

If the converter is somewhere else, choose **Extensions › Rodeo CAD Import › Set converter…** and pick the binary or `rodeo.mjs`.

## Use

**File › Import**, then choose a CAD type from the list (for example "CAD file via Rodeo (*.rvt)"), then the file. The objects come in as one component at the origin, so move it with the Move tool.

If a file will not import, SketchUp shows the converter's own message.

## Converter search

The same order as the Blender add-on: a `rodeo` binary in `rodeo_import/bin/<platform>/`, the path set in the preferences, `rodeo` on the PATH (with `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin` also looked in), then `npx @rodeo.build/cli` when Node 22 or later is installed.

## Kinds in the import list

rvt, pln, pla, tpl, vwx, sta, dwg, dxf, dgn, ifc, 3dm, ndw, step, stp, iges, igs, sat. The converter reads more (`rodeo formats` lists them); those are the common CAD and BIM kinds. Each one is a separate importer in SketchUp's list.

## Limits

- The converter reads these files. Nothing is written back to them.
- A drawing with only 2D lines has nothing to import, and the converter says so.
- The `.skp` the converter writes is version 2017 by default; the converter's own options are not offered in the dialog.
- The component is placed at the origin with no scaling. Its size follows the units the converter writes, which has not been checked in SketchUp.

## Files

- `rodeo_import.rb`: the loader SketchUp reads from the Plugins folder.
- `rodeo_import/main.rb`: the importers, the Extensions menu item, and the placement of the component.
- `rodeo_import/converter.rb`: finding the converter and running it (no SketchUp in it).
- `check.rb`: checks the converter code without SketchUp: the search order, and a conversion to `.skp` and `.3dm` that reads back with `rodeo info`.

Run the check with a converter and a public model:

    ruby integrations/sketchup-import/check.rb <converter> docs/learn/files/small-shed.3dm

## Not yet tested

- Everything that runs inside SketchUp: loading the extension, the File › Import list, the `load_file` return value (written from memory of SketchUp's Ruby API, not checked against its documentation), placing the component, the menu item and the message dialogs.
- Only the converter half is checked here, with the system Ruby (2.6).
