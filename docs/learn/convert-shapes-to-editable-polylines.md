---
title: Turn shapes into editable polylines
summary: Convert a circle or rectangle into a polyline, so each corner and curve point can be selected and moved, with Modify › Convert › Convert to Polylines.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Convert › Convert to Polylines
keywords: convert to polyline, editable polyline, circle to polyline, rectangle to polyline, edit vertices, polyline from shape, trace shape
related: convert-rectangles-to-polygons, reshape-by-dragging-vertices, draw-a-polyline-through-points
---

Use **Convert to Polylines** when a closed shape needs its own vertices, for example a rounded corner or a circle that has to be pulled out of shape at one point. The polyline traces the shape exactly, and each corner and curve becomes a point you can select and move.

## Steps

1. Click the rectangle to select it. Then hold <kbd>Shift</kbd> and click the circle, so that both are selected.

2. Choose **Modify › Convert › Convert to Polylines**. The Convert submenu is open, with the command marked 1.

   ![The Convert submenu open, with Convert to Polylines marked 1](img/convert-shapes-to-editable-polylines-1.webp)

3. Click the circle to select it on its own. The Object Info palette reads **Polyline**, with **Vertex 1 of 4** under **Geometry**. A circle becomes four arc vertices, one at each side of its square.

   ![The Object Info palette showing Polyline, Vertex 1 of 4, with Type and Radius beneath the vertex fields](img/convert-shapes-to-editable-polylines-2.webp)

## Tips

- Ellipses stay as they are, because a polyline's arcs cannot trace them.
- Move between a polyline's vertices with the arrows beside **Vertex** in Object Info, and type the **X** and **Y** of each one.
- For a shape with straight sides, the result is the same as a polygon with its corners. See [Turn a rectangle or arc into a polygon](convert-rectangles-to-polygons.md).
