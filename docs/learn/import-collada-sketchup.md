---
title: Import a SketchUp Collada file (.dae or .kmz)
summary: Bring a Collada model (.dae, or a .kmz zip of one) into a drawing with File › Import › Import Collada (SketchUp)…, and see its colours in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import Collada (SketchUp)…
keywords: collada import, dae file, kmz file, sketchup export collada, import dae, collada model
related: export-collada-sketchup, open-sketchup-skp-file, import-obj-model
---

Use this when a model came out of SketchUp as a Collada file, `.dae`, or as a `.kmz` (a zipped Collada file). **File › Import › Import Collada (SketchUp)…** reads the model with its nested positions and its materials' colours, and groups it by the model's top-level parts. Nothing is asked first.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export Collada (SketchUp)**.

## Steps

1. Choose **File › Import › Import Collada (SketchUp)…**.

   ![The Import submenu with Import Collada (SketchUp)… picked out](img/import-collada-sketchup-1.webp)

2. Choose your `.dae` or `.kmz` file in the dialog your browser shows. There is no options window. The model comes in a few seconds later.

3. A card may offer a layout from another program. Choose **Not now** to keep Rodeo's layout.

4. Choose **View › 3D View** to see the model in 3D. Each box keeps its colour.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-collada-sketchup-2.webp)

## Tips

- To undo the import, press <kbd>⌘Z</kbd>.
- To bring a SketchUp model in with its components as symbols, import the `.skp` file itself: see [Bring SketchUp components in as symbols](import-sketchup-components-as-symbols.md).

## Limits

- The guide's [Collada (SketchUp)](../guide/import-export.md#collada-sketchup) section lists what the import reads.
- The guide says the import reads each material's diffuse colour. It does not say textures come in, so check the result.
