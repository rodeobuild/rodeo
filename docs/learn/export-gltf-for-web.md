---
title: Export a model as glTF for the web
summary: Export the 3D model your visible design layers show as a glTF or GLB file, in metres with y up, for a web page or an AR viewer.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export glTF…
tool: Extruded Rectangle (3D Modeling)
keywords: gltf, glb, export gltf, web 3d model, three.js model, model for the web
related: export-fbx-for-game-engines, export-obj-model, import-gltf-model
---

Use this when a model is going on a web page or into a viewer that reads glTF. **File › Export › Export glTF…** writes the 3D model of the design layers the 3D view shows, in metres with y up, with each object's colour and opacity.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model. Its three boxes are the model the file will hold.

   ![The three boxes in the 3D view](img/export-gltf-for-web-1.webp)
3. Choose **File › Export › Export glTF…**. A small window opens, titled **Export glTF**, with one row, **Version**, showing **glTF 2.0** greyed out. Click **OK**, and the browser saves a file named after the drawing with the extension `.glb`.

   ![The Export submenu with Export glTF… picked out](img/export-gltf-for-web-2.webp)


## What goes in the file

- Each object becomes a mesh with its colour and opacity.
- The file is in metres with y up, as glTF is.

## Tips

- To check the file, import it back with [Import a glTF or GLB model](import-gltf-model.md).

## Limits

- We have checked the file by importing it back into Rodeo. We have not opened it in a web viewer.
- This is the plain glTF export. For AR viewers, use the **Export glTF (AR)…** command in the same menu.
