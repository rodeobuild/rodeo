---
title: Set bounces, ambient light and occlusion
summary: Set how many times light bounces in Path Traced, the Shaded view's ambient light, and how strong the Realistic view's ambient occlusion is, in one dialog.
kind: how-to
area: rendering
level: intermediate
time: 2 min
menu: View › Set Lighting Options…
keywords: bounces, indirect lighting, ambient light, ambient occlusion, path traced, realistic, lighting options, global illumination
related: show-model-in-realistic-materials, apply-a-renderworks-style, render-modes-which-to-use-when
---

Light in a model does not stop where it first hits. It bounces off walls and floors, and ambient occlusion darkens the corners where faces meet. **Set Lighting Options** sets how much of that the views draw. Use it when a model looks too flat or too dark, before you make a picture.

## Steps

1. Open the 3D view with **View › 3D View**, and choose **View › Set Lighting Options…**.
2. Under **Indirect Lighting**, choose the **Level**. This sets how many bounces the path tracer follows, from **None** to **Interior, 16 Bounces**. It does nothing in the other modes.
3. Under **Ambient Occlusion**, tick **On** and set **Strength**, for example `80`. The higher the number, the darker the corners. Realistic uses it.
4. Under **Ambient Info**, set **Brightness**. The Shaded view uses it as its ambient light, with `35` as the usual.

   ![The Lighting Options dialog with the Level set to Interior, 16 Bounces and the Ambient Occlusion strength set to 80](img/set-bounces-ambient-light-and-occlusion-1.webp)

5. Click **OK**. Choose **View › Rendering › Realistic** to see the occlusion. The occlusion is subtle: it shades the corners where the blocks meet the slab.

   ![The model in Realistic with soft shading where the blocks stand on the slab](img/set-bounces-ambient-light-and-occlusion-2.webp)

## Tips

- The settings are kept on this computer, so they apply to every drawing you open here.
