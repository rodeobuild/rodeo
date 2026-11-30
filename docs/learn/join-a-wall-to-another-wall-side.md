---
title: Join a wall to the side of another wall
summary: Make a wall meet the side of another wall as a T, with the first wall's end cut to the other wall's face.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Wall Join (Building Shell)
keywords: T join, wall tee, wall meets wall, join walls, wall junction, interior wall join, wall side join
related: draw-connected-walls-round-a-room, draw-a-wall-in-a-plan, make-one-wall-cross-another
---

Use the **Wall Join** tool when a wall runs into the side of another wall, as an interior wall meets an outside wall. The joint is cut to the face of the wall it meets, so the two walls do not overlap.

The pictures use a wall of 6000 mm along the horizontal axis, and a wall of 2000 mm that stops 2000 mm short of it, drawn as in [Draw a wall in a plan](draw-a-wall-in-a-plan.md).

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Wall Join**.

2. Click **T Join** in the mode bar at the foot of the window. It is the mode for a wall that runs into the side of another.

3. Click the wall that runs into the other, on its middle. It is the wall whose end will move.

   ![Two walls: the upright one stops short of the horizontal one; the upright wall is marked 1 and the horizontal wall 2](img/join-a-wall-to-another-wall-side-1.webp)

4. Click the wall it runs into, on its middle, away from the joint.

5. The upright wall's end runs down to the face of the horizontal wall. The horizontal wall stays as it is.

   ![The upright wall now meets the face of the horizontal wall, forming a T](img/join-a-wall-to-another-wall-side-2.webp)

6. Click **Select** in the top bar to leave the tool.

## Tips

- Click the wall that runs into the other first, and the wall it meets second. The order matters: a T join moves the end of the first wall only.
- For two walls that cross, with one passing right through the other, use **X Join**. For two walls that meet at their ends, use **L Join**, which mitres the corner.
- You can change either wall's length afterwards in its Object Info, as in [Change a wall's length, height or position](change-a-walls-length-and-height.md).

## Limits

- The wall that was met keeps its face lines across the joint. Vectorworks cleans up that line at a joint, and Rodeo does not do that yet.
- Rodeo refuses the join, and says why, when the walls never meet, when the end is already joined to another wall, when the joint is under 15°, or when the wall's end is not cut straight across.
