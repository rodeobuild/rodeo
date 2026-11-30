---
title: Extrude a shape with sloped sides
summary: Extrude a rectangle or any shape into a solid whose sides lean in, with a height and a taper angle, using Model › Tapered Extrude.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Model › Tapered Extrude…
keywords: tapered extrude, sloped sides, taper, angled walls, batter, slanted extrude, frustum
related: extrude-a-shape-to-a-height, extrude-stacked-shapes-as-one, push-or-pull-a-face
---

Use Tapered Extrude for a solid whose sides slope, such as a plinth, a retaining wall or a chimney that narrows as it rises. It works like Extrude, with a second number for the angle.

## Steps

1. Draw a shape. This picture uses the **Rectangle** tool, dragged from one corner to the opposite corner.

2. Select the shape, or leave it selected from the drag. Choose **Model › Tapered Extrude…**.

   ![The Model menu with Tapered Extrude picked out](img/extrude-a-shape-with-sloped-sides-1.webp)

3. In the **Create Tapered Extrude** box, type the **Height (Z)** in mm, for example **3000**.

4. Type the **Taper Angle** in degrees, for example **15**. A positive angle leans the sides in as they rise. A negative one leans them out, and **0** extrudes straight up.

   ![The Create Tapered Extrude box with Height 3000 and Taper Angle 15](img/extrude-a-shape-with-sloped-sides-2.webp)

5. Click **OK**. Choose **View › 3D View** to see the solid.

   ![The rectangle extruded to 3000 mm with its sides sloping in, in the 3D view](img/extrude-a-shape-with-sloped-sides-3.webp)

## Tips

- The top is the shape moved in by the height times the tangent of the angle. A 3000 mm rise at 15° moves each side in by about 800 mm.
- The result is a mesh, not an extrude you can edit. To try another taper, draw the shape again and run Tapered Extrude on it.

## Limits

- A taper that closes the shape up before the top is refused. Use a smaller angle, or a lower height.
