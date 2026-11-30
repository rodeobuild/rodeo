---
title: Loft a surface through cross sections
summary: Make a smooth mesh that runs from one outline to another, by picking two cross sections in the 3D view with the Loft Surface tool.
kind: how-to
area: 3d-modelling
level: intermediate
time: 5 min
tool: Loft Surface (3D Modeling)
keywords: loft surface, loft between shapes, cross sections, transition surface, frustum, 3D loft, surface through sections
related: make-a-surface-from-curves-or-drape, push-or-pull-a-face
---

Use **Loft Surface** to join two outlines at different heights with a surface, as a tapered pier or a transition between a square and a smaller square. This example lofts a 4 m by 3 m rectangle on the ground to a smaller 3D polygon 3 m up.

## Steps

1. Click the tool sets button in the top bar, and choose **3D Modeling › 3D Polygon**. Click the **Tool preferences** button in the bar at the foot of the window, beside the tool's name. Type `3000` in **Elevation**, and click **OK**. Corners clicked in the plan now lie 3000 mm above the layer.
2. Click four corners of a smaller square in the plan, and then the first corner again to close it. Its corners are about 1 m and 3 m from the left and 0.5 m and 2.5 m from the bottom.
3. Click the **Rectangle** tool in the top bar, and drag a rectangle about 4 m by 3 m, around the 3D polygon. This is the lower section, on the ground.
4. Click the tool sets button, and choose **3D Modeling › Loft Surface**. The 3D view opens.
5. Click the edge of the rectangle on the ground. Its edge turns orange and the bar says **Click the next cross section**.
6. Click an edge of the 3D polygon above it. The bar says **2 cross sections**, and both are orange.

7. Press <kbd>Enter</kbd> to open the **Loft Creation** dialog. Set both **% start** fields to `0`, so each curve starts at its first corner. Leave **Create Solid** and **Keep Curves** ticked, and click **Create**.

   ![The Loft Creation dialog with both % start fields at 0](img/loft-a-surface-through-sections-1.webp)
8. Click **Select** in the top bar. The two sections are joined by a surface, narrowing from the rectangle to the square.

   ![The lofted surface, a tapering box that narrows from the lower rectangle to the upper square](img/loft-a-surface-through-sections-2.webp)

## Tips

- A click on a section also sets where it starts. If the two starts are not at matching corners, the surface twists. Set both **% start** fields to `0` to start each curve at its first corner.

## Limits

- Rodeo has no NURBS curves. The sections stay as polygons, and the loft is a mesh of flat faces.
- The curves to pick are 3D polygons on any layer, and 2D shapes on the active layer only.
