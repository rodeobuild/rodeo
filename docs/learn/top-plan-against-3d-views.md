---
title: Top/Plan and 3D views: when to use which
summary: Understand the plan view and the 3D view, what each one shows, and when to draw in one or check in the other.
kind: concept
area: 3d-modelling
level: beginner
time: 3 min
menu: View › Standard Views › Top/Plan
keywords: plan view, 3D view, top view, 2D or 3D, split view, which view, drawing views
related: open-the-3d-view, go-back-to-plan-from-3d, extrude-a-shape-to-a-height
---

Rodeo has two ways to look at the same drawing. The plan is the flat view from above, where you draw. The 3D view is a shaded model of the solids, where you check the shape. Both show the same objects, so changing one changes the other.

## Steps

1. Draw a rectangle, extrude it to **3000** mm, and choose **View › Fit to Window**. In the plan, the solid is only a rectangle. The plan has no height.

   ![The box in the plan, a rectangle seen from above](img/top-plan-against-3d-views-1.webp)

2. Choose **View › 3D View**. The same box now has its height and its faces, shaded.

   ![The same box in the 3D view](img/top-plan-against-3d-views-2.webp)

3. Click **Split** in the top bar to show the plan and the 3D view side by side.

   ![The plan and the 3D view in two panes](img/top-plan-against-3d-views-3.webp)

## When to use which

- **Plan** when you draw and place things: walls, rectangles, extrudes, dimensions and text. You draw on the ground, at the layer's elevation.
- **3D view** when you check a shape, orbit it, or look at how solids sit together. Use it before and after you use Add Solids, Subtract Solids or Push/Pull.
- **Split** when you want both at once: draw in the plan on the left, watch the model on the right.

## Tips

- The 3D view shows only solids. A flat rectangle in the plan shows as nothing in 3D until it has height.
- Draw in the plan even when you are looking at the 3D view, unless the tool you need works in 3D, such as Push/Pull.
