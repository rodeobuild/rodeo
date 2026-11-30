---
title: Set the working plane on a face or plane
summary: Set the working plane on a face of a 3D object, so its grid lies on that face, and turn the 3D view square onto it.
kind: how-to
area: 3d-modelling
level: intermediate
time: 2 min
menu: Modify › Working Plane › Set Working Plane
keywords: working plane, set working plane, work on a face, grid on face, construction plane, face plane, 3D plane
related: lay-a-solid-on-a-face, push-or-pull-a-face, top-plan-against-3d-views
---

A working plane is a flat plane you can set anywhere in 3D, with its own grid. Set one on a face when you want to work on that face, such as a wall or the top of a slab, and see it square on.

## Steps

1. Draw a rectangle 6000 by 4000 mm, extrude it to **3000** mm with **Model › Extrude…**, and choose **View › 3D View**. Then choose **View › Fit to Window**.

2. Choose **Modify › Working Plane › Set Working Plane**. The command waits for a face.

   ![The Working Plane submenu with Set Working Plane picked out](img/set-a-working-plane-on-a-face-1.webp)

3. Click the **top** face of the block. The plane lies on that face, and the 3D view draws its grid there, with a red x axis and a green y axis.

   ![The block in the 3D view with the top face marked for the click](img/set-a-working-plane-on-a-face-2.webp)

4. Choose **Modify › Working Plane › Look at Working Plane**. The view turns square onto the plane, so the grid lies flat in front of you.

   ![The top face seen square on, with its grid and red and green axes](img/set-a-working-plane-on-a-face-3.webp)

## Tips

- The **Working Planes** palette (**Window › Palettes**) also has **Set on Face**: press it, then click the face. It shows the active plane's origin, and whether the plane is level, upright or tilted.
- **Save Working Plane…** keeps a plane under a name, so you can come back to it. **Previous Working Plane** and **Next Working Plane** step between the last planes you made active.
- To use a face's plane to lay an object down, see [Lay a 3D object flat on one of its faces](lay-a-solid-on-a-face.md).

## Limits

- The 2D tools still draw on the layer's plane, not on the working plane.
- Planes saved in a drawing are not read back yet.
