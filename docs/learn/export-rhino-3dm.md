---
title: Export a model to Rhino 3DM
summary: Export your visible design layers as a Rhino 3DM file in millimetres, with a Rhino layer for each design layer and a closed solid for each box.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export Rhino 3DM…
tool: Extruded Rectangle (3D Modeling)
keywords: rhino, 3dm, export rhino, rhino file, rhino 3dm, rhino solid
related: export-sketchup-skp, export-step-for-cad, export-fbx-for-game-engines
---

Use this when you want to keep working on a model in Rhino. **File › Export › Export Rhino 3DM…** writes a Rhino file of the design layers the 3D view shows, in millimetres.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model. Its three boxes are the model the file will hold.

   ![The three boxes in the 3D view](img/export-rhino-3dm-1.webp)
3. Choose **File › Export › Export Rhino 3DM…**. A small window asks which **Version** to write, and keeps your last choice: click **OK** to accept the one shown, and the browser saves a file named after the drawing with the extension `.3dm`.

   ![The Export submenu with Export Rhino 3DM picked out](img/export-rhino-3dm-2.webp)


## What goes in the file

- Each design layer becomes a Rhino layer, with a sublayer for each class.
- A box that stands upright, with a flat top and bottom, comes in as a closed solid, so Rhino shows only its real edges.
- Each object's pieces keep their colours, and each is named after the object.

## Tips

- A drawing that reaches more than 100 m from its origin, such as an imported site, is written in metres instead.

## Limits

- We have not opened the file in Rhino.
- Lines and text in the 2D drawing are written too, at their layer's height.
