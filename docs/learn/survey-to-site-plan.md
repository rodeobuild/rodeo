---
title: From a survey to a site plan
summary: Type survey heights on a grid, make a site model with contours and a 3D surface from them, then place the drawing on the Earth.
kind: tutorial
area: site
level: intermediate
time: 15 min
menu: AEC › Survey Input › Grid Method Entry…
keywords: survey, site plan, site survey, georeference, contours, spot heights, site model, topography
related: make-a-ground-model-from-survey-points, existing-and-proposed-ground-in-one-model, draw-latitude-lines-or-great-circle
---

A site plan starts from a survey: the heights measured at points across the land. In Rodeo you type those heights on a grid, make a site model from them, and then tell the drawing where it is on the Earth, so the plan lines up with the place. This tutorial takes you through all three in a new drawing. It needs nothing else: the heights are made up for the exercise, and the grid is 15 metres square.

## What you will make

A site plan with contours showing a hump in the ground, a 3D surface of the same ground, and a drawing georeferenced to a place near Cambridge, with a compass ring on the view control.

![The plan of the finished site with its contours and the compass ring on the view control](img/survey-to-site-plan-6.webp)

## What you need

Nothing but an empty drawing. The heights and the place are typed in, so no file is needed.

## Stage 1: type the survey

1. Choose **AEC › Survey Input › Grid Method Entry…**. The Mode bar says **The grid's upper left corner: click where it goes**. Click the drawing.

2. In **Point Entry Grid Setup**, type **4** in **Rows**, **4** in **Columns** and **5 m** in **Grid Spacing**, and click **OK**. Leave **Insert** on **3D Loci**.

3. In **Enter Z Values**, type each point's elevation in its box, such as `0.4 m`. Row 1 is at the top and column 1 at the left. Press <kbd>Tab</kbd> to move across, and click **Done**.

   ![The Enter Z Values table with an elevation typed in each of its 16 boxes](img/survey-to-site-plan-1.webp)

The 16 points are placed as 3D loci and stay selected. They are the survey: each one holds its height, and the site model is made from them in the next stage.

## Stage 2: make the ground

4. Choose **AEC › Terrain › Site Model from Source Data…**. The points are still selected, so the model is made from them.

5. In **Site Model Settings**, set **Minor Contour Interval** to `0.5 m`. Keep **Keep Source Data** ticked, so the survey points stay in the drawing, and click **OK**.

   ![Site Model Settings with Minor Contour Interval set to 0.5 m](img/survey-to-site-plan-2.webp)

6. The plan shows the ground as contours. Every fifth minor contour is a major one, labelled with its height. Clear the selection by clicking empty space, so that the picture is of the ground alone.

   ![The site model in plan, its contours rising to a hump in the middle](img/survey-to-site-plan-3.webp)

7. Click **3D** in the top bar to see the same ground as a surface, with the survey points standing on it.

   ![The site model in 3D, a surface with its thick edge and the points on it](img/survey-to-site-plan-4.webp)

8. Click **2D** to return to the plan.

## Stage 3: place the drawing on the Earth

9. Choose **File › Document Settings › Georeferencing…**. Leave **Georeference this drawing** ticked and **Coordinate System** on **Local Transverse Mercator**.

10. Type the place in **Internal Origin's Latitude** and **Internal Origin's Longitude**. This tutorial uses `52.2` and `0.12`, which is near Cambridge. Leave **Angle to True North** at `0`, and click **OK**.

    ![Document Georeferencing with Latitude 52.2 and Longitude 0.12 typed in](img/survey-to-site-plan-5.webp)

11. The **View** control in the bottom left gets a ring with N, E, S and W round its cube. Rodeo says the drawing is georeferenced, and it keeps the setting in this browser.

    ![The plan with the compass ring round the view control, N at the top](img/survey-to-site-plan-6.webp)

## Tips

- The **Angle to True North** is clockwise from the drawing's Y axis. If your site's true north is not straight up the page, set the angle here.
- Survey points can also come from a file. **AEC › Survey Input › Import Survey File…** reads a text file or an Excel workbook as 3D loci or stakes. [Make a ground model from survey points](make-a-ground-model-from-survey-points.md) shows the same ground-making steps with more about the settings.
- A survey with more than 2,500 points belongs in a file, not in the grid.
- Georeferencing is saved with the browser, not with the file. Open the drawing on another computer and set **Georeferencing…** again.

## What to try next

- Change one height in the grid, then choose **AEC › Terrain › Site Model from Source Data…** again to see the contours move. [Existing and proposed ground in one model](existing-and-proposed-ground-in-one-model.md) shows how to keep the ground as it was and as it is planned.
- The [user guide's georeferencing section](../guide/site.md#georeferencing) lists what is there and what is not yet.

## Limits

- Only local Transverse Mercator, UTM and Pseudo-Mercator coordinate systems are there, and an EPSG code can be typed in only for the systems Rodeo has: 3857 and the UTM zones 326xx and 327xx.
- There are no background maps, so nothing of the streets or buildings round the site is drawn.
