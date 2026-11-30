---
title: Export a model as Collada for SketchUp
summary: Save the 3D model of a drawing as a Collada (.dae) file with File › Export › Export Collada (SketchUp), in metres with its colours.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export Collada (SketchUp)
keywords: collada, dae, export collada, sketchup collada, sketchup import, 3d model export, kmz
related: import-collada-sketchup, export-sketchup-skp, export-obj-model
---

Use this when you want the model as a Collada file rather than a SketchUp file. **File › Export › Export Collada (SketchUp)** writes the 3D model of the design layers as a `.dae` file. Each layer and object is a node in the file, and each colour is kept.

The example here is a small shed of three boxes, drawn with the **Extruded Rectangle** tool and coloured.

## Steps

1. Draw each box with the **Extruded Rectangle** tool, and give each one a colour.

2. Choose **View › 3D View** to check the model.

   ![The shed in the 3D view, with its three boxes in colour](img/export-collada-sketchup-1.webp)

3. Choose **File › Export › Export Collada (SketchUp)**.

   ![The Export submenu with Export Collada (SketchUp) picked out](img/export-collada-sketchup-2.webp)

4. Your browser saves a `.dae` file. No options window appears.

## Tips

- The file is COLLADA 1.4.1 in metres with z up, so a box 3000 mm wide comes out 3 m wide.
- To bring the file back into Rodeo, see [Import a SketchUp Collada file](import-collada-sketchup.md).

## Limits

- The guide's [Collada (SketchUp)](../guide/import-export.md#collada-sketchup) section says what the file holds.
- The file is saved by your browser, so where it goes depends on your browser's download settings.
