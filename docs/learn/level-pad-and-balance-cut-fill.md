---
title: Level a pad and balance cut and fill
summary: Draw grade limits on a site model, then make a level pad at the height where the cut and the fill inside them balance.
kind: how-to
area: site
level: intermediate
time: 6 min
menu: AEC › Terrain › Create Planar Pad from Grade Limits…
tool: Site Modifiers
keywords: planar pad, level pad, grade limits, cut and fill, balance cut fill, earthworks, building pad, site model
related: make-a-ground-model-from-survey-points, update-the-ground-after-you-change-it, sculpt-the-ground-surface-on-the-plan
---

A building pad is a flat area of ground that a building can stand on. Rodeo finds the height for it from the ground around it: draw grade limits, the lines where the slope starts to rise or fall, and Rodeo makes a level pad at the height where the cut inside them equals the fill. This how-to uses a site model made from a 4 by 4 grid of survey points.

## Steps

1. Make the ground as in [Make a ground model from survey points](make-a-ground-model-from-survey-points.md), steps 1 to 5. The site model shows its contours in plan.

2. Click **Tool sets**, choose **Site Planning**, and click **Site Modifiers**.

3. In the Mode bar, click **Planar Pad** and choose **Grade Limits**.

4. Drag a rectangle inside the site model. It is drawn in green, and it stays selected.

5. Choose **AEC › Terrain › Create Planar Pad from Grade Limits…**. Keep **Batter Slope** on **Uniform**, and type `100` in **Slope**. The **Data display method** is **Percent**.

   ![The Create Planar Pad from Grade Limits dialog with Batter Slope set to Uniform and Slope set to 100](img/level-pad-and-balance-cut-fill-1.webp)

6. Click **OK**. The site model's border turns red and dashed, because the pad is not in the ground until you update it.

7. Press <kbd>Esc</kbd> to clear the selection, then choose **AEC › Terrain › Update Site Model**. The ground takes the pad: a flat blue area inside the grade limits, at its own height, with the ground sloping down to it.

   ![The plan with the green grade limits, the blue pad inside them and the contours round it](img/level-pad-and-balance-cut-fill-2.webp)

8. Click **3D** at the top of the window. The ground is shaped round the pad.

   ![The site model in 3D, with the ground shaped round the pad](img/level-pad-and-balance-cut-fill-3.webp)

## Tips

- You do not type the pad's height. Rodeo works it out from the ground inside the limits, and **Object Info** of the site model lists its **Cut Volume** and **Fill Volume**.
- A batter slope is how steeply the ground runs from the pad's edge to the ground round it. In the drawing this how-to uses, a slope of 33 per cent left no pad at all, and 100 per cent made one. A steeper slope leaves more room for the pad.
- **Batter Slope** set to **Per side** lets each side of the grade limits have its own slope. Choose it, then use **Prev** and **Next** to pick a side.
- The pad is a site modifier. To change its elevation or slope, select it, set the values in its Data tab, and update the site model again.
