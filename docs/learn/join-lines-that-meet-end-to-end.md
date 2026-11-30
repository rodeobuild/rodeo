---
title: Join lines that meet end to end
summary: Turn lines that meet end to end into one polyline, so the chain selects, moves and edits as a single object, with Modify › Compose.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Modify › Compose
keywords: join lines, compose lines, lines into polyline, connect lines, merge lines, one object from lines, polyline from lines
related: join-two-lines-without-trimming, convert-shapes-to-editable-polylines, make-a-shape-from-enclosing-lines
---

Use **Compose** when several lines run end to end and should be one object, such as the outline of a wall or a path you want to move in one piece. Compose joins them into a polyline, which keeps every corner as a point you can edit.

## Steps

1. Drag a box round the three lines, starting on empty space, so that all of them are selected. Here, they run along three sides of a rectangle, each meeting the next at its end.

   ![The three connected lines, selected, with handles at each end](img/join-lines-that-meet-end-to-end-1.webp)

2. Choose **Modify › Compose**.

3. Click one of the lines. It is now a single **Polyline**, and the Object Info palette reads **Vertex 1 of 4** under **Geometry**. Four points, one at each end and corner, make up the chain.

   ![The Object Info palette showing Polyline, with Vertex 1 of 4 under Geometry](img/join-lines-that-meet-end-to-end-2.webp)

## Tips

- Compose joins lines, polylines and arcs that meet end to end. If the chain closes on itself, the result is a polygon.
- Lines that do not quite meet are not joined. To extend them so they do meet, use **Join** or **Join (No Trim)** under **Modify › Join**.
- To break the polyline back into its edges, use **Modify › Decompose**, which breaks shapes into their edges.
