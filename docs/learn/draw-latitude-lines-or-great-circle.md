---
title: Draw lines of latitude and longitude on the plan
summary: Drag a rectangle with the Graticule tool to draw a grid of latitude and longitude lines across a georeferenced drawing.
kind: mini
area: site
level: intermediate
time: 2 min
tool: Graticule
keywords: graticule, latitude lines, longitude lines, lat long grid, geographic grid, meridian, parallel, georeferenced
related: georeference-a-drawing, move-to-a-geographic-position
---

The Graticule tool draws a grid of lines of latitude and longitude over an area of a georeferenced drawing. Use it to show where the drawing sits on the Earth, beside the plan.

## Steps

1. Georeference the drawing first, as in [Place a drawing on the Earth](georeference-a-drawing.md).
2. Click **Tool sets**, choose **GIS**, and click **Graticule**. The Mode bar shows **Rectangle** and **Vertex**.
3. Click **Tool preferences** in the Mode bar. Keep **Grid starts at, and spacing, in** on **Geodesic coordinates**, and set **Start Latitude** to `52.2052`, **Start Longitude** to `0.1215`, **Latitude Spacing** to `0.0002` and **Longitude Spacing** to `0.0002`, all in degrees. Set **Label Precision** to `4`, and click **OK**.

   ![The Graticule Preferences dialog with the start latitude and longitude and the spacings in degrees](img/draw-latitude-lines-or-great-circle-1.webp)

4. Drag from the top left corner of the area to its bottom right corner. The grid is drawn inside the rectangle, with one line for each spacing.

   ![A grid of horizontal and vertical lines across the drawing, with the compass ring of the view control showing north](img/draw-latitude-lines-or-great-circle-2.webp)

## Tips

- The spacing is in degrees for geodesic coordinates. Choose **Cartesian coordinates** instead to space the lines in millimetres, from **Start X** and **Start Y**.
