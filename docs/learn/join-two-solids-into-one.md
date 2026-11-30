---
title: Join two solids into one
summary: Add two or more solids into one solid with Model › Add Solids, so they become a single object.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Model › Add Solids
keywords: add solids, union, join solids, combine solids, merge boxes, one solid
related: extrude-a-shape-to-a-height, cut-a-hole-in-a-solid, draw-a-box-as-an-extruded-rectangle
---

Use Add Solids when two solids overlap or touch and you want them to be one solid, for example a wing added to a house.

## Steps

1. Draw a rectangle and extrude it to **3000** mm, as in [Extrude a shape to a height](extrude-a-shape-to-a-height.md). Choose **View › Fit to Window**.

2. Choose the **Rectangle** tool and draw a second rectangle that overlaps the first. Extrude it to **5000** mm.

3. Choose **Edit › Select All** (<kbd>⌘A</kbd>) to select both solids. If the layer has other objects in it, select only the two solids: click one, then <kbd>Shift</kbd>-click the other.

4. Choose **Model › Add Solids**.

   ![The Model menu with Add Solids picked out, and both solids selected](img/join-two-solids-into-one-1.webp)

5. Choose **View › 3D View** to see one solid where the two were.

   ![The two boxes joined into one solid in the 3D view](img/join-two-solids-into-one-2.webp)

## Tips

- Add Solids is greyed out with the reason **Select two or more solids first** until two solids are selected.
- Add Solids works on extrudes, multiple extrudes, sweeps, solids and meshes.
- To cut one solid out of another, use **Subtract Solids** instead. See [Cut a hole in a solid with another solid](cut-a-hole-in-a-solid.md).
