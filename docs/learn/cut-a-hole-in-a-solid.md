---
title: Cut a hole in a solid with another solid
summary: Subtract a solid from a solid with Model › Subtract Solids, to make a hole or a slot through it.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Model › Subtract Solids
keywords: subtract solids, cut hole, boolean, hole in wall, slot, cut out, difference
related: join-two-solids-into-one, extrude-a-shape-to-a-height, push-or-pull-a-face
---

Subtract Solids cuts one solid out of another. Use it for a hole through a block, a door opening in a wall, or a slot in a slab.

## Steps

1. Draw a rectangle, extrude it to **3000** mm, and choose **View › Fit to Window**. This is the solid you will cut into. Draw it first.

2. Choose the **Rectangle** tool and draw a smaller rectangle inside the first, away from its edges. Extrude it to **5000** mm, taller than the first solid, so it goes all the way through.

   ![The plan with a small rectangle drawn inside the larger one](img/cut-a-hole-in-a-solid-1.webp)

3. Choose **Edit › Select All** (<kbd>⌘A</kbd>) to select both solids.

4. Choose **Model › Subtract Solids**.

   ![The Model menu with Subtract Solids picked out](img/cut-a-hole-in-a-solid-2.webp)

5. Choose **View › 3D View**. The first solid has a hole where the second one passed through it.

   ![The block with a square hole through it, in the 3D view](img/cut-a-hole-in-a-solid-3.webp)

## Tips

- The solid you drew first is the one that is cut. The others are taken out of it. So draw the solid to cut into first, and the cutter after it.
- Make the cutter taller than the solid, or it will leave a pocket instead of a hole.
- To join solids rather than cut them, use **Add Solids**. See [Join two solids into one](join-two-solids-into-one.md).
