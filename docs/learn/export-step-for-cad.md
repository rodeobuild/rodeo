---
title: Export a STEP file for other CAD programs
summary: Export the 3D model your visible design layers show as a STEP file in millimetres, with each closed box written as a solid, for mechanical CAD programs.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export STEP (3D only)…
tool: Extruded Rectangle (3D Modeling)
keywords: step, stp, export step, cad step, solidworks step, fusion step, mechanical cad, step file
related: import-step-from-cad, export-rhino-3dm, export-sketchup-skp
---

Use this when a model is going into a mechanical CAD program such as SolidWorks or Fusion 360, which read STEP files. **File › Export › Export STEP (3D only)…** writes the 3D model of the design layers the 3D view shows, in millimetres. A closed box becomes a solid, and the file is coloured by layer.

The example is three boxes, drawn as extrusions.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model.

   ![The three boxes in the 3D view](img/export-step-for-cad-1.webp)

3. Choose **File › Export › Export STEP (3D only)…**.

   ![The Export submenu with Export STEP (3D only)… picked out](img/export-step-for-cad-2.webp)

4. In the **Export Options** window, leave **Export Solid as Trimmed Surfaces** unticked, so each box is written as a solid. Click **OK**. There is no further window: the browser saves a file named after the drawing with the extension `.stp`.

   ![The Export Options window with Export Solid as Trimmed Surfaces unticked and marked](img/export-step-for-cad-3.webp)

## What goes in the file

- Each object where its flat faces close round it is written as a solid. Anything else is written as surfaces.
- With **Export Solid as Trimmed Surfaces** ticked, every face is written as a body of its own instead.

## Limits

- Curved surfaces go flat-faceted.
- We have not opened the file in a CAD program. Only Rodeo's own STEP reader has checked it.
