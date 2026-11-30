---
title: Move an object to a geographic position
summary: Type a latitude and longitude in Move Geographic to move the selected objects to that place on the Earth, once the drawing is georeferenced.
kind: how-to
area: site
level: intermediate
time: 3 min
menu: Modify › Move Geographic…
keywords: move geographic, move to latitude longitude, geographic position, coordinates, georeferenced, move object to location
related: georeference-a-drawing, move-a-drawing-to-its-real-position
---

Move Geographic moves the selected objects so that their middle lands on a latitude and longitude you type. Use it when a survey or a plan gives a position on the Earth for a building, a tree or a plot.

## Steps

1. Georeference the drawing first, with **File › Document Settings › Georeferencing…**, as in [Place a drawing on the Earth](georeference-a-drawing.md). Here the origin is set to latitude `52.2053` and longitude `0.1218`.
2. Select the objects to move. Click one, or drag a box round several.
3. Choose **Modify › Move Geographic…**. The **Move Geographic** dialog opens with **Move to location** chosen. Its **Latitude** and **Longitude** show where the selection's middle is now.

4. Type the new **Latitude** and **Longitude**, here `52.2100` and `0.1300`, and click **Move**.

   ![The Move Geographic dialog with the new latitude and longitude typed in](img/move-to-a-geographic-position-1.webp)

5. The selection moves to that place. Its **Object Info** shows its **X** and **Y** in millimetres from the drawing's origin, which have changed to match the new place.

   ![The Object Info palette for the rectangle, with its X and Y changed to large distances from the origin](img/move-to-a-geographic-position-2.webp)

## Tips

- To move by a distance instead, choose **Move relative**. Set the **Azimuth** and the **Distance** in mm. An azimuth of 0° is the drawing's Y axis, and 90° its X axis.
- The dialog reads the selection's middle as a latitude and longitude, so pick the objects before you open it.
