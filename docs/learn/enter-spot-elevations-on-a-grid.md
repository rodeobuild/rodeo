---
title: Enter spot elevations on a grid
summary: Type the heights of a grid of survey points, each in its own box, to make 3D loci that a site model can take.
kind: how-to
area: site
level: beginner
time: 3 min
menu: AEC › Survey Input › Grid Method Entry…
keywords: spot elevations, spot heights, survey grid, grid survey, elevation table, 3D loci, survey points, ground levels
related: make-a-ground-model-from-survey-points, import-a-survey-file-of-points
---

Grid Method Entry places a grid of points and asks for the height of each one, in a table. Use it when your survey gives heights on a regular grid, such as spot levels across a site or a lawn, and you want them in the drawing as 3D points.

## Steps

1. Choose **AEC › Survey Input › Grid Method Entry…**. The Mode bar says **The grid's upper left corner: click where it goes**. Click the drawing.
2. In **Point Entry Grid Setup**, type the number of **Rows** and **Columns**, and the **Grid Spacing**, such as `5 m`. Leave **Insert** on **3D Loci**, and click **OK**.
3. In **Enter Z Values**, type each point's elevation in its box, with its unit, such as `0.4 m`. Row 1 is at the top and column 1 at the left. Press <kbd>Tab</kbd> to move across the row.

   ![The Enter Z Values table with a height typed in each of its 16 boxes](img/enter-spot-elevations-on-a-grid-1.webp)

4. Click **Done**. The points are placed on the drawing as 3D loci, and they stay selected.

   ![A grid of sixteen cross marks on the drawing, one for each spot elevation](img/enter-spot-elevations-on-a-grid-2.webp)

## Tips

- Grid entry takes up to 2,500 points. A longer list belongs in a file, read with **AEC › Survey Input › Import Survey File…**.
- With the points still selected, choose **AEC › Terrain › Site Model from Source Data…** to make a ground model from them. See [Make a ground model from survey points](make-a-ground-model-from-survey-points.md).
