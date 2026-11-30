---
title: Turn an arc into straight segments
summary: Split an arc, circle or oval into a set number of straight segments of equal length, keeping the arc, with Modify › Drafting Aids › Arc into Segments….
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Drafting Aids › Arc into Segments…
keywords: arc into segments, arc to straight lines, divide arc, arc to polygon, curve to segments, approximate arc, circle into segments
related: convert-rectangles-to-polygons, divide-an-arc-or-rectangle-evenly, draw-an-arc-by-its-radius
---

Use **Arc into Segments…** when you need an arc split into straight pieces of equal length, for example to fabricate a curve from flat sections, while keeping the arc itself in the drawing. Unlike **Convert to Polygons**, the arc is left as it was.

## Steps

1. Click the arc to select it.

2. Choose **Modify › Drafting Aids › Arc into Segments…**. The Drafting Aids submenu is open, with the command marked 1.

   ![The Drafting Aids submenu open, with Arc into Segments marked 1](img/turn-an-arc-into-straight-segments-1.webp)

3. In the Arc into Segments dialog, leave **Number of segments** ticked, and type how many pieces you want in **Segments**. Here, 6. **Draw a polygon** is ticked, so the pieces join as one closed shape.

   ![The Arc into Segments dialog with Segments set to 6, marked 2, and Segment marked 3](img/turn-an-arc-into-straight-segments-2.webp)

4. Click **Segment**. The arc stays, and a polygon of six straight sides is drawn over it, in the arc's class and attributes. Its corners sit on the arc.

   ![The arc with the straight segments drawn along it](img/turn-an-arc-into-straight-segments-3.webp)

## Tips

- Tick **Segment length** instead to set the length of each piece, in millimetres. **Longest segment** is the longest piece allowed.
- Tick **Draw lines** to get a separate line for each segment, not one polygon.
- Each segment is a straight chord, so the shape sits just inside the arc. More segments follow the curve more closely.

## Limits

- It works on the selected arcs, circles and ovals, and draws each again as straight segments. It does not change the arc itself.
