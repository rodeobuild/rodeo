---
title: Turn a rectangle or arc into a polygon
summary: Convert a rectangle or an arc into a polygon, so you can move its corners or points one at a time, with Modify › Convert › Convert to Polygons.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Modify › Convert › Convert to Polygons
keywords: convert to polygon, rectangle to polygon, arc to polygon, polygon from arc, edit vertices, turn into polygon, change rectangle into polygon
related: convert-shapes-to-editable-polylines, reshape-by-dragging-vertices, draw-a-polygon-by-its-corners
---

Use **Convert to Polygons** when a rectangle or an arc needs to become a polygon, so its corners or points can be edited one at a time. A rectangle keeps its four corners. An arc becomes a polygon of short straight sides that follow the curve.

## Steps

1. Click the rectangle to select it.

2. Choose **Modify › Convert › Convert to Polygons**. The Convert submenu is open, with the command in its list. The rectangle now has four vertices, and its drawing looks the same.

   ![The Convert submenu open, with Convert to Polygons marked 1](img/convert-rectangles-to-polygons-1.webp)

3. Drag a box round the arc, starting on empty space, so that only the arc is selected. Then choose **Modify › Convert › Convert to Polygons** again. The arc is now a polygon. The Object Info palette reads **Polygon**, with **Vertex 1 of 49** under **Geometry**, and **Closed** is not ticked, since an arc is open.

   ![The Object Info palette showing Polygon, Vertex 1 of 49 and Closed unticked](img/convert-rectangles-to-polygons-2.webp)

## Tips

- The rectangle, once converted, reads **Polygon** with four vertices, and **Closed** ticked. Its drawing looks the same.
- **Convert Copy to Polygons**, in the same list, leaves the original and converts a copy.
- An arc with many short sides looks like the same curve. Use **Arc into Segments…** under **Modify › Drafting Aids** when you want to keep the arc and split it into straight pieces instead.
- To change points one at a time, use the **Reshape** tool or the vertex controls in Object Info. See [Reshape a line or shape by its vertices](reshape-by-dragging-vertices.md).
