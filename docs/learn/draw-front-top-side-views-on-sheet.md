---
title: Draw front, top, side and isometric views on a sheet
summary: Draw the front, top and side views of a 3D model, with an isometric, as a set of viewports at one scale on a sheet.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Create Multiple Viewports…
keywords: front view, top view, side view, elevation, isometric, orthographic views, multiple views, third angle, first angle, sheet views
related: lay-out-a-sheet-with-viewports, cut-section-through-3d-model, put-plan-viewport-on-sheet, draw-floor-plan-cut-through-model
---

When a building is drawn as a set of views, each one is the model seen straight on from one side, and the isometric shows it from above at an angle. Rodeo draws the views of the 3D model together, at one scale, on a sheet. Use it to get the standard set of views without drawing each one.

## Steps

1. You need a model. This one is three rectangles on the design layer, each extruded 3000 mm high (the pictures start with them drawn). To make them, draw each with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**.

2. Choose **View › Create Multiple Viewports…**.

   ![The View menu with Create Multiple Viewports picked out](img/draw-front-top-side-views-on-sheet-1.webp)

3. Under **Method**, leave **First angle projection**. This puts Top below Front and Left to the right of Front, the usual layout for metric drawings. Leave **Viewport Scale 1:** at 100.

4. Under **Views**, **Front**, **Top** and **Left** are ticked. Tick **Isometric**, which adds the isometric view at the bottom right.

   ![The Create Multiple Viewports dialog with First angle projection, Front, Top, Left and Isometric ticked](img/draw-front-top-side-views-on-sheet-2.webp)

5. Click **OK**. Rodeo makes a sheet layer, centred on the views, and draws each view as a viewport at the same scale. Front sits at the top left, Top below it, Left at the top right and the isometric at the bottom right.

   ![The four viewports on the sheet: Front top left, Top bottom left, Left top right and an isometric bottom right](img/draw-front-top-side-views-on-sheet-3.webp)

## Tips

- The views are drawn as the model is then. After you change the model, choose **View › Update All Viewports** to draw them again.

## Limits

- The views are hidden-line drawings. There are no viewport styles.
- They are drawn as the model is when you make them, until you update them. Nothing updates on its own before you print or export.
- Nothing Rodeo writes here has been opened in Vectorworks.
