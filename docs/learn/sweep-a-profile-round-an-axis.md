---
title: Sweep a profile round an upright axis
summary: Turn a flat shape round an upright axis through its left edge to make a curved solid, such as a part of a cylinder, with a set arc angle.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Model › Sweep…
keywords: sweep, revolve, lathe, turn round, cylinder segment, arc angle, curved solid
related: extrude-a-shape-to-a-height, draw-a-cylinder
---

A sweep makes a solid by turning a flat shape round an upright axis. Use it for a curved part such as a wall that bends round a column, or a section of a cylinder. Rodeo turns each selected shape about the upright through its left edge.

## Steps

1. Draw the shape you want to turn, or select the shapes already on the layer. This example uses a rectangle 1000 mm wide and 2500 mm tall.

2. Choose **Edit › Select All** to select the shape.

3. Choose **Model › Sweep…**. The **Create Sweep** dialog opens.

   ![The Create Sweep dialog with Arc angle set to 270](img/sweep-a-profile-round-an-axis-1.webp)

4. Type 270 in **Arc angle**. This is the number of degrees the shape turns through. A full circle is 360.

5. Leave **Segment angle** at 5.625. It sets how finely the curve is cut into flat pieces: a smaller number gives a smoother curve.

6. Click **Sweep**.

7. Choose **View › 3D View** and then **View › Fit to Window** to see the result.

   ![The swept solid in the 3D view, a three-quarter turn of the rectangle](img/sweep-a-profile-round-an-axis-2.webp)

## Tips

- The turn is round the left edge of the shape, so draw the shape with its left edge on the axis you want.
- Enter 360 for **Arc angle** to turn the shape all the way round.

## Limits

- The sweep turns each shape about the upright only. It does not follow a curved path. For a profile that follows a path, see [Extrude a profile along a path](extrude-a-profile-along-a-path.md).
