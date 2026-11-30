---
title: Import an OBJ model into a drawing
summary: Bring an OBJ 3D model into a drawing with File › Import › Import OBJ…, choosing its units and up axis, and look at it in the 3D view.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Import › Import OBJ…
keywords: obj, import obj, wavefront obj, 3d model import, mesh import, obj file
related: export-obj-model, import-gltf-model, import-fbx-model
---

Use this when a 3D model is in an OBJ file and you want to bring it into a drawing. **File › Import › Import OBJ…** asks for the model's units and whether its up axis is y, then places each object or group as a mesh on the active layer, at the model's own coordinates.

The example here is a small shed of three boxes, saved from Rodeo with **File › Export › Export OBJ**.

## Steps

1. Choose **File › Import › Import OBJ…**.

   ![The Import submenu with Import OBJ… picked out](img/import-obj-model-1.webp)

2. Choose your `.obj` file in the dialog your browser shows. The **Import OBJ** window asks for the **Units** and whether **Y axis is up**. For this file, leave **Metres** and **Y axis is up** as they are.

   ![The Import OBJ window with Units set to Metres, Y axis is up ticked and the Import button marked](img/import-obj-model-2.webp)

3. Choose **Import**. Each object or group comes in as a mesh on the active layer.

4. Choose **View › 3D View** to see the model in 3D. Its three boxes come in in colours close to the ones they had, as Rodeo uses the nearest colour of the drawing.

   ![The imported shed in the 3D view, with its three boxes in colour](img/import-obj-model-3.webp)

## Limits

- The import takes at most 250,000 faces at once.
- Lines, points, textures and materials are left out. Vertex colours become fills.
