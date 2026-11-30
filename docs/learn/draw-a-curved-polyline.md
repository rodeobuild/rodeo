---
title: Draw a curved polyline by its vertex types
summary: Draw a polyline that bends through a point, or towards one, by choosing each vertex's kind with the number keys.
kind: how-to
area: drawing
level: intermediate
time: 3 min
tool: Polyline (Basic)
keywords: curved polyline, bezier, spline, curve through points, vertex type, smooth line, control point
related: draw-a-polyline-through-points, draw-a-straight-line
---

A polyline is a line through points you click. Each point, or vertex, can be a plain corner, or it can make the line curve. You choose the kind of the next vertex before you click it, so one polyline can mix corners with curves.

## Steps

1. Press <kbd>Y</kbd> to pick the **Polyline** tool. The mode bar shows the vertex kinds: **Corner**, **Bezier**, **Cubic**, **Arc** and **Point on Arc**. Press <kbd>1</kbd> to <kbd>5</kbd> to choose one.

   ![The Polyline mode bar with Bezier and Cubic marked](img/draw-a-curved-polyline-1.webp)

2. Click the start of the line. A corner is the default, so you need not press a key.

3. Press <kbd>3</kbd> for **Cubic**, then click the point the curve must pass through.

4. Press <kbd>1</kbd> for **Corner**, then click the end of the first line. Press <kbd>Enter</kbd> to finish it. The curve runs through the point you clicked in step 3.

5. Click the start of a second line, above the first. Press <kbd>2</kbd> for **Bezier**, click a control point well above the line, press <kbd>1</kbd> for **Corner**, and click the end of the line. Press <kbd>Enter</kbd>.

   ![Two polylines: the lower one passes through its middle point, the upper one bends towards a point above it without reaching it](img/draw-a-curved-polyline-2.webp)

## Tips

- A **Cubic** point is one the curve passes through. A **Bezier** point is a control point: the curve bends towards it but does not reach it, as the upper line shows.
- The kind applies to the vertex you click next. **Object Info** shows a finished polyline's vertices one at a time, under **Geometry**, with each vertex's **X** and **Y**.
- Press <kbd>Enter</kbd> to end a polyline.

## Limits

- **Arc** and **Point on Arc** vertices are not covered here. The reference in the [user guide](../guide/drawing.md#polyline) describes them.
