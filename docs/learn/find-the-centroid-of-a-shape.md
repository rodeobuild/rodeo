---
title: Find the centroid of a shape
summary: Find the centre of area of a closed 2D shape, and place a locus there, with its X and Y in millimetres.
kind: mini
area: detailing-machine
level: beginner
time: 1 min
menu: Tools › Machine Design › Centroid…
tool: Select
keywords: centroid, centre of area, centre of gravity of a shape, locus, section properties, centroid of a polygon
related: draw-a-regular-polygon, draw-an-extruded-polygon, find-the-volume-of-a-solid
---

The centroid of a flat shape is its centre of area. **Centroid…** finds it for one closed 2D shape, and can place a locus there so you can see it on the drawing.

## Steps

1. Choose the **Select** tool, and drag a box round the shape so it is the only thing selected. The shape must be closed.
2. Choose **Tools › Machine Design › Centroid…**. The dialog gives the centroid's **X** and **Y**, in millimetres.
3. Tick **Place locus at centroid** and click **OK**.

   ![The Centroid dialog for an L-shaped plate: X 2200 mm, Y 1100 mm, and Place locus at centroid ticked](img/find-the-centroid-of-a-shape-1.webp)

4. Press <kbd>Esc</kbd>. A small cross marks the centroid on the drawing.

   ![An L-shaped plate with a small cross at its centroid, in the notch of the L](img/find-the-centroid-of-a-shape-2.webp)

## Tips

- The command is greyed out unless exactly one closed 2D shape is selected.
- A centroid can lie outside the shape, as this one does: the L's centre of area falls in its notch.
