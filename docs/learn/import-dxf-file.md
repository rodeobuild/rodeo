---
title: Import a DXF file into a drawing
summary: Bring a DXF drawing into the open drawing with File › Import › Import DXF…, so each DXF layer becomes a class you can show or hide.
kind: how-to
area: import-export
level: beginner
time: 3 min
menu: File › Import › Import DXF…
keywords: dxf import, import dxf, autocad dxf, dxf file, open dxf, dxf layers, cad drawing import
related: export-dxf-for-autocad, import-picture-file, import-pdf-page-as-vectors
---

Use this when a drawing is in a DXF file, the format most CAD programs can save, and you want its lines in a Rodeo drawing. **File › Import › Import DXF…** brings the drawing into the active layer as one undo step. Each DXF layer becomes a class with the same name, so you can show, hide or restyle the lines by layer.

The example here is a plan of three boxes, saved from Rodeo with **File › Export › Export DXF**.

## Steps

1. Choose **File › Import › Import DXF…**.

   ![The Import submenu with Import DXF… picked out](img/import-dxf-file-1.webp)

2. Choose your `.dxf` file in the dialog your browser shows. There is no options window. The drawing comes in on the active layer.

3. The lines are selected as one group, with the class **Design_Layer-1** in **Object Info**. The three boxes show as their outlines in the plan.

   ![The imported plan of three boxes, selected as one group](img/import-dxf-file-2.webp)

## Tips

- To undo the import, press <kbd>⌘Z</kbd>.
- You can also drop a `.dxf` file onto the window to import it.

## Limits

- The guide's [Import DXF](../guide/import-export.md#import-dxf) section says how DXF objects come in. Polylines keep their bulges, and points come in as 2D loci.
- A DXF file is 2D. Its objects come in as lines and shapes in the plan, not as 3D solids.
