---
title: Snap a line tangent to a curve
summary: Draw a line from a point so it just touches a circle or arc, by letting the pointer snap to the tangent point.
kind: how-to
area: drawing
level: intermediate
time: 2 min
tool: Line (Basic)
keywords: tangent, tangent line, touch a circle, line touching arc, tangent snap, perpendicular, circle tangent, snap to curve
related: snap-to-points-on-objects, draw-a-straight-line, draw-a-circle-from-its-centre
---

A tangent line touches a circle or arc at one point and does not cross it. When you draw a line from a point outside a circle, Rodeo finds the points where the line would just touch the circle and snaps to them, so you do not have to work out the angle.

## Steps

1. Draw a circle. This example's circle has its centre at the origin and a radius of 3000 mm. See [Draw a circle from its centre](draw-a-circle-from-its-centre.md).

2. Click **Line** in the top bar, then click a point outside the circle. This example uses the point 6000 mm across from the origin, on the same level as the centre.

3. Move the pointer to the edge of the circle, near the point 1500 mm across and 2598 mm up. The label **Tangent** appears beside the pointer, and the point snaps onto the circle. The data bar shows the length and angle of the line from your first point.

   ![A blue circle with the Tangent label at the point where the line from the right touches it](img/snap-a-line-tangent-to-a-curve-1.webp)

4. Click. The line ends at the tangent point. It touches the circle there and goes no further in.

   ![A line from a point on the right that just touches the edge of the blue circle](img/snap-a-line-tangent-to-a-curve-2.webp)

## Tips

- A point outside a circle has two tangent points, one on each side of the line from the centre to the point.
- The tangent snap works while a line, polyline, polygon, double line, dimension or measurement is drawn from a point. Start the line first, then move to the curve.
- With the point 6000 mm from the centre of a 3000 mm circle, the line is 5196 mm long. At the tangent point it meets the circle at right angles to the radius.
- Snapping to a point on the curve itself is covered in [Snap to points on objects](snap-to-points-on-objects.md).
