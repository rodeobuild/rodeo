---
title: Sculpt the ground surface on the plan
summary: Press a site model on the plan and drag up to raise the ground or down to lower it, then see the change in 2D and 3D.
kind: how-to
area: site
level: intermediate
time: 4 min
menu: AEC › Terrain › Edit Proposed Surface
keywords: sculpt, sculpting, ground, terrain, mound, raise ground, lower ground, site model, proposed surface
related: level-pad-and-balance-cut-fill, update-the-ground-after-you-change-it, make-a-ground-model-from-survey-points
---

Sculpting moves the ground of a site model by hand. Press the ground on the plan and drag up to raise it, or down to lower it. Each drag is kept as its own edit, so you can delete it later and the ground goes back to how it was.

## Steps

1. Draw a closed shape for the site, such as a rectangle. Select it, then choose **AEC › Terrain › Site Model from Boundary…**. Keep **Grid Spacing** and **Elevation** as they are and click **OK**.

2. In the **Site Model Settings** dialog, set **Minor Contour Interval** to `500` so the ground shows its contours on the plan. Click **OK**.

3. Choose **AEC › Terrain › Edit Proposed Surface**. The Mode bar shows **Proposed Surface**, **Sculptor** and **Radius**, with **Soft Selection** and **No Tessellation** beside them.

   ![The Mode bar with Edit Proposed Surface chosen: Proposed Surface, Sculptor, Radius, Soft Selection and No Tessellation](img/sculpt-the-ground-surface-on-the-plan-1.webp)

4. Press the site model where the mound should be, and drag up. The hint at the foot of the window reads **Drag up to raise and down to lower**, with the height as you drag. Let go when it is high enough.

5. Choose **Select** from the tool sets to stop sculpting. The contours show the new mound, closer together as the slope steepens.

   ![A plan of the site with the contours of a mound in its middle](img/sculpt-the-ground-surface-on-the-plan-2.webp)

6. Click **3D** at the top of the window. The ground rises into a mound where you dragged.

   ![The site model in 3D, with a round mound standing on the ground](img/sculpt-the-ground-surface-on-the-plan-3.webp)

## Tips

- A drag down lowers the ground in the same way, for a dip or a pond.
- **Radius** in the Mode bar sets how wide the sculpt reaches. **Single Element** moves only the vertex or edge you press.
- **Edit Existing Surface** in the same menu sculpts the ground as it is now, so you can draw the existing and proposed ground side by side.
- Each sculpt is an edit the site model keeps. Delete it and the ground goes back to what it was before.

## Limits

- Sculpting works on a Rodeo site model only. Vectorworks' own site models are not changed.
