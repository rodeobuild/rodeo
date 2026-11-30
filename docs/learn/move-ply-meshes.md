---
title: Import a PLY mesh into a drawing
summary: Bring a PLY 3D mesh into a drawing with File › Import › Import PLY…, choosing its units and up axis, and see its vertex colours in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import PLY…
keywords: ply file, ply import, polygon file format, mesh import, scanner mesh, meshlab ply, blender ply
related: export-stl-for-3d-printing, import-stl-file, import-obj-model
---

Use this when a 3D mesh is in a PLY file, a format for scanned and mesh models. **File › Import › Import PLY…** asks for the file's units and whether its up axis is y, then places the mesh on the active layer, split by its vertex colours.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export PLY**. Rodeo writes PLY in metres with z up.

## Steps

1. Choose **File › Import › Import PLY…**.

   ![The Import submenu with Import PLY… picked out](img/move-ply-meshes-1.webp)

2. Choose your `.ply` file in the dialog your browser shows. The **Import PLY** window asks for the **Units** and whether **Y axis is up**. For this file, leave **Metres** as it is and leave **Y axis is up** unticked.

   ![The Import PLY window with Units set to Metres and Y axis is up unticked](img/move-ply-meshes-2.webp)

3. Choose **Import**. The model comes in as a mesh on the active layer, at its own coordinates.

4. Choose **View › 3D View** to see the model in 3D. Its three boxes keep their colours.

   ![The imported shed in the 3D view, with its three boxes in colour](img/move-ply-meshes-3.webp)

## Tips

- To undo the import in one step, press <kbd>⌘Z</kbd>.

## Limits

- The import takes at most 250,000 faces at once.
- A point cloud, with no faces, is left out.
- The guide's [PLY](../guide/import-export.md#ply) section lists how the file is read.
