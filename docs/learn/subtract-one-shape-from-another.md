---
title: Subtract one closed shape from another
summary: Cut a closed shape out of another with Modify › Surfaces › Clip Surface, so the top shape takes its outline off the one under it.
kind: how-to
area: editing
level: intermediate
time: 3 min
menu: Modify › Surfaces › Clip Surface
keywords: subtract shape, cut out shape, clip surface, boolean subtract, cut hole, take away shape, cut away overlap
related: combine-two-closed-shapes-into-one, make-a-shape-from-enclosing-lines
---

Use **Clip Surface** to take one closed shape away from another, such as a notch cut into a room's outline or a hole cut for a stair. The top-most shape you select does the cutting: every other selected closed shape loses the part that the top one covers.

## Steps

1. Click the shape to be cut, the blue rectangle. Hold <kbd>Shift</kbd> and click the shape that does the cutting, the orange rectangle, which overlaps the blue one's right edge. The orange one is on top, because it was drawn last.

2. Choose **Modify › Surfaces › Clip Surface**.

   ![The Surfaces submenu with Clip Surface marked 1](img/subtract-one-shape-from-another-1.webp)

3. The blue shape is cut. The orange rectangle is still there, so you can see where the cut was. Click the orange rectangle and press <kbd>Delete</kbd> to remove it.

4. The result is the blue shape with a notch cut out of its right edge.

   ![The blue rectangle with a rectangular notch cut out of its right side](img/subtract-one-shape-from-another-2.webp)

## Tips

- Only the top-most shape cuts. To cut with a different shape, move it to the top first with **Modify › Send to Front**.
- A shape that lies wholly inside another makes a hole in it. The hole is joined to the outline inside the shape, and that join is not drawn. The cutting shape stays where it was, so move or delete it to see the hole.
- To join two shapes into one instead, use [Combine two closed shapes into one](combine-two-closed-shapes-into-one.md).
