---
title: Draw the walls of a room as elevations
summary: Draw a closed shape round a room and place its four walls on a sheet as north, east, south and west elevations at one scale.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Create Interior Elevation Viewport…
keywords: interior elevation, room elevation, wall elevations, elevation viewport, four elevations, north east south west, room walls, interior view
related: cut-section-through-3d-model, draw-front-top-side-views-on-sheet, lay-out-a-sheet-with-viewports, put-plan-viewport-on-sheet
---

An interior elevation shows the walls of a room as you would see them standing in it, one wall at a time. Rodeo draws one elevation for each way you look: North, East, South and West. Use it to show what a room's walls look like with their doors, cupboards and windows as they are in the model.

## Steps

1. You need a room. This one has four walls, each a thin rectangle extruded 2700 mm high (the pictures start with them drawn). To make them, draw each wall with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `2700` under **Extrusion**, and click **Extrude**.

2. Draw a closed shape round the room. Choose **Rectangle** from the top bar, and drag from a point outside the room's outer corner to the opposite corner, round the walls. The shape is a closed rectangle on the design layer.

3. Click **Select** in the top bar, then click the edge of the rectangle you drew, so that it is the only thing selected.

4. Choose **View › Create Interior Elevation Viewport…**.

   ![The View menu with Create Interior Elevation Viewport picked out](img/draw-walls-of-room-as-elevations-1.webp)

5. Leave **Create on Layer** on **New Sheet Layer**. The four looks are ticked, **North**, **East**, **South** and **West**, each with its number and title. Type `50` under **Scale 1:**, and click **OK**.

   ![The Create Interior Elevation Viewports dialog with the four looks ticked and Scale 1: set to 50](img/draw-walls-of-room-as-elevations-2.webp)

6. Rodeo makes a sheet layer and draws each elevation on it, with a number, its title and a scale label under it. Each one runs from wall to wall, across the room and up from floor to ceiling.

   ![The four elevations on the sheet, labelled North Elevation, East Elevation, South Elevation and West Elevation](img/draw-walls-of-room-as-elevations-3.webp)

## Tips

- After you change the room, select the viewports and choose **View › Update Selected Viewports** to draw them again.

## Limits

- The elevations are drawn as the model is when you make them, until you update them. They are not linked to the shape or to a marker.
- Nothing updates on its own before you print or export.
- Nothing Rodeo writes here has been opened in Vectorworks.
