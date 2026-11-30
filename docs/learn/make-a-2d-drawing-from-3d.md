---
title: Make a 2D drawing from a 3D model
summary: Draw a flat elevation or plan of selected 3D objects, seen from the 3D view's direction, beside them on the drawing.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Modify › Convert › Make 2D Drawing
keywords: make 2D, elevation, flat drawing, plan from 3D, front elevation, flatshot, drawing from model
related: draw-a-2d-section-through-a-model, extrude-a-shape-to-a-height, cut-a-hole-in-a-solid
---

Make 2D Drawing turns 3D objects into flat lines, as you would see them from one direction. Use it for an elevation of a building, or a plan drawn from a model. The direction is the one the 3D view is looking in, so you choose the view first.

## Steps

1. Select the 3D objects. The model in the pictures is a block extruded to 3000 mm, with a smaller solid inside it, extruded to 4500 mm so that it rises above the block. Choose **Edit › Select All** (<kbd>⌘A</kbd>).

2. Choose **View › 3D View**, then **View › Standard Views › Front**. The 3D view looks at the model from the front, and the flat drawing will be made from this direction.

   ![The model in the 3D view, seen from the front](img/make-a-2d-drawing-from-3d-1.webp)

3. Choose **Modify › Convert › Make 2D Drawing**.

   ![The Modify menu with Make 2D Drawing picked out](img/make-a-2d-drawing-from-3d-2.webp)

4. Choose **View › Standard Views › Top/Plan** to go back to the plan, then **View › Fit to Window**. The flat drawing is beside the selection, a quarter of its width away, with its bottoms level with the model's.

   ![The plan with the flat front elevation drawn to the right of the model's footprints](img/make-a-2d-drawing-from-3d-3.webp)

## Tips

- To get a plan rather than an elevation, choose the command with the plan on screen, not the 3D view. Rodeo then looks down from the top.
- The lines are in the class **Make2D-Visible**, with the edges you would see. Edges that something nearer hides are in **Make2D-Hidden**, and are dashed if the drawing has a dashed line type.
- The drawing is one group on the active design layer, and the whole command is one undo step, so <kbd>⌘Z</kbd> takes it away.

## Limits

- Only 3D objects on visible design layers can be drawn. Select them first: the command is greyed out with nothing selected.
- The drawing is lines only. It has no fills, so draw any colour you want on it afterwards.
