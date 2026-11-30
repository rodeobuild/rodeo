---
title: Keep only where two closed shapes overlap
summary: Make a new shape from just the area where two closed shapes overlap, with Modify › Surfaces › Intersect Surface.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Surfaces › Intersect Surface
keywords: intersect, overlap, common area, boolean intersect, shared area, where shapes overlap
related: subtract-one-shape-from-another, combine-two-closed-shapes-into-one
---

Use **Intersect Surface** when you need only the part of two shapes that lies inside both, such as the area two rooms share, or the overlap of a slab and a plot boundary. Rodeo makes the overlap as a new shape and leaves the two shapes you started with.

## Steps

1. Click the blue rectangle, then hold <kbd>Shift</kbd> and click the orange rectangle. Both are selected, and they overlap in a small square.

   ![The blue and orange rectangles overlapping, both selected](img/keep-only-where-shapes-overlap-1.webp)

2. Choose **Modify › Surfaces › Intersect Surface**. The menu opens with the command picked out.

   ![The Modify menu opened at Surfaces, with Intersect Surface marked 1](img/keep-only-where-shapes-overlap-2.webp)

3. Click **Intersect Surface**. The overlap is drawn as a new shape on top of the others. It takes the attributes of the shape on top, so it shows orange here.

   ![The blue and orange rectangles, with the shared area drawn as a new shape on top](img/keep-only-where-shapes-overlap-3.webp)

## Tips

- Only closed shapes work: rectangles, polygons, closed polylines, circles and ovals. Lines and open shapes are left alone.
- To cut one shape out of another instead, use **Modify › Surfaces › Clip Surface**, as in [Subtract one closed shape from another](subtract-one-shape-from-another.md).
- To join two shapes into one, use [Combine two closed shapes into one](combine-two-closed-shapes-into-one.md).
