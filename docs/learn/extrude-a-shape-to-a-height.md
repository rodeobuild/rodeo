---
title: Extrude a shape to a height
summary: Turn a closed rectangle or other shape into a solid of the height you type, and see it in the 3D view.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Model › Extrude…
tool: Rectangle (Basic)
keywords: extrude, extrusion, height, solid, push up, 3D shape, make a wall
related: draw-a-box-as-an-extruded-rectangle, join-two-solids-into-one, cut-a-hole-in-a-solid
---

Extrude gives a flat closed shape a height, so it becomes a solid you can see in 3D. Use it for a room's floor plan, a slab, or a column.

## Steps

1. Choose the **Rectangle** tool and drag in the plan to draw a closed rectangle. The rectangle you have just drawn stays selected. For another shape, select it with the Select tool.

2. Choose **Model › Extrude…**.

   ![The Model menu with Extrude picked out](img/extrude-a-shape-to-a-height-1.webp)

3. In **Extrusion**, type the height in millimetres, for example **3000**. Click **Extrude**.

   ![The Create Extrude dialog with 3000 typed in Extrusion](img/extrude-a-shape-to-a-height-2.webp)

4. Choose **View › 3D View** to see the solid.

   ![The extruded rectangle in the 3D view](img/extrude-a-shape-to-a-height-3.webp)

## Tips

- The dialog remembers the last height you typed, so the next extrude starts with it.
- Extrude works on closed shapes: rectangles, rounded rectangles, polygons, polylines, circles and ellipses. An open line will not extrude.
- To extrude several shapes to the same height, select them all first. Each one is extruded.

## Variations

- **Model › Tapered Extrude…** asks for a taper angle as well as a height, so the sides lean in.
- **Model › Multiple Extrude…** makes one solid through two or more shapes: the back shape at the bottom, the front one at the top, sloping between them. It is a loft, not stacked steps; for steps, extrude each shape to its own height.

## Limits

- Object Info shows an extrude's footprint and its bottom. It does not show or set the height today.
