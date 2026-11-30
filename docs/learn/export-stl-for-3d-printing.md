---
title: Export a 3D model as STL for 3D printing
summary: Export the 3D model of your drawing as a binary or ASCII STL file in millimetres, for a 3D printing program to slice.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export STL…
tool: Rectangle (Basic)
keywords: stl, 3d printing, export stl, binary stl, ascii stl, print model, slicer, mesh
related: export-dxf-for-autocad, export-ifc-for-bim, concept-formats-read-and-write
---

STL is the format 3D printing programs read. **File › Export › Export STL…** writes the 3D model of your drawing as an STL file, in millimetres with z up, and the curved surfaces are as fine as the 3D view draws them. The model here is two extruded rectangles, one taller than the other.

## Steps

1. Draw a rectangle with the **Rectangle** tool. With it still selected, choose **Model › Extrude…** and type 3000 for **Extrusion**. Draw a second rectangle beside the first and extrude it 1500 the same way.

2. Choose **View › 3D View** to see the model. This is what the STL file will hold.

   ![The two extruded blocks in the 3D view](img/export-stl-for-3d-printing-1.webp)

3. Choose **File › Export › Export STL…**. A window opens with the options.

4. Under **Export**, choose what to write:
   - **Selected objects**: the selected 3D objects on the active layer. If nothing is selected, all of the active layer.
   - **The active layer**: everything on the active layer.
   - **All visible layers**: every visible design layer the 3D view shows.

5. Under **File type**, choose **Binary** (a smaller file) or **ASCII** (text you can read). Click **Export**, and the browser saves a file named after the drawing, with the extension `.stl`.

   ![The Export STL window with Export set to All visible layers and File type set to Binary](img/export-stl-for-3d-printing-2.webp)

## Tips

- The window opens on **Selected objects** when something on the active layer is selected, and on **All visible layers** otherwise. Check the choice before you click **Export**.
- The window says why it cannot export when there is nothing to write: for example, when the active layer has no 3D objects.

## Limits

An STL file keeps no colours and no textures. Only the shape goes into the file. The window's own text says so.
