---
title: Export a DXF file that AutoCAD opens
summary: Draw a plan in Rodeo and export it as a DXF file, the drawing format AutoCAD opens, with each layer kept as an AutoCAD layer.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export DXF…
tool: Rectangle (Basic)
keywords: dxf, autocad, export dxf, cad, dwg alternative, plan, layers, send to autocad
related: export-stl-for-3d-printing, export-ifc-for-bim, concept-formats-read-and-write
---

Rodeo cannot write a DWG file, the drawing format AutoCAD saves. A DXF file is the format AutoCAD opens instead, and Rodeo writes it from **File › Export › Export DXF…**. Use this when someone needs your plan in AutoCAD.

## Steps

1. Draw the plan. This one is two rooms, drawn with the **Rectangle** tool and a line between them. Rodeo writes the 2D drawing, so draw the plan as lines and shapes.

   ![The plan: two rooms and a dividing line, drawn in plan](img/export-dxf-for-autocad-1.webp)

2. Choose **File › Export › Export DXF…**. A small window asks which **Version** to write, and keeps your last choice: click **OK** to accept the one shown.

   ![The Export submenu with Export DXF picked out](img/export-dxf-for-autocad-2.webp)

3. The browser saves the file as a download, named after the drawing with the extension `.dxf`. A new drawing called Untitled 1 gives `Untitled 1.dxf`.

4. Open the file in AutoCAD as you would any DXF.

## What goes in the file

- Lines, rectangles, polygons, polylines, arcs, text and points go in as 2D objects.
- Each layer becomes a DXF layer with the same name. Letters, digits, underscores and hyphens are kept, any other character becomes an underscore, and a name longer than 31 characters is cut short.
- Objects you have hidden are left out. A hidden layer goes in as a frozen layer, which AutoCAD does not show.
- Pictures are left out. A 3D model is not written in 3D. For 3D, export OBJ, glTF, IFC or STL instead.

## Tips

- Hide what you do not want to send before you export. Hidden objects are left out of the file.
- To send the same plan as a PDF for printing, use **File › Export › Export PDF…**.

## Limits

Rodeo does not write DWG. The DXF file is the way to take a drawing to AutoCAD.
