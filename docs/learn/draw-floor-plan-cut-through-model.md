---
title: Draw a floor plan cut through a model
summary: Cut the 3D model level at a height you choose and place the plan it makes on a sheet, with the parts below the cut drawn in thin lines.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Create Horizontal Section Viewport…
keywords: floor plan, horizontal section, plan cut, cut plane, cut at height, plan from a model, sheet plan, level plan
related: cut-section-through-3d-model, put-plan-viewport-on-sheet, draw-a-2d-section-through-a-model, redraw-sections-after-model-changes
---

A floor plan drawn from a 3D model shows the model as it is cut at one height: the walls and objects the cut passes through are filled, and anything below it is drawn in thin lines. Use it to put a level plan on a sheet without drawing the walls twice.

## Steps

1. You need a model. This one is three rectangles on the design layer, each extruded 3000 mm high (the pictures start with them drawn). To make them, draw each with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**.

2. Choose **View › Create Horizontal Section Viewport…**.

   ![The View menu with Create Horizontal Section Viewport picked out](img/draw-floor-plan-cut-through-model-1.webp)

3. Leave **Create on Layer** on **New Sheet Layer**. Type `Floor plan` under **Drawing Title** and `50` under **Scale 1:**. Leave **Cut Plane** at 1200 mm, which is above the active design layer, so the cut passes through the walls at about waist height.

   ![The Create Horizontal Section Viewport dialog with Cut Plane 1200 mm, Scale 1: 50 and the drawing title Floor plan](img/draw-floor-plan-cut-through-model-2.webp)

4. Click **OK**. Rodeo makes a sheet layer and draws the plan on it. Each block the cut passes through is filled in its own colour, and its label sits under it at the scale you typed.

   ![The floor plan on the sheet layer: three filled blocks as the cut sees them, with the label Floor plan and Scale 1:50 below](img/draw-floor-plan-cut-through-model-3.webp)

## Tips

- Change **Cut Plane** to cut at another height.
- To change the model and draw the plan again, select the viewport and choose **View › Update Selected Viewports**. The plan is drawn as the model is when you make it.
- For a cut along a line rather than at a height, see Cut a section through a 3D model onto a sheet.

## Limits

- Nothing above the cut plane is drawn. The height is measured from the active layer only.
- The cut is drawn as the model is then, until you update it. Nothing updates on its own before you print or export.
- 2D objects are not cut.
- Nothing Rodeo writes here has been opened in Vectorworks.
