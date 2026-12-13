# Integrations

Small add-ons that bring Rodeo's converter into other programs. Each folder has its own README and says what has been run.

| Folder | For | Status |
|---|---|---|
| `blender-import/` | Blender 4.2 and later: File › Import › CAD file via Rodeo, and drop a file on the 3D view. | Tested in Blender 4.4 headless on macOS (`check.py`), with a Revit, an Archicad and a Vectorworks file kept private. Not run in a Blender window. |
| `sketchup-import/` | SketchUp: File › Import entries for CAD kinds, placed as a component. | Not yet run inside SketchUp. The converter code is checked with Ruby (`check.rb`). |
| `rhino-import/` | Rhino 8: the RodeoImport script, which imports a converted .3dm. | Not yet run inside Rhino. The converter code is checked with Python (`check.py`). |
| `blender/` | Live link to Blender and Render in Blender, through a bridge script that runs inside Blender. | Its own README covers it. |
