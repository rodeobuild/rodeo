---
title: Export a 3D model as OBJ
summary: Export the 3D model your visible design layers show as an OBJ file, in metres with y up, for other 3D programs.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export OBJ
tool: Extruded Rectangle (3D Modeling)
keywords: obj, export obj, wavefront obj, 3d model export, mesh export
related: export-gltf-for-web, export-fbx-for-game-engines, import-obj-model
---

Use this when another 3D program reads OBJ files. **File › Export › Export OBJ** writes the 3D model of the design layers the 3D view shows, in metres with y up, with an object for each mesh under its layer.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model. Its three boxes are the model the file will hold.

   ![The three boxes in the 3D view](img/export-obj-model-1.webp)
3. Choose **File › Export › Export OBJ**. There is no window to fill in: the export starts at once, and the browser saves a file named after the drawing with the extension `.obj`.

   ![The Export submenu with Export OBJ picked out](img/export-obj-model-2.webp)


## What goes in the file

- Each object is written under its layer.
- Vertex colours are kept.

## Tips

- To check the file, import it back with [Import an OBJ model into a drawing](import-obj-model.md).

## Limits

- We have checked the file by importing it back into Rodeo. We have not opened it in another 3D program.
- Lines, points and textures are not written.
