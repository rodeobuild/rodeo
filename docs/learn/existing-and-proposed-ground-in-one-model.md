---
title: Existing and proposed ground in one site model
summary: How a site model keeps the ground as surveyed and the ground as you will grade it, and shows both, or the difference, from one object.
kind: concept
area: site
level: intermediate
time: 3 min
tool: Site Modifiers (Site Planning)
menu: AEC › Terrain › Update Site Model
keywords: existing ground, proposed ground, cut and fill, site modifier, pad, grading, earthworks, site model
related: make-a-ground-model-from-survey-points, import-site-context-openstreetmap
---

A site model has two surfaces. The existing ground is the surface as surveyed, made from its source points. The proposed ground is the existing ground with your changes on top: pads, grade limits and other site modifiers that you draw on the plan. Both live in one object, so you can compare them, and the volumes of earth moved between them come out of the same model.

## The idea

- **Existing** is what is there now. It comes from the source data, the points of a survey, and a site modifier does not change it.
- **Proposed** is what you will build. It starts as a copy of the existing ground, and each site modifier you draw changes it.
- A changed modifier does not take effect at once. The model wears a striped red border until you update it, so you can see that its proposed ground is out of date.

## An example

Make a site model from a survey (see [Make a ground model from survey points](make-a-ground-model-from-survey-points.md)). Then:

1. Choose **Tool sets**, then **Site Planning**, and click **Site Modifiers** in the top bar. In the Mode bar, choose **Planar Pad**.
2. Click **Tool preferences** in the Mode bar. Leave **Apply To** on **Proposed site model**, so the pad changes the proposed ground. Under **Elevation** type `1.5 m`, and click **OK**.
3. Drag a rectangle across the model. The model's border is striped until you update it.

   ![The site model with a planar pad drawn across it, its border striped in red until it is updated](img/existing-and-proposed-ground-in-one-model-1.webp)

4. Choose **AEC › Terrain › Update Site Model**. The stripes go, and the plan now shows both surfaces. The proposed contours are drawn darker, and inside the pad they are gone, because the pad is level. The existing contours stay lighter.

   ![The site model in plan after the update, with the proposed contours dark and the existing contours lighter](img/existing-and-proposed-ground-in-one-model-2.webp)

5. Choose **Select** in the top bar, and click the edge of the site model to select it. In Object Info, type `Volume` in **Filter by name**. **Volume (Existing)** and **Volume (Proposed)** are listed, one above the other. Type `Cut` or `Fill` instead to see the earth the pad takes away or adds.

   ![Object Info for the site model, filtered to its volumes, showing Volume (Existing) and Volume (Proposed)](img/existing-and-proposed-ground-in-one-model-3.webp)

## Which to show

The site model's settings decide what is drawn. Open **Site Model Settings** from the model's Object Info.

- **2D Display** draws **Existing Only**, **Proposed Only**, or **Proposed + Existing** together. Proposed + Existing is the default, and it is the one to use to check a grading plan against the ground you measured.
- **3D Display** draws **Existing Only**, **Proposed Only**, or **Cut and Fill**. Use Cut and Fill to see in 3D where earth is removed and where it is added.

Use Proposed Only for a drawing to show to someone else, when the existing ground would only clutter it.

## Limits

- A site modifier only changes the proposed surface, and it takes effect only at **Update**.
- Vectorworks' own site models are not changed.
