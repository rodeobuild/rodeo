---
title: Turn a shape into the lines of its outline
summary: Turn a rectangle, arc or polygon into the separate lines of its outline, with Modify › Convert › Convert to Lines.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Convert › Convert to Lines
keywords: convert to lines, outline to lines, explode shape, rectangle to lines, shape to lines, break shape into lines
related: convert-rectangles-to-polygons, convert-shapes-to-editable-polylines, split-an-object-in-two
---

Use **Convert to Lines** when you want a shape's outline as ordinary lines, one for each side, so each one can be moved, trimmed or deleted on its own. The shape itself goes: what is left is only the lines.

## Steps

1. Click the shape to select it. Here, the yellow rectangle.

2. Choose **Modify › Convert › Convert to Lines**. The Convert submenu is open, with the command marked 1.

   ![The Convert submenu open, with Convert to Lines marked 1](img/turn-a-shape-into-its-outline-lines-1.webp)

3. Choose the **Select** tool, then drag a box round the lines, starting on empty space. The Object Info palette reads **4 objects** and **4 × Line**.

   ![The Object Info palette reading 4 objects and 4 × Line](img/turn-a-shape-into-its-outline-lines-2.webp)

4. The four lines are drawn in the shape's outline colour. The yellow fill is gone, because a line has no fill. The blue rectangle beside it is not changed.

   ![The yellow rectangle now four lines, selected, with the blue rectangle beside it unchanged](img/turn-a-shape-into-its-outline-lines-3.webp)

## Tips

- **Convert Copy to Lines**, in the same list, leaves the shape and makes the lines from a copy of it.
- To turn the outline into one editable shape again, select the lines and use **Modify › Compose**, which joins lines that meet end to end.
- To keep the fill as well, first use **Convert to Polygons** or **Convert to Polylines**, which keep the shape as one object. See [Turn a rectangle or arc into a polygon](convert-rectangles-to-polygons.md) and [Turn shapes into editable polylines](convert-shapes-to-editable-polylines.md).

## Limits

- Arcs and circles become a run of short straight lines that follow the curve, not true arcs.
