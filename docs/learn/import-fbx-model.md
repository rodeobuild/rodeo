---
title: Import an FBX model
summary: Bring an FBX model into a drawing with File › Import › Import FBX…, with its colours, and look at it in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import FBX…
keywords: fbx, import fbx, fbx model, game model, 3d model import, fbx file
related: export-fbx-for-game-engines, import-gltf-model, import-obj-model
---

Use this when a model is in an FBX file, a common format for 3D models, and you want to work on it in Rodeo. **File › Import › Import FBX…** reads each model with its place and turns, and splits it by material, so its colours come in too.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export FBX**. We have not tried files from other programs.

## Steps

1. Choose **File › Import › Import FBX…**.

   ![The Import submenu with Import FBX… picked out](img/import-fbx-model-1.webp)

2. Choose your `.fbx` file in the dialog your browser shows. There is no options window. The model comes onto the active layer as a group, where it was in the file.

3. Choose **View › 3D View** to see the model in 3D. Its three boxes come in in colours close to the ones they had, as Rodeo uses the nearest colour of the drawing.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-fbx-model-2.webp)

## Limits

- We have checked only a file that Rodeo exported itself. Textures and files from other apps are not checked here. The guide's [Models from other design and 3D apps](../guide/import-export.md#fbx) section says what Rodeo reads.
