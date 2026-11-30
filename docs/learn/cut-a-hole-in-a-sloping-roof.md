---
title: Cut a hole in a sloping roof
summary: Make a sloping roof face, then cut an opening in it with a closed shape, such as for a skylight or a stair.
kind: how-to
area: architecture
level: intermediate
time: 4 min
menu: Modify › Surfaces › Clip Surface
keywords: roof hole, skylight opening, clip surface, cut roof, sloping roof, roof face
related: make-a-single-sloping-roof-face, cut-a-hole-in-a-solid
---

A roof face from **AEC › Roof Face** is a sloping plane. To put an opening in it, such as for a skylight, draw a closed shape on top of the roof and clip the roof with it.

## Steps

1. Choose the **Rectangle** tool and drag from one corner of the roof's outline to the other. This example drags from 0, 0 to 6000, 4000 mm.

2. Choose the **Select** tool, then choose **AEC › Roof Face…**. The dialog holds the slope: **Angle** (30° here) and **Hole Cut**.

   ![The Create Roof Face dialog with Angle and Hole Cut marked](img/cut-a-hole-in-a-sloping-roof-1.webp)

3. Click **OK**. Click across the shape for the roof's axis, from the left edge to the right, then click the side the roof rises to. The rectangle becomes the roof face.

4. Choose the **Rectangle** tool again and drag the opening, inside the roof's outline. This example drags from 2000, 1000 to 4000, 3000 mm.

5. Choose the **Select** tool. Click the roof's edge, then hold <kbd>Shift</kbd> and click the opening's edge. Both are selected, and the opening is the last one picked.

   ![The roof outline and the opening selected together](img/cut-a-hole-in-a-sloping-roof-2.webp)

6. Choose **Modify › Surfaces › Clip Surface**. The roof has a hole where the opening was.

   ![The sloping roof face with its opening, seen in 3D](img/cut-a-hole-in-a-sloping-roof-3.webp)

## Tips

- The shape you cut with is the last closed shape you picked, so click the opening last.
- The opening stays on the drawing after the cut as a plain shape. The hole stays cut when you delete it.
- If you cut a roof face by mistake, undo with <kbd>⌘Z</kbd>.

## Limits

- The eave is cut along each edge facing down the slope. The other edges are cut vertically.
- A roof face has no roof styles, components, dormers or skylights of its own.
- Roof faces can't be joined to each other.
- Vectorworks sees a roof face as a plug-in drawn in plan and 3D, not its own roof face object.
