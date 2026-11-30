---
title: Make a ground model from survey points
summary: Type the heights of survey points on a grid, then make a site model from them with contours in plan and a surface in 3D.
kind: how-to
area: site
level: intermediate
time: 5 min
menu: AEC › Terrain › Site Model from Source Data…
keywords: ground model, site model, survey points, spot heights, contours, topography, terrain, elevation
related: existing-and-proposed-ground-in-one-model, import-site-context-openstreetmap
---

A site model is the ground surface of a site, drawn from heights you have measured. Give it survey points with their elevations and Rodeo makes a surface through them: contours in plan, and a mesh you can see in 3D. This how-to types a grid of four by four points at 5 m spacing and makes a site model from them.

## Steps

1. Choose **AEC › Survey Input › Grid Method Entry…**. The Mode bar at the foot of the window says **The grid's upper left corner: click where it goes**. Click the drawing.
2. In **Point Entry Grid Setup**, type **4** in **Rows**, **4** in **Columns** and **5 m** in **Grid Spacing**. Leave **Insert** on **3D Loci**, and click **OK**.
3. In **Enter Z Values**, type each point's elevation in its box, with its unit such as `0.4 m`. Row 1 is at the top and column 1 at the left. Press <kbd>Tab</kbd> to move across, and click **Done**.

   ![The Enter Z Values table with an elevation typed in each of its 16 boxes](img/make-a-ground-model-from-survey-points-1.webp)

   The 16 points are placed as 3D loci and left selected.

4. Choose **AEC › Terrain › Site Model from Source Data…**. The points are still selected, so the model is made from them.
5. In **Site Model Settings**, set **Minor Contour Interval** to `0.5 m`. Keep **Keep Source Data** ticked, so the points stay in the drawing, and click **OK**.

   ![Site Model Settings with Minor Contour Interval set to 0.5 m](img/make-a-ground-model-from-survey-points-2.webp)

6. The plan now shows the ground as contours. Every fifth minor contour is a major one, labelled with its height in the drawing's units (millimetres in this drawing).

   ![The site model in plan, its contours rising to a hump in the middle](img/make-a-ground-model-from-survey-points-3.webp)

7. Click **3D** in the top bar to see the ground as a surface.

   ![The site model in 3D, the surface with its thick edge](img/make-a-ground-model-from-survey-points-4.webp)

## Tips

- If nothing is selected when you choose **Site Model from Source Data…**, Rodeo says that a site model takes 3D loci or 3D polygons with at least three points, not all in a line. Select the points and choose it again.
- Points from a file work the same way. **AEC › Survey Input › Import Survey File…** reads a text file or an Excel workbook as 3D loci or stakes.
- Grid entry takes up to 2,500 points. A longer list belongs in a file: use **Import Survey File…**.
