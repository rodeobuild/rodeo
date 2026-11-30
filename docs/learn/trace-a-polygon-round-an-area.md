---
title: Trace a polygon round an enclosed area
summary: Click inside a space that lines enclose, and the Polygon tool draws its outline as a closed shape with no need to click each corner.
kind: how-to
area: drawing
level: beginner
time: 3 min
tool: Polygon (Basic)
keywords: trace area, inner boundary, polygon from outline, closed shape from lines, room outline, trace room, fill enclosed space
related: draw-a-polygon-by-its-corners, make-rooms-from-closed-shapes, fill-a-shape-with-a-colour
---

Use **Inner Boundary** when lines already enclose a space and you want a closed polygon of exactly that space. You click once inside it, and Rodeo follows the lines round to their corners. It is quicker than clicking each corner, and the corners land exactly where the lines meet.

## Steps

1. Draw a closed outline. This example uses a rectangle, then a line from one corner to the opposite one, which splits it into two triangles.

2. Choose **Polygon** (key <kbd>P</kbd>). The mode bar lists **Vertices**, **Inner Boundary** and **Outer Boundary**.

3. Press <kbd>2</kbd> for **Inner Boundary**. The mode bar marks it, and the hint reads "Click inside an area the active layer's objects enclose".

   ![The Polygon mode bar with Inner Boundary marked](img/trace-a-polygon-round-an-area-1.webp)

4. Rest the pointer inside one of the triangles. The area under the pointer is shaded, so you can see what the click will take.

5. Click inside the triangle. A polygon is drawn round its edges and is selected. Its corners are the places where the lines meet.

6. To see the new polygon, give it a colour. Click the **Attributes** tab, choose **Solid** from **Fill style**, then pick a **Fill colour**. See [Fill a shape with a solid colour](fill-a-shape-with-a-colour.md).

   ![The upper triangle filled orange, traced from the lines of the rectangle](img/trace-a-polygon-round-an-area-2.webp)

## Tips

- If the click is outside every enclosed space, the screen says "No outline on the active layer encloses that point." Check that the lines meet at their ends. A gap stops the area closing.
- Only the **active layer**'s visible objects make the boundary. Lines on another layer do not count.
- **Outer Boundary** (key <kbd>3</kbd>) does the opposite: a click makes a polygon of the outside of the outlines round them.
- Press <kbd>1</kbd> to go back to **Vertices**, to click each corner yourself. See [Draw a polygon by its corners](draw-a-polygon-by-its-corners.md).
