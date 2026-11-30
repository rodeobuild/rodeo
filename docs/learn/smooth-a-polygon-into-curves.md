---
title: Smooth a polygon into curves
summary: Turn a polygon's straight-sided corners into a smooth curve through its points with Modify › Poly Smoothing, and go back to corners when you want them.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Poly Smoothing › Cubic Spline Smoothing
keywords: smooth polygon, curve through points, spline, rounded polygon, smooth outline, poly smoothing, make curved
related: convert-shapes-to-editable-polylines, draw-a-curved-polyline
---

Use **Poly Smoothing** when a polygon should have a smooth outline rather than straight sides, such as a rough hand-placed site boundary or a soft plan shape. The polygon keeps its points, and the outline runs as a curve through them.

## Steps

1. Click the hexagon so that it is selected. It has six corners, and straight sides between them.

   ![The blue hexagon selected, its six corners shown with handles](img/smooth-a-polygon-into-curves-1.webp)

2. Choose **Modify › Poly Smoothing › Cubic Spline Smoothing**. The menu opens with the command picked out.

   ![The Modify menu opened at Poly Smoothing, with Cubic Spline Smoothing marked 1](img/smooth-a-polygon-into-curves-2.webp)

3. Click **Cubic Spline Smoothing**. The hexagon's sides become one smooth curve that passes through each of its six points.

   ![The hexagon now a smooth closed curve through the points where its corners were](img/smooth-a-polygon-into-curves-3.webp)

## Tips

- Poly Smoothing has other kinds: **No Smoothing** gives back straight corners. **Bezier Spline Smoothing** makes each point a control point rather than a point on the curve. **Arc Smoothing** makes each side an arc. **Radius Smoothing** rounds the corners with arcs of a set radius.
- The change is one undo step, so <kbd>⌘Z</kbd> brings the corners back.
- Only polygons and polylines are smoothed. Other shapes are left as they are.
- To see the corners again and move one, choose **No Smoothing**, then step through them in **Object Info**.
