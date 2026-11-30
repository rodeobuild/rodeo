---
title: Open a SketchUp file (.skp) in your browser
summary: Import a SketchUp model as 3D meshes with File › Import › Import SketchUp…, then look at it in the 3D view, with no export from SketchUp first.
kind: how-to
area: import-export
level: intermediate
time: 5 min
menu: File › Import › Import SketchUp…
keywords: skp, sketchup file, open sketchup, import sketchup, skp viewer, sketchup model in browser, convert skp, sketchup 3d
related: import-picture-file, bring-a-pdf-artwork-into-rodeo, open-a-drawing-you-already-have
---

Use this when a model is in a SketchUp file (`.skp`) and you want to see it in Rodeo, or build on it. Rodeo reads the model directly, so you do not need to export it from SketchUp first. It reads models saved by SketchUp 6 to SketchUp 2025.

## Steps

1. Choose **File › Import › Import SketchUp…**.

   ![The Import submenu with Import SketchUp… picked out](img/open-sketchup-skp-file-1.webp)

2. Choose your `.skp` file in the dialog your browser shows. The model comes in as one group, named after the file. A card may offer **Work Like SketchUp** a few seconds later. Choose **Not now** to keep Rodeo's layout.

3. The plan shows the model as its outlines. The model itself is 3D, and the 3D view shows it.

   ![The imported model in the plan, fitted to the window](img/open-sketchup-skp-file-2.webp)

4. Choose **View › 3D View** to see the model in 3D.

   ![The imported model in the 3D view](img/open-sketchup-skp-file-3.webp)

## What comes in

- Components become symbols, placed where the model places them, turned, mirrored or scaled. Groups stay groups with their names.
- Each tag becomes a class, and a tag that is hidden in SketchUp comes in as a hidden class.
- Textures become Rodeo textures, laid on each face as SketchUp lays them. Colorized textures keep their colour. Colours and see-through materials come in too.
- Edges that are not part of a face come in as 3D polygons. Guides go in a Guides class, and images come in as faces that show their picture.

## Tips

- To check the import, select the group and look at **Object Info**. Its **Name** is the file's name.
- To undo the import, press <kbd>⌘Z</kbd>.
- Groups in the model keep their names, so you can find a part of the model by name later.

## Limits

- A model of up to 250,000 faces comes in at once.
- Hidden geometry, text, dimensions, section planes and scenes are left out. Rodeo says what it left out when the import finishes.
- The guide's [SketchUp](../guide/import-export.md#sketchup) section lists the rest of what the import does and does not read.
