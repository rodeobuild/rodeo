---
title: Export a model to SketchUp (.skp)
summary: Export your visible design layers as a SketchUp .skp file, for SketchUp 2017 and newer or SketchUp 2025 and newer, with a group for each object.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export SketchUp…
tool: Extruded Rectangle (3D Modeling)
keywords: sketchup, skp, export sketchup, sketchup file, skp export, sketchup model
related: import-sketchup-components-as-symbols, export-rhino-3dm, export-fbx-for-game-engines
---

Use this when a model is going into SketchUp. **File › Export › Export SketchUp…** writes the 3D model of the visible design layers as a SketchUp file.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model. Its three boxes are the model the file will hold.

   ![The three boxes in the 3D view](img/export-sketchup-skp-1.webp)
3. Choose **File › Export › Export SketchUp…**. A small window asks which **Version** to write, and keeps your last choice: **SketchUp 2017**, the format SketchUp used from 2013 to 2020, which SketchUp 2017 and newer open, or **SketchUp 2025**, the format SketchUp saves now. Click **OK**, and the browser saves a file named after the drawing with the extension `.skp`.

   ![The Export submenu with Export SketchUp… picked out](img/export-sketchup-skp-2.webp)


## What goes in the file

- Each object becomes a group named after it.
- Each class becomes a tag, and each colour becomes a material.

## Tips

- To check the file, import it back with [Open a SketchUp file (.skp) in your browser](open-sketchup-skp-file.md).

## Limits

- We have not opened the file in SketchUp. To check the shapes, import it back with the link above.
- Lights, text and dimensions are left out.
