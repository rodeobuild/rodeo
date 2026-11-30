---
title: Angle one face of a solid
summary: Tilt one side of a solid box by an angle, turning it about the top face, with the Taper Face tool in the 3D view.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
tool: Taper Face (3D Modeling)
keywords: taper face, angle a face, slope a wall, tilt a side of a box, batter, draft angle, 3D face angle
related: push-or-pull-a-face, bevel-the-edges-of-a-solid
---

Use **Taper Face** to tilt one face of a solid by an angle, so a wall leans in or out. You choose the face that stays put, the hinge, and then the face to tilt about it. This example tilts the front face of a box by 15°.

## Steps

1. Click the tool sets button in the top bar, and choose **3D Modeling › Extruded Rectangle**. Drag a rectangle in the plan, from one corner to the opposite corner, to make a box.
2. Choose **View › 3D View**. Wait a moment for the box to be drawn.
3. Click the tool sets button, and choose **3D Modeling › Taper Face**. The bar over the view says **Click the face or plane to turn about**.
4. Click the top face of the box. The bar says **Click the face to taper**. The top face is the hinge: the face you tilt turns about where it meets it.
5. Click the front face of the box, the large face on the lower left. The bar says **Set the angle, then Apply**.

   ![The box in the 3D view, with the bar showing Taper Face and its Angle set to 5](img/angle-one-face-of-a-solid-1.webp)

6. In **Angle**, type `15`. Click **Apply**, or press <kbd>Enter</kbd>.
7. Click **Select** in the top bar. The front face now leans, and its bottom edge has moved in under the top.

   ![The box with its front face tilted by 15 degrees about the top face](img/angle-one-face-of-a-solid-2.webp)

## Limits

- The result is a mesh in the solid's place. The Chamfer, Fillet, Shell and Taper Face tools can edit it again.
