---
title: Export a model as FBX
summary: Export the 3D model your visible design layers show as a binary FBX 7.4 file in centimetres with y up, with a null for each design layer.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export FBX…
tool: Extruded Rectangle (3D Modeling)
keywords: fbx, export fbx, fbx 7.4, 3d model export, game model, fbx file
related: export-gltf-for-web, export-obj-model, import-fbx-model
---

Use this when a model is going into a program that reads FBX. **File › Export › Export FBX…** writes the 3D model of the design layers the 3D view shows, as a binary FBX 7.4 file in centimetres with y up.

## Steps

1. Choose **Tool sets**, then **3D Modeling** and **Extruded Rectangle**. Drag three rectangles on the drawing, one after another, and press <kbd>Esc</kbd>. Each becomes a box.

2. Choose **View › 3D View** to see the model. Its three boxes are the model the file will hold.

   ![The three boxes in the 3D view](img/export-fbx-for-game-engines-1.webp)
3. Choose **File › Export › Export FBX…**. A small window asks which **Version** to write, and keeps your last choice: click **OK** to accept the one shown, and the browser saves a file named after the drawing with the extension `.fbx`.

   ![The Export submenu with Export FBX picked out](img/export-fbx-for-game-engines-2.webp)


## What goes in the file

- Each design layer becomes a null in the file, holding a mesh for each object on it.
- Each colour becomes a material.
- The file is in centimetres with y up.

## Tips

- To check the file, import it back with [Import an FBX model](import-fbx-model.md).

## Limits

- We have checked the file by importing it back into Rodeo. We have not opened it in Blender, Maya, Unity or Unreal.
- Textures are not checked here. The guide's [Exporting 3D models](../guide/import-export.md#fbx) section gives the details.
