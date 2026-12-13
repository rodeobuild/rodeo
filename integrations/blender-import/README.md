# Rodeo CAD Import for Blender

Adds **File › Import › CAD file via Rodeo** to Blender 4.2 and later, and imports a file you drop on the 3D view. It reads Revit, Archicad, Vectorworks, IFC, SketchUp, Rhino, DWG, STEP and the other formats Rodeo's converter reads. Each file is converted on your computer by Rodeo's converter (nothing is uploaded), and the result is brought in with Blender's own glTF importer, into a collection named after the file.

GPL-3.0-or-later.

## Install

1. Install the converter (one of these):
   - **Node 22 or later**, from nodejs.org. The add-on then runs `npx @rodeo.build/cli` the first time, which downloads the converter once.
   - Or `npm install -g @rodeo.build/cli`, which puts `rodeo` on your PATH.
   - Or use a zip that already has the converter inside for your platform (the add-on's file name then ends with the platform, for example `-macos-arm64`).
2. In Blender, open **Edit › Preferences › Get Extensions**, choose **Install from Disk…** from the menu at the top right, and pick the zip. Turn it on if Blender does not do so.

The add-on's preferences (**Edit › Preferences › Add-ons › Rodeo CAD Import**) show which converter was found and its version. Set the converter's path there if you have one somewhere else (a `rodeo` binary, or `rodeo.mjs`).

## Use

- **File › Import › CAD file via Rodeo**, then choose the file. The status bar shows the conversion and how many seconds it has run. When it is done, the objects are in a new collection with the file's name, with their names and colours.
- Or drag the file onto the 3D view.

Only one file converts at a time. A file that will not import shows the converter's own message in a dialog, and the same text in Blender's system console.

## How the converter is found

In this order:

1. A `rodeo` binary inside the add-on (`bin/<platform>/rodeo`).
2. The path in the add-on's preferences.
3. `rodeo` on the PATH. Blender started from the Dock may not see your shell's PATH, so `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin` are looked in too.
4. `npx -y @rodeo.build/cli`, when Node 22 or later is on the PATH.

If none of these works, the add-on says what to install.

## Limits

- The converter reads these files; it does not write Revit, Archicad or Vectorworks files back, and Blender's changes do not go back to the CAD file.
- What comes in is meshes with their colours, one Blender object per object the converter writes (a wall, a window, a door in the public sample: `wall_b5ad4532`, `Window_866ccd3e`). Textures do not come in, and the converter's materials have no names, so the colours are plain ones.
- A drawing with no 3D on its design layers (only 2D lines) gives the converter's error: "there are no 3D objects on the design layers chosen". Nothing is imported in that case.
- Big files are slow: in testing a 54 MB Revit file took 79 seconds and a 58 MB Vectorworks file took 102 seconds. The status bar counts the seconds so you can see it is working. For a very large file, Node may run out of memory; `NODE_OPTIONS=--max-old-space-size=8192` in the environment Blender starts from raises the limit.
- Units are metres, as glTF is. The public sample of an 8,100 mm building comes in 8.1 m long.
- The converter is Rodeo's own reader. Some files will not read, or read with missing parts; the converter says which.

## Files

- `rodeo_import/` is the add-on: `blender_manifest.toml`, `__init__.py`, `ops.py` (the menu, the import operator, the drop handler), `jobs.py` (the subprocess and the import), `converter.py` (finding the converter; no Blender in it), `prefs.py` (the preferences), `formats.py` (the file types).
- `check.py` runs the checks inside Blender (below).
- `build.mjs` builds the zip.

## Checks

Run from the repository root, with the converter (a `rodeo` binary or `rodeo.mjs`):

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python integrations/blender-import/check.py -- <converter> --out <folder>

It tests each step of the converter search, the preference, a missing converter, a corrupt file, four public models in the repository (the converter, the import, the collection, the meshes, the bounds and the materials), and renders one of them to a PNG in `--out`. Add `--private <folder>` to import one Revit, Archicad and Vectorworks file from a folder you choose; it prints counts only. Add `--zip <zip>` to install a built zip into a temporary Blender user folder (set `BLENDER_USER_RESOURCES`) and check the installed copy. Exit code 0 means every check passed.

Build the zip:

    node integrations/blender-import/build.mjs --out <folder>
    node integrations/blender-import/build.mjs --out <folder> --converter <rodeo binary> --platform macos-arm64

## Not yet tested

- Blender's window: dragging a file onto the 3D view, the dialog for a failed file, and the preferences panel were not run in a window. The check drives the same timer function by hand, headless.
- The menu wording in Blender's Get Extensions panel for Install from Disk (written from memory of Blender 4.4; not seen in a window).
- Windows and Linux: tested on macOS (Apple silicon) only.
- The converter as a standalone binary: no binary has been built yet (see the report).
