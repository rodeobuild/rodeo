---
title: Make a shape from lines that enclose an area
summary: Select loose lines that enclose an area and make one closed polygon of the area they enclose, keeping the lines.
kind: how-to
area: editing
level: intermediate
time: 3 min
menu: Modify › Combine into Surface
keywords: enclosing lines, make shape from lines, close outline, lines to polygon, area from lines, combine into surface
related: combine-two-closed-shapes-into-one, join-lines-that-meet-end-to-end, convert-shapes-to-editable-polylines
---

Plans often come in as loose lines: four walls drawn as separate strokes, or an outline whose ends overshoot the corners. **Combine into Surface** makes a closed polygon of the area those lines enclose, so you can fill it, measure it or use it as a boundary. It finds where the lines cross, so the ends do not have to meet exactly.

## Steps

1. Select the lines. Here, four lines form a rectangle with their ends overshooting the corners. Drag a box from the top right of the lines to the bottom left, so that it touches all four.

2. Choose **Modify › Combine into Surface**.

   ![The Modify menu with Combine into Surface marked 1](img/make-a-shape-from-enclosing-lines-1.webp)

3. A polygon is added along the area inside the lines. The lines stay where they were. In the picture the new polygon is selected, so its outline shows.

   ![The four lines and the new polygon selected inside them](img/make-a-shape-from-enclosing-lines-2.webp)

4. Look at **Object Info** for the new shape. It reads **Polygon**, and **Closed** is ticked.

   ![The Object Info palette showing a Polygon with Closed ticked](img/make-a-shape-from-enclosing-lines-3.webp)

## Tips

- The lines are kept. Delete them if you want only the polygon.
- To join two closed shapes into one, use [Combine two closed shapes into one](combine-two-closed-shapes-into-one.md) instead.
