---
title: 2D shapes and 3D solids: how they relate
summary: Understand why a flat shape in the plan becomes a solid in the 3D view only after you extrude it, and what a solid is made of.
kind: concept
area: 3d-modelling
level: beginner
time: 3 min
menu: Model › Extrude…
keywords: 2D shape, 3D solid, extrude, plan and 3D, flat shape, solid, height, difference between 2D and 3D
related: extrude-a-shape-to-a-height, cut-a-hole-in-a-solid, make-a-2d-drawing-from-3d
---

Rodeo keeps two kinds of thing in a drawing. A **2D shape** is flat: a rectangle, a circle or a polyline, drawn in the plan, with a width and a length and no height. A **3D solid** has a height as well, so it has a top, a bottom and sides, and it shows in the 3D view. You make a solid from a 2D shape by giving the shape a height. That is extruding.

## The plan shows 2D shapes

In the plan, every shape is flat. The picture has two rectangles: a large blue one and a smaller red one. Each has a width and a length. Neither has a height, so neither is a solid yet.

![Two flat rectangles in the plan, one blue and one red](img/two-d-shapes-and-3d-solids-1.webp)

## Extrude gives a shape a height

To turn a shape into a solid, select it and choose **Model › Extrude…**. Rodeo asks for the height in **Extrusion**, in millimetres. The picture below has both rectangles selected, with the menu open. Each selected shape is extruded to the height you type.

![The Model menu with Extrude picked out, and both rectangles selected](img/two-d-shapes-and-3d-solids-2.webp)

The solids are then the same footprints as the shapes, rising to the height. The shape you drew stays as the solid's footprint. In the 3D view, the blue block and the red block now stand up from the ground.

![The two extruded solids in the 3D view](img/two-d-shapes-and-3d-solids-3.webp)

## Which to use when

- Use a **2D shape** for anything you draw on the flat: a site boundary, a room outline, a dimension or a label.
- Use a **solid** for anything with a height that you want to see in the 3D view: a block, a slab, a column, or a room you will build upwards.
- Use a **section line** to slice a solid into a flat drawing. Model › Cut 2D Section asks you to click the line on the plan, so you do not draw it as a shape. See [Draw a 2D section through a 3D model](draw-a-2d-section-through-a-model.md).

## Tips

- Only closed shapes extrude: rectangles, rounded rectangles, polygons, polylines, circles and ellipses. An open line will not.
- Extruding does not remove the flat shape. The solid is made from it.
- A flat shape is not a solid in the 3D view. While a drawing tool is chosen, the 3D view shows 2D shapes on their layer as lines, but they have no faces until they are extruded.

## Limits

- Object Info shows an extrude's footprint and its bottom, but does not set its height yet. To change the height, undo with <kbd>⌘Z</kbd> and extrude again.
