---
title: Bring SketchUp components in as symbols
summary: Import a SketchUp model with File › Import › Import SketchUp… so its components come in as symbols you can place again, listed in the Resources tab.
kind: how-to
area: import-export
level: intermediate
time: 4 min
menu: File › Import › Import SketchUp…
keywords: sketchup component, sketchup symbol, skp components, import sketchup, component to symbol, resources, block
related: open-sketchup-skp-file, make-a-symbol-from-drawn-objects, export-sketchup-skp
---

Use this when a SketchUp model is built from components, and you want each one to be a symbol in Rodeo, so you can place copies of it and edit the one definition. **File › Import › Import SketchUp…** turns each SketchUp component into a symbol, placed where the model places it. The symbols are listed in the **Resources** tab.

The example here is a small shed that was a symbol named **Shed** in Rodeo, saved with **File › Export › Export SketchUp…**. Its one component is the shed.

## Steps

1. Choose **File › Import › Import SketchUp…**.

   ![The Import submenu with Import SketchUp… picked out](img/import-sketchup-components-as-symbols-1.webp)

2. Choose your `.skp` file in the dialog your browser shows. The model comes in a few seconds later. A card may offer **Work Like SketchUp**. Choose **Not now** to keep Rodeo's layout.

3. Choose **View › 3D View** to see the model in 3D. The shed is in its colours, placed where the SketchUp model put it.

   ![The imported shed in the 3D view, in colour](img/import-sketchup-components-as-symbols-2.webp)

4. Click **Resources** in the right-hand palette. The component is listed as a symbol named **Shed**.

   ![The Resources tab listing the Shed symbol](img/import-sketchup-components-as-symbols-3.webp)

## Tips

- To place another copy, choose the symbol in **Resources** and click the drawing, as in [Make a symbol from drawn objects](make-a-symbol-from-drawn-objects.md).
- To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- A model of up to 250,000 faces comes in at once.
- Hidden geometry, text, dimensions, section planes and scenes are left out. Rodeo says what it left out when the import finishes.
- Groups stay groups with their names; only components become symbols.
- The guide's [SketchUp](../guide/import-export.md#sketchup) section lists the rest of what the import does and does not read.
