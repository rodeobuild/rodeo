Not yet run inside Rhino.

# Rodeo CAD Import for Rhino

A Rhino 8 script (Python 3) that opens a CAD file through Rodeo's converter. It asks for the file, converts it on your computer (nothing is uploaded) to a temporary `.3dm`, and imports that into the open document with Rhino's own Import command.

GPL-3.0-or-later.

## Install

1. Install the converter: Node 22 or later (nodejs.org), then `npm install -g @rodeo.build/cli` in a terminal. Or put a `rodeo` binary somewhere on your PATH.
2. In Rhino, open **Tools › Python Script › Edit** (or the Script editor) and open `RodeoImport.py`, or run it with **Tools › Python Script › Run**. To use it often, add it as a toolbar button or an alias.
3. If the converter is not on the PATH, run `RodeoImportSetConverter` and choose the binary, or `rodeo.mjs`. The path is kept in `~/.rodeo-rhino.json`.

## Use

Run `RodeoImport`, choose a CAD file, and the objects and layers appear in the open document. If the file will not import, Rhino shows the converter's own message.

The converter is found in this order: a `rodeo` binary in a `bin/<platform>/` folder beside the script, the path in `~/.rodeo-rhino.json`, `rodeo` on the PATH (with `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin` looked in too), then `npx -y @rodeo.build/cli` when Node 22 or later is installed.

## Limits

- The converter reads these files. Nothing is written back to them.
- The objects come in through Rhino's Import command, so their layers and names are what that command gives. Whether the Import command keeps every object of a converted file has not been checked in Rhino.
- A drawing with only 2D lines has nothing to import, and the converter says so.
- Big files take minutes; Rhino waits for the converter, so Rhino does not respond until it is done.

## Files

- `RodeoImport.py`: the script: the file dialog, the converter search, the conversion, the Import command.
- `check.py`: checks the converter code without Rhino: the search order, and a conversion to `.3dm` that reads back with `rodeo info`.

Run the check:

    python3 integrations/rhino-import/check.py <converter> docs/learn/files/small-shed.3dm

## Not yet tested

- Everything that runs inside Rhino: the file dialog, the Import command, the messages, the commands' names and the setting file.
- The script is written for Rhino 8's Python 3. Its syntax was checked with the system `python3` (3.14), not Rhino's own Python.
