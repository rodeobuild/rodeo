---
title: Draw a path with set heights along it
summary: Draw a pathway across a site model, give it a height at its end in a longitudinal profile, then update the ground to see the path rise.
kind: how-to
area: site
level: intermediate
time: 6 min
tool: Site Modifiers
keywords: pathway, path, ramp, longitudinal profile, path heights, site model, ground, set heights
related: sculpt-the-ground-surface-on-the-plan, update-the-ground-after-you-change-it, level-pad-and-balance-cut-fill
---

A pathway is a strip of ground that the site model takes its heights from: a road, a ramp or a footpath whose height you set along its length. You draw its centre line with a width, then give it heights in a longitudinal profile. This how-to makes a flat site model, draws a pathway across it, raises one end, and updates the ground.

## Steps

1. Draw a closed shape for the site, such as a rectangle 30 m by 20 m, and select it. Choose **AEC › Terrain › Site Model from Boundary…**, keep the grid and elevation as they are, and click **OK**.

2. In **Site Model Settings**, set **Minor Contour Interval** to `500` and click **OK**.

3. Click **Tool sets**, choose **Site Planning**, and click **Site Modifiers**.

4. In the Mode bar, click **Planar Pad** and choose **Pathway Path**. The hint at the foot of the window reads **Pathway Path: Click the first corner**.

5. Click three points for the centre line of the path, one after another: near the left of the site, then further right, then up and across. Press <kbd>Enter</kbd> to end it. In the **Site Modifier: Pathway Mode** dialog, set **Width** to `2000` and click **OK**. The path's outline appears, and the path is selected.

6. In the **Object Info** palette on the right, under **Longitudinal Data**, click **Edit Profile**. The **Longitudinal Profile** table opens with two rows: the start of the path at distance `0`, and its end at the path's full length. Each row has an **Elevation**, which starts at `0`.

7. Type `1500` in the **Elevation** of the end row, and click **OK**. The profile's plot rises from the start to the end, and the heights go straight from one row to the next.

   ![The Longitudinal Profile table with the end row's Elevation set to 1500](img/draw-a-path-with-set-heights-1.webp)

8. Press <kbd>Esc</kbd>, then choose the **Select** tool. Choose **AEC › Terrain › Update Site Model**. The ground takes the path's heights, and the site model's dashed border goes.

   ![The plan of the pathway, its outline stepping as the ground rises along it](img/draw-a-path-with-set-heights-2.webp)

9. Click **3D** at the top of the window to see the path standing above the ground at its high end.

   ![The site model in 3D with the path rising as a ramp across the ground](img/draw-a-path-with-set-heights-3.webp)

## Tips

- **Add Row** in the **Longitudinal Profile** table adds a point between the ends, so the path can go up and then down.
- Heights can also be set across the path with transverse profiles, or taken from the ground with **Fit to Surface**, in the same section of Object Info.
- If the site model is not updated, the path does not change the ground: the site model shows its dashed border until you update it.
