---
title: Bevel the edges of a solid
summary: Cut a flat bevel along an edge of a solid with the Chamfer Edge tool, by setting how far it goes in from the edge.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Tool sets › 3D Modeling › Chamfer Edge
tool: Chamfer Edge (3D Modeling)
keywords: chamfer, bevel, chamfer edge, cut edge, angled edge, bevel edge, corner cut
related: round-the-edges-of-a-solid, push-or-pull-a-face, extrude-a-shape-to-a-height
---

Use Chamfer Edge to cut a flat, angled bevel along an edge of a solid, such as the corner of a block or a bevelled plinth. It takes the edge off by a set distance in from the edge.

## Steps

1. Draw a rectangle, extrude it to **3000** mm with **Model › Extrude…**, and choose **View › 3D View**. Then choose **View › Fit to Window** so the whole block is in the window.

2. Click **Tool sets** in the top bar. Choose **3D Modeling › Chamfer Edge**.

   ![The tool sets menu with 3D Modeling open and Chamfer Edge picked out](img/bevel-the-edges-of-a-solid-1.webp)

3. Click one vertical edge of the block. The edge is highlighted in blue, and the bar across the top says **1 edge chosen**. Shift-click each further edge you want to bevel.

4. Select the **Setback** box in the bar, type **800**, and press <kbd>Enter</kbd> (or click **Apply**).

   ![The block with one edge chosen, and the Setback set to 800](img/bevel-the-edges-of-a-solid-2.webp)

5. The corner is cut off by a flat face 800 mm wide, and the solid is now a mesh.

   ![The block with its front edge bevelled](img/bevel-the-edges-of-a-solid-3.webp)

## Tips

- The **Mode** bar under the drawing sets which edges a click takes. **Tangent Entities** takes the whole run of edges that join smoothly, so one click on the rim of a cylinder takes the whole rim. **Single Edge** takes only the edge you click, and **All Edges** takes every edge of the solid.
- Shift-click an edge that is already chosen to take it back.
- Round the edges of a solid with the Fillet Edge tool instead when you want a curve rather than a flat cut.

## Limits

- The result is a mesh, not a solid with a setback you can change later. To bevel differently, start again from the solid.
