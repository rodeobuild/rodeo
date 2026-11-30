---
title: Add a spoil pile or an open edge to the ground
summary: Raise a spoil heap or draw an open edge on a site model with the Site Modifiers tool, then update the ground to see it in plan and 3D.
kind: how-to
area: site
level: intermediate
time: 4 min
menu: AEC › Terrain › Update Site Model
tool: Site Modifiers
keywords: spoil pile, spoil heap, open edge, edge line, site model, ground, earthworks, site modifier
related: update-the-ground-after-you-change-it, sculpt-the-ground-surface-on-the-plan
---

A spoil pile is a heap of earth on a site, and an open edge line is where the ground ends in an edge. Both are site modifiers: you draw them on a site model, and the ground takes them the next time you update it. This how-to makes a flat site model, adds a spoil pile and an open edge line, and shows the result in plan and 3D.

## Steps

1. Draw a closed shape for the site, such as a rectangle 30 m by 20 m, and select it. Choose **AEC › Terrain › Site Model from Boundary…**, keep the grid and elevation as they are, and click **OK**.

2. In **Site Model Settings**, set **Minor Contour Interval** to `500`, so the ground shows contours in plan, and click **OK**.

3. Click **Tool sets**, choose **Site Planning**, and click **Site Modifiers**.

4. The Mode bar at the foot of the window shows **Rectangle** and **Planar Pad**. Click **Planar Pad** and choose **Spoil Pile**.

   ![The Mode bar with Spoil Pile chosen from its list](img/add-spoil-pile-or-open-edge-1.webp)

5. Click **Tool preferences** in the Mode bar. Set **Elevation** to `1000`, which is how much the spoil pile adds to the ground, and click **OK**.

   ![Site Modifiers Preferences with Elevation set to 1000 mm](img/add-spoil-pile-or-open-edge-2.webp)

6. Drag a rectangle inside the site model where the heap should be. The site model's border turns red and dashed until you update it, and the ground does not change yet.

7. Click **Spoil Pile** in the Mode bar and choose **Open Edge Line**. Click three corners of the edge, one after another, then press <kbd>Enter</kbd> to end it. The line is drawn as an open polyline, not a closed shape.

8. Choose the **Select** tool. Click **AEC › Terrain › Update Site Model**. The site model takes the spoil pile and the edge into its ground, and the dashed border goes.

   ![The plan with a square spoil pile and a long open edge line, their contours drawn over the site](img/add-spoil-pile-or-open-edge-3.webp)

9. Click **3D** at the top of the window. The spoil pile stands as a raised block, and the open edge line as a raised ridge.

   ![The site model in 3D with a raised block for the spoil pile and a ridge for the open edge line](img/add-spoil-pile-or-open-edge-4.webp)

## Tips

- The **Elevation** in Tool preferences is used for each shape you draw after you set it. Change it before you draw the next one.
- A negative **Elevation** takes earth off the ground inside the shape, for a dip instead of a heap.
- Select the site model before **Update Site Model** to update only that one. With nothing selected, every site model updates.
