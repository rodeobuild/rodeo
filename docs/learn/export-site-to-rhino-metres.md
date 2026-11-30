---
title: Export a site model to Rhino so it stays editable
summary: Make a site model far from the drawing's origin, then export it to Rhino 3DM, which writes a site that far out in metres so Rhino can keep editing it.
kind: how-to
area: import-export
level: intermediate
time: 6 min
menu: File › Export › Export Rhino 3DM…
tool: Extruded Rectangle (3D Modeling)
keywords: site model rhino, export site rhino, rhino metres, rhino terrain, rhino 3dm site, rhino contours, rhino make2d site
related: export-rhino-3dm, make-a-ground-model-from-survey-points, export-sketchup-skp
---

Use this when a site model is going into Rhino and you want to keep editing it there. Rhino's advice is to model a site in metres, because its Make2D, booleans and intersections can leave out objects in a millimetre model kilometres across. **File › Export › Export Rhino 3DM…** writes a drawing that reaches more than 100 m from its origin, such as a site, in metres.

The example is a small site of 4 by 4 survey points at 5 m spacing, placed about 150 m from the origin.

## Steps

1. Choose **AEC › Survey Input › Grid Method Entry…**. Click the drawing about 150 m from the origin, where the axes cross. Zoom out with the scroll wheel to find the spot.

2. In **Point Entry Grid Setup**, type **4** in **Rows**, **4** in **Columns** and **5 m** in **Grid Spacing**. Click **OK**.

3. In **Enter Z Values**, type each point's height in its box, with its unit, such as `0.4 m`. Press <kbd>Tab</kbd> to move across. Click **Done**.

   ![The Enter Z Values table with a height typed in each of its 16 boxes](img/export-site-to-rhino-metres-1.webp)

4. Choose **AEC › Terrain › Site Model from Source Data…**. The points are still selected, so the model is made from them. In **Site Model Settings**, set **Minor Contour Interval** to `0.5 m` and click **OK**.

5. Choose **3D** in the top bar to see the ground as a surface.

   ![The site model in 3D, a surface of 16 points about 150 m from the origin](img/export-site-to-rhino-metres-2.webp)

6. Choose **File › Export › Export Rhino 3DM…**. A small window asks which **Version** to write, and keeps your last choice: click **OK** to accept the one shown, and the browser saves a file named after the drawing with the extension `.3dm`. Because the site is more than 100 m from the origin, the file is in metres.

   ![The Export submenu with Export Rhino 3DM picked out](img/export-site-to-rhino-metres-3.webp)

## What goes in the file

- The ground surface comes in as a mesh, and its contour lines come in as curves at their own heights, so Rhino's Make2D can draw them.

## Tips

- A site made near the origin is written in millimetres, as the drawing is. The metres come only from the distance.
- To learn more about site models, see [Make a ground model from survey points](make-a-ground-model-from-survey-points.md).

## Limits

- We have not opened the file in Rhino.
- The ground is a sloping surface, so it stays a mesh and Rhino draws its edges. The contour lines are the ones to use in a Make2D drawing.
