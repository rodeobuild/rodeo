---
title: Cut away part of a 3D model along a line
summary: Cut a 3D model along a line drawn in plan, keeping the part on one side as a new mesh on a 3D Section layer.
kind: how-to
area: 3d-modelling
level: intermediate
time: 4 min
menu: Model › Cut 3D Section
tool: none
keywords: cut 3D section, section cut, cut away, cut model, cut solid, half a building, 3D section
related: draw-a-2d-section-through-a-model, make-a-2d-drawing-from-3d, push-or-pull-a-face
---

Use Cut 3D Section to take away one side of a 3D model along a straight line, so you can see and keep the part that is left. You draw the line across the model in plan, then pick the side to keep.

## Steps

1. Draw two rectangles, one 6000 by 4000 mm and one 4000 by 4000 mm, side by side with a gap between them. Choose **Edit › Select All**, then **Model › Extrude…** and extrude them to **3000** mm.

2. Choose **Edit › Select All** again, so both extrudes are selected. Then open **Model › Cut 3D Section**.

   ![The Model menu with Cut 3D Section picked out](img/cut-away-part-of-a-model-1.webp)

3. Click in the plan on one side of the model, where the cut line starts. Then click the other side, where it ends, so the line runs straight across the model.

4. Click on the side you want to keep. Everything on that side of the line is kept, and the part on the other side is taken away.

   ![The plan with the cut line's start and the side to keep marked](img/cut-away-part-of-a-model-2.webp)

5. The kept part is drawn on a new layer called **3D Section**. The original model stays on **Design Layer-1**.

6. To see only the kept part, click the eye beside **Design Layer-1** in the **Layers** palette twice. The first click makes the layer grey and the second hides it. Then choose **View › 3D View** and **View › Fit to Window**.

   ![The kept part in the 3D view, with the original hidden](img/cut-away-part-of-a-model-3.webp)

## Tips

- Hold <kbd>Shift</kbd> while you click to keep the line at steps of 15°.

## Limits

- The cut face is closed with a flat face, so the kept part is a mesh, not a solid you can edit as its parts.
- Only the part of each object is cut. An object wholly on the side you do not keep is left out of the new layer.
