---
title: Import an STL file to edit
summary: Bring an STL model into a drawing with File › Import › Import STL…, choosing its units and up axis, then look at it in the 3D view.
kind: how-to
area: import-export
level: beginner
time: 3 min
menu: File › Import › Import STL…
keywords: stl import, import stl, 3d print file, stl to drawing, stl mesh, stereolithography, edit stl
related: export-stl-for-3d-printing, import-3mf-for-printing, import-obj-model
---

Use this when a 3D model is in an STL file and you want to edit it in a drawing. STL holds only the surface of a model as triangles, with no colours, so what comes in is a mesh: you can move it, place it beside other objects and use it in the 3D view. **File › Import › Import STL…** asks for the model's units and whether its up axis is y.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export STL…**.

## Steps

1. Choose **File › Import › Import STL…**.

   ![The Import submenu with Import STL… picked out](img/import-stl-file-1.webp)

2. Choose your `.stl` file in the dialog your browser shows. The **Import STL** window asks for the **Units** and whether **Y axis is up**. For this file, leave **Millimetres** as it is and leave **Y axis is up** unticked, so the file's z axis stays up.

   ![The Import STL window with Units set to Millimetres and Import as symbol unticked](img/import-stl-file-2.webp)

3. Choose **Import**. Each solid in the file comes in as a mesh on the active layer, at its own coordinates.

4. Choose **View › 3D View** to see the model in 3D. The three boxes come in as one colour, because STL has no colours.

   ![The imported shed in the 3D view, all in one colour](img/import-stl-file-3.webp)

## Tips

- Tick **Import as symbol** to bring the model in as a symbol instead. Its definition holds the meshes, and one instance at the origin shows where they were.
- To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- The import takes at most 250,000 faces.
- An STL file has no colours, textures or materials, so none come in.
- A model in inches or another unit comes in at the wrong size unless you choose its unit in the dialog.
- The guide's [STL](../guide/import-export.md#stl) section lists how binary and ASCII files are read.
