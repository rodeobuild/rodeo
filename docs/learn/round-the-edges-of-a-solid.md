---
title: Round the edges of a solid
summary: Round off an edge of a solid with the Fillet Edge tool, by setting the radius of the curve that replaces it.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Tool sets › 3D Modeling › Fillet Edge
tool: Fillet Edge (3D Modeling)
keywords: fillet, round edge, rounded corner, radius, round corner, soften edge, 3D fillet
related: bevel-the-edges-of-a-solid, push-or-pull-a-face, extrude-a-shape-to-a-height
---

Use Fillet Edge to soften a sharp edge of a solid into a curve, such as a rounded corner on a block, a column or a planter. You click the edge and give the radius of the curve.

## Steps

1. Draw a rectangle, extrude it to **3000** mm with **Model › Extrude…**, and choose **View › 3D View**. Then choose **View › Fit to Window** so the whole block is in the window.

2. Click **Tool sets** in the top bar. Choose **3D Modeling › Fillet Edge**.

   ![The tool sets menu with 3D Modeling open and Fillet Edge picked out](img/round-the-edges-of-a-solid-1.webp)

3. Click one vertical edge of the block. The edge is highlighted in blue, and the bar across the top says **1 edge chosen**.

4. Select the **Radius** box, type **800**, and press <kbd>Enter</kbd> (or click **Apply**).

   ![The block with one edge chosen, and the Radius set to 800](img/round-the-edges-of-a-solid-2.webp)

5. The corner is now a curve of 800 mm radius, and the solid is a mesh.

   ![The block with its front corner rounded](img/round-the-edges-of-a-solid-3.webp)

## Tips

- Shift-click more edges before you press **Apply** to round them all at the same radius. Shift-click a chosen edge to take it back.
- The **Mode** bar under the drawing sets what a click takes. **Tangent Entities** takes the whole run of edges that join smoothly, so one click on the rim of a cylinder rounds the whole rim. **Single Edge** takes only the edge you click, **Faces** takes the edges round a face, and **All Edges** takes every edge.
- For a flat cut in place of a curve, use [Bevel the edges of a solid](bevel-the-edges-of-a-solid.md).

## Limits

- The result is a mesh, so its radius cannot be changed afterwards as it can in Vectorworks. To try another radius, start again from the solid.
