---
title: Remove extra vertices from a polygon
summary: Take the extra corner points out of a polygon that lie along a straight edge, with Modify › Drafting Aids › Simplify Polys….
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Drafting Aids › Simplify Polys…
keywords: simplify polygon, remove vertices, extra points, collinear points, reduce vertices, clean up polygon
related: reshape-by-dragging-vertices, type-exact-vertex-coordinates
---

A polygon traced from another drawing, or drawn with a click on every edge, often has corners that are not really corners: points in the middle of a straight side. They make the shape harder to edit and heavier to print. **Simplify Polys** takes them out and leaves the outline where it was.

## Steps

1. Click the polygon so that it is selected. This square has seven points: its four corners, and one extra point half way along each of the top, right and bottom edges. The small handles on every side are the same, so the extra points are not marked apart.

   ![The yellow square selected, its handles shown](img/remove-extra-vertices-from-a-polygon-1.webp)

2. Choose **Modify › Drafting Aids › Simplify Polys…**. The Simplify Polys dialog opens.

3. Leave **Maximum deviation** picked with **Deviation** at 0 mm. At 0, only points that lie exactly on a straight line between their neighbours are taken out. The outline does not move.

   ![The Simplify Polys dialog with Maximum deviation picked and Deviation at 0 mm](img/remove-extra-vertices-from-a-polygon-2.webp)

4. Click **Simplify**. The square keeps its four corners, and the three extra points are gone from its edges. Its outline has not moved.

   ![The yellow square with just its four corners, its edges straight](img/remove-extra-vertices-from-a-polygon-3.webp)

## Tips

- A deviation above 0 mm also takes out corners that are close to a straight line, and the outline may move by up to that distance. Check the result on the drawing before you keep it.
- **Minimum distance** takes out points that lie within that distance of a neighbour. At 0 it removes only points that sit exactly on top of each other.
- Start and end points and curved vertices stay as they are.
- To look at or move a single corner, step through the corners in **Object Info**, as in [Type exact coordinates for each corner](type-exact-vertex-coordinates.md).
