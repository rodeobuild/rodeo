---
title: Make a 2D plan from 3D objects
summary: Hold 3D solids in an Auto Hybrid, so that Top/Plan draws the plan worked out from them at a cut height you choose.
kind: how-to
area: architecture
level: intermediate
time: 4 min
menu: AEC › Create Auto Hybrid
keywords: auto hybrid, plan from 3D, section cut, 2D from 3D, plan of a model, cut plane
related: make-a-2d-drawing-from-3d, draw-a-2d-section-through-a-model
---

When you model in 3D, the plan you need is a cut through the model at a height, with the parts above and below drawn as they show. **Create Auto Hybrid** keeps the 3D objects together in one object, so the 2D view draws that plan from them.

## Steps

1. Make two solids. Draw a rectangle of 4000 by 3000 mm, select it, and choose **AEC › Pillar…** with a **Height** of 3000 mm. Then draw a second rectangle to the right, 2000 by 2000 mm, and pillar it 1000 mm high.

2. Choose the **Select** tool and drag a box round both solids, so both are selected.

3. Choose **AEC › Create Auto Hybrid**. The dialog sets the cut plane's **Elevation**, which is 1200 mm here.

   ![The Create Auto Hybrid dialog with the cut plane's Elevation marked](img/make-a-2d-plan-from-3d-objects-1.webp)

4. Click **OK**. The solids are held in one object. The plan is drawn in the 2D view: the tall solid is cut at 1200 mm, and the lower solid, which is entirely below the cut, is drawn as its outline.

   ![The plan of the two solids drawn from the Auto Hybrid](img/make-a-2d-plan-from-3d-objects-2.webp)

## Tips

- **Modify › Edit Auto Hybrid** opens the solids inside the hybrid so you can change them. Leave the edit and the plan is drawn again.
- In the same dialog, **Display Extents Above Cut Plane** and **Include Hidden Lines** add what is above the cut or hidden behind it.
- **Class**, **Fill** and **Pen** in the dialog choose how the cut and each part are drawn.

The [Architecture](../guide/architecture.md) page of the user guide describes the Auto Hybrid.
