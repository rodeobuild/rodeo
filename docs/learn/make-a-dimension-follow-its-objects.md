---
title: Make a dimension follow the objects it measures
summary: Draw a linear dimension from one object's corner to another's, so it moves and measures again when you move them.
kind: how-to
area: text-dimensions
level: intermediate
time: 2 min
tool: Dimension (Dims/Notes)
keywords: associative dimension, linked dimension, dimension updates, smart dimension, dimension follows, auto dimension
related: dimension-a-line, dimension-from-a-baseline, dimension-a-run-in-a-chain
---

A dimension that is drawn from a corner of one object to a corner of another stays linked to them. When you move one of the objects, the dimension moves with it, keeps its distance from the objects and reads the new length. Dimensions drawn between other points are not linked.

## Steps

1. Click **Tool sets**, then **Dims/Notes**, and click **Dimension** in the top bar. The Mode bar shows **Linear**.

2. Click the corner of the first object the dimension measures from. Here it is the top-left corner of the blue room.

3. Click the corner of the second object it measures to. Here it is the bottom-right corner of the yellow room.

4. Move the pointer below the rooms and click to place the dimension line. It reads **7000**.

   ![A 7000 dimension running from the blue room to the yellow room](img/make-a-dimension-follow-its-objects-1.webp)

5. Choose the **Select** tool and drag the yellow room to the right by 1000.

6. The dimension follows the room's corner and reads **8000**.

   ![The yellow room moved right, and its 8000 dimension measured again](img/make-a-dimension-follow-its-objects-2.webp)

## Tips

- A dimension follows only while it is linked. Move the dimension by itself, or delete an object it measures, and the link breaks.
- To unlink a dimension on purpose, right-click it and choose **Disassociate**.
- If you give a dimension its own value, the value stays as you typed it while the dimension moves.

## Limits

- The link works one way: moving the dimension does not move the objects.
- Only a single linear dimension follows. Chains, baselines, ordinates and radial, diameter and angular dimensions do not.
- Dimensions across different layers, and walls, do not follow. There is no setting to turn the link off.
