---
title: Import a glTF or GLB model
summary: Bring a glTF or GLB 3D model into a drawing with File › Import › Import glTF…, with its colours, and look at it in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import glTF…
keywords: gltf, glb, import gltf, import glb, web 3d model, model for the web, 3d model import
related: export-gltf-for-web, import-fbx-model, import-obj-model
---

Use this when a 3D model is in a glTF or GLB file, the format used for 3D on the web and in AR, and you want to work on it in Rodeo. **File › Import › Import glTF…** brings each part in as a mesh, where its node places it, with the part's base colour as its fill.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export glTF…**.

## Steps

1. Choose **File › Import › Import glTF…**.

   ![The Import submenu with Import glTF… picked out](img/import-gltf-model-1.webp)

2. Choose your `.glb` or `.gltf` file in the dialog your browser shows. There is no options window: glTF is in metres with y up, so the model comes in at its own size.

3. Choose **View › 3D View** to see the model in 3D. Each box comes in as its own mesh, in the drawing's nearest colour to the one it had.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-gltf-model-2.webp)

## Limits

- Draco-compressed glTF is left out.
- A `.gltf` whose data is in separate files is left out. Use a `.glb`, which keeps everything in one file.
- Textures and lines are left out. See the guide's [OBJ, glTF and 3DS](../guide/import-export.md#obj-gltf-and-3ds) section.
