# Rodeo CAD Import (for a shop listing)

**Name:** Rodeo CAD Import

**One line:** Import Revit, Archicad, Vectorworks, IFC, SketchUp and Rhino files into Blender through Rodeo's converter.

## Five true facts

1. It adds **File › Import › CAD file via Rodeo** and imports a file dropped on the 3D view.
2. The conversion runs on your computer. Nothing is uploaded.
3. Each file comes in as its own collection, named after the file, with the object names and colours the converter gives.
4. It runs in Blender 4.2 and later, and is GPL-3.0-or-later.
5. It was checked in Blender 4.4 on macOS with a Revit file, an Archicad file and a Vectorworks file, each imported to objects, and with public IFC, Rhino, SketchUp and STEP samples.

## What it cannot do

- It reads the files. It does not save back to Revit, Archicad or Vectorworks, and Blender's changes do not go back to the CAD file.
- Textures do not come in. The colours come in as plain materials.
- A drawing with only 2D lines has no 3D to import, and the import says so.
- Big files take minutes (a 58 MB Vectorworks file took 102 seconds in testing).
- Tested on macOS only so far.

## What a buyer needs installed

- Blender 4.2 or later.
- Either Node 22 or later (the add-on then fetches Rodeo's converter from npm the first time), or the add-on zip for their platform, which carries the converter.
