---
title: Edit the contour lines of the ground
summary: Draw a site model contour on the proposed ground, so the ground follows it when you update the site model.
kind: how-to
area: site
level: intermediate
time: 5 min
menu: AEC › Terrain › Edit Proposed Contours
keywords: contour, contour lines, edit contours, site model contour, proposed contours, existing contours, ground, topography
related: make-a-ground-model-from-survey-points, sculpt-the-ground-surface-on-the-plan, update-the-ground-after-you-change-it
---

The contour lines of a site model are the ground drawn as heights. You can change them without changing the survey: **Edit Proposed Contours** lets you draw a contour of your own, and the ground takes it at the next update. This how-to makes a site model from a grid of survey points, then draws a contour across the middle of it.

## Steps

1. Make the ground as in [Make a ground model from survey points](make-a-ground-model-from-survey-points.md), steps 1 to 5. The site model shows its contours in plan.

2. Choose **AEC › Terrain › Edit Proposed Contours**. The Mode bar shows **Proposed Contours**, then **Pick Contour**.

3. In the Mode bar, click **Pick Contour** and choose **Site Model Contour**. A second drop-down, **Elevation from Click**, appears beside it.

   ![The Mode bar with Proposed Contours, Site Model Contour and Elevation from Click](img/edit-the-contour-lines-of-the-ground-1.webp)

4. Click the drawing at each corner of the contour: here, four corners of a rectangle across the middle of the site. Press <kbd>Enter</kbd> to close it.

5. Choose the **Select** tool, then press <kbd>Esc</kbd> to clear the selection. Choose **AEC › Terrain › Update Site Model**. The ground takes the new contour. The contours bend round it, and the site model's dashed border goes.

   ![The plan with the new contour drawn as a brown rectangle and the contours of the ground bent round it](img/edit-the-contour-lines-of-the-ground-2.webp)

## Limits

- Vectorworks' own site models are not changed by these commands. Only a Rodeo site model takes them.
