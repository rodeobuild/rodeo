---
title: Turn outlines into pipe runs
summary: Turn a drawn polygon or polyline into a piping run in its place, with its size and material set in one dialog.
kind: how-to
area: mep
level: beginner
time: 2 min
menu: AEC › MEP › Create Piping Runs…
tool: Rectangle (Basic)
keywords: pipe run from outline, conduit from polyline, piping run from shape, convert outline to pipe, create piping runs, conduit route
related: draw-a-pipe-run-with-its-fittings, convert-shapes-to-editable-polylines
---

**Create Piping Runs** replaces each selected polygon or polyline with a piping run on the same path. Use it when a route is already drawn as a shape and you want the conduit along it, with its length and fittings worked out.

## Steps

1. Draw a rectangle with the **Rectangle** tool: drag from one corner to the opposite one. The picture uses one 4000 by 3000 mm.
2. Click **Select** in the top bar, then click the rectangle's edge to select it.
3. Choose **Modify › Convert › Convert to Polygons**. The rectangle becomes a polygon, because **Create Piping Runs** works only on polygons and polylines.
4. Click the polygon's edge to select it again, then choose **AEC › MEP › Create Piping Runs…**.

   ![The AEC menu with MEP open and Create Piping Runs picked out](img/turn-outlines-into-pipe-runs-1.webp)

5. In the dialog, set the **Conduit Size** and **Material**, then click **OK**. The outline is replaced by a piping run along the same path, tagged with its size.

   ![The rectangle replaced by a piping run tagged 25.4 mm EMT](img/turn-outlines-into-pipe-runs-2.webp)

## Tips

- With several polygons or polylines selected, each becomes its own run, and a notice gives the total length and fittings.
- The menu item is greyed out, with the note "Select polygons or polylines first", while a rectangle is selected.

## Limits

- The original outline is deleted when the runs are made, so draw a copy first if you want to keep it.
- The figures are worked out once. Reshaping the run later does not update them.
