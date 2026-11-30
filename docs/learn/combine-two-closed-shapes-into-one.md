---
title: Combine two closed shapes into one
summary: Join two overlapping rectangles or polygons into one shape with a single outline, using Modify › Surfaces › Add Surface.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Surfaces › Add Surface
keywords: combine shapes, merge shapes, union, add surface, one shape, join rectangles, merge polygons
related: subtract-one-shape-from-another, keep-only-where-shapes-overlap
---

Use **Add Surface** when two closed shapes overlap and you want one shape with the outline of both, for example a room made of two rectangles that should be drawn and edited as one piece. The two originals are replaced by the new shape.

## Steps

1. Click the first shape, then hold <kbd>Shift</kbd> and click the second. Both are selected, with handles on each.

   ![An orange rectangle and a teal rectangle that overlap, both selected with blue handles](img/combine-two-closed-shapes-into-one-1.webp)

2. Choose **Modify › Surfaces › Add Surface**.

   ![The Modify menu with Surfaces open and Add Surface marked 1](img/combine-two-closed-shapes-into-one-2.webp)

3. The two shapes become one. Its outline goes round both, and the part where they overlapped is inside it, with no line across.

   ![One orange shape, a stepped outline made from the two rectangles](img/combine-two-closed-shapes-into-one-3.webp)

It is now one object, so moving it, copying it or changing its colour changes the whole shape at once, not each half separately.

## Tips

- Add Surface works on closed shapes: rectangles, polygons, closed polylines, circles and ellipses.
- To make a shape from lines that enclose an area, use **Combine into Surface** instead.
