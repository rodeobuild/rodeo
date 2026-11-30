---
title: Turn a 3D object into 3D polygons
summary: Replace a 3D box with a group of 3D polygons, one for each flat face, using Convert to 3D Polygons.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Modify › Convert › Convert to 3D Polygons
keywords: convert to 3D polygons, 3D polygon, faces as polygons, explode solid, 3D object to polygons, box faces
related: convert-3d-objects-to-one-mesh, draw-a-box-as-an-extruded-rectangle
---

**Convert to 3D Polygons** replaces each selected 3D object with a group of 3D polygons, one for each flat face. Use it when you want a 3D object's faces as separate polygons, for example to take lines or sections from them. This example converts a box.

## Steps

1. Click the tool sets button in the top bar, and choose **3D Modeling › Extruded Rectangle**. Drag a rectangle about 4 m by 3 m in the plan to make a box.
2. Click **Select** in the top bar, then click an edge of the box in the plan.
3. Choose **Modify › Convert › Convert to 3D Polygons**. The box is replaced by a group. **Object Info** on the right says **Group**.

   ![Object Info for the converted box, showing Group](img/convert-3d-objects-to-3d-polygons-1.webp)

4. Choose **View › 3D View**. The box looks the same, because its six faces are still drawn in place.

   ![The box in the 3D view after conversion](img/convert-3d-objects-to-3d-polygons-2.webp)

## Tips

- A box has six flat faces, so the group holds six 3D polygons, one for each face. Each is closed.
- The command works on 3D objects, symbols and plug-in objects. A face with a hole stays as its triangles.

## Limits

- The 3D view shows a converted box the same as the box. Check the result with **Object Info** rather than by sight.
