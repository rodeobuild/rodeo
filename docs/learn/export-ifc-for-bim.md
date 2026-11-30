---
title: Export a building model as IFC for BIM
summary: Export the 3D model of your walls as an IFC4 file that BIM programs such as ArchiCAD, Revit and Solibri open, with one storey for each design layer.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export IFC…
tool: Wall (Building Shell)
keywords: ifc, bim, export ifc, ifc4, archicad, revit, solibri, building model, storey, walls
related: export-dxf-for-autocad, export-stl-for-3d-printing, concept-formats-read-and-write
---

IFC is the format BIM programs use to exchange a building. **File › Export › Export IFC…** writes the 3D model of the design layers you can see as an IFC4 file, in millimetres, for a BIM program to open. The model here is a room of four walls.

## Steps

1. Choose **Tool sets**, then **Building Shell** and **Wall**. Click the corners of the room, then click the first corner again to close it. Press <kbd>Esc</kbd>.

2. Choose **View › 3D View** to see the model. This is the model the file will hold.

   ![The four walls of a room in the 3D view](img/export-ifc-for-bim-1.webp)

3. Choose **File › Export › Export IFC…**. A small window asks which **Version** to write, and keeps your last choice: click **OK** to accept the one shown, and the browser saves a file named after the drawing with the extension `.ifc`.

   ![The Export submenu with Export IFC picked out](img/export-ifc-for-bim-2.webp)

## What goes in the file

- Each design layer becomes an `IfcBuildingStorey`, named after the layer and placed at the layer's elevation. This room is on one layer, so the file has one storey called Design Layer-1.
- Each wall is written as an `IfcWall`. Other objects are written as their IFC type when their plug-in name says so, and otherwise as a building element proxy.
- A door or window you set in a wall with the **Door** or **Window** tool is written as an `IfcDoor` or `IfcWindow` in the same storey, with its width and height and placed at its insertion point. Each has an `IfcOpeningElement` in its wall that it fills. The wall's own faces already have the hole cut, so the opening has no shape of its own.
- Each object's records, including a plug-in's parameters, go in as property sets.

## Limits

- Materials are not carried over.
- A door or window is not turned to its wall in the file: its faces are written in place, and only its insertion point is its placement.
- If the visible design layers have no 3D objects, the export says so and writes nothing.
