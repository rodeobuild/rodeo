---
title: Set smart points for drawing
summary: Set how long the pointer must rest on a snap point before Rodeo lines the cursor up with it.
kind: mini
area: drawing
level: beginner
time: 1 min
menu: Tools › Smart Point Settings…
keywords: smart points, smart guides, alignment, rest cursor, datum, snap lines, smart cursor
related: set-up-snapping-to-points-and-lines, draw-a-polygon-by-its-corners
---

Rest the pointer on a snap point for a moment and Rodeo acquires it as a smart point. Then the cursor lines up with it, horizontally or vertically, so you can place a point in line with one you have already drawn. Smart Point Settings sets how long the pointer must rest.

## Steps

1. Choose **Tools › Smart Point Settings…**.

2. In **Acquire smart point if mouse stops for**, type the number of seconds the pointer must rest, such as 0.5.

   ![The Smart Point Settings dialog with 0.5 typed in Acquire smart point if mouse stops for](img/set-smart-points-for-drawing-1.webp)

3. Click **OK**.

## Tips

- Turn on **Set datum if mouse stops** to make a longer rest set a datum as well. <kbd>G</kbd> over the drawing sets or releases a datum at any time.
- Turn on **Use datum offset** and type a distance to mark points that far from the datum along its extensions, for snapping.
- The Snapping palette's **Smart points** button also opens these settings when you right-click it.
