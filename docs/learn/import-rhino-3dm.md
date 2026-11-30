---
title: Import a Rhino 3DM file
summary: Bring a Rhino .3dm model into a drawing with File › Import › Import Rhino 3DM…, then look at its meshes and colours in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import Rhino 3DM…
keywords: 3dm, rhino import, rhino file, import rhino, openNURBS, rhino model, 3dm file
related: export-rhino-3dm, import-obj-model, open-sketchup-skp-file
---

Use this when a model is in a Rhino file (`.3dm`) and you want it in a Rodeo drawing. **File › Import › Import Rhino 3DM…** reads the meshes and the render meshes that Rhino saves with its surfaces, and places them on the active layer where the file puts them. Nothing is asked first.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export Rhino 3DM**.

## Steps

1. Choose **File › Import › Import Rhino 3DM…**.

   ![The Import submenu with Import Rhino 3DM… picked out](img/import-rhino-3dm-1.webp)

2. Choose your `.3dm` file in the dialog your browser shows. There is no options window: the model comes in straight away.

3. A card may offer **Work Like Rhino** a few seconds later. Choose **Not now** to keep Rodeo's layout.

4. Choose **View › 3D View** to see the model in 3D. Each pen keeps the colour Rhino shows for it, and the three boxes come in as three meshes.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-rhino-3dm-2.webp)

## Tips

- Everything from one Rhino layer comes in as one group, named after the layer's path, so you can select a whole layer's worth of objects at once.
- To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- A Rhino file saved with **Save Small** has no render meshes, so its surfaces are left out and counted.
- SubDs and bare surfaces are left out and counted too.
- Curves, text and points come in as 2D objects in plan, not as 3D solids.
- The guide's [Rhino 3DM](../guide/import-export.md#rhino-3dm) section lists the rest.
