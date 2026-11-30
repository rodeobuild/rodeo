---
title: Hollow out a solid to a wall thickness
summary: Hollow a solid into a box with walls of a set thickness, leaving the face you pick open, with the Shell Solid tool.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Tool sets › 3D Modeling › Shell Solid
tool: Shell Solid (3D Modeling)
keywords: hollow, shell, shell solid, wall thickness, hollow box, open top, thicken
related: round-the-edges-of-a-solid, bevel-the-edges-of-a-solid, push-or-pull-a-face
---

Use Shell Solid to make a solid hollow, like a box, a tank or a planter, with walls of a set thickness. You pick the face to leave open, and the rest of the solid is hollowed inside it.

## Steps

1. Draw a rectangle, extrude it to **3000** mm with **Model › Extrude…**, and choose **View › 3D View**. Then choose **View › Fit to Window** so the whole block is in the window.

2. Click **Tool sets** in the top bar. Choose **3D Modeling › Shell Solid**.

   ![The tool sets menu with 3D Modeling open and Shell Solid picked out](img/hollow-out-a-solid-1.webp)

3. Click the **top** face of the block. The bar says **1 face left open**, and the face is shaded blue.

4. Select the **Thickness** box, type **300**, and press <kbd>Enter</kbd> (or click **Apply**).

   ![The block with its top face picked and the Thickness set to 300](img/hollow-out-a-solid-2.webp)

5. The block is hollow, with walls 300 mm thick and the top open.

   ![The hollow block, open at the top](img/hollow-out-a-solid-3.webp)

## Tips

- **Inside** and **Outside** at the foot of the screen set which way the wall goes. This tutorial uses **Inside**, which keeps the outside at the size you drew.
- Shift-click more faces before you press **Apply** to leave several open, such as the top and one side.
- **Picked Face** takes only the face you click. **Tangent Faces** takes every face that joins it smoothly.

## Limits

- The thickness cannot be changed afterwards. To change it, start again from the solid.
- The result is a mesh, not a solid with a wall you can edit.
