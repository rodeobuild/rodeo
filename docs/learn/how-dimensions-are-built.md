---
title: How dimensions are built and what they follow
summary: Learn the two kinds of dimension in Rodeo, and which ones stay tied to the corners they measure when you move an object.
kind: concept
area: text-dimensions
level: intermediate
time: 3 min
tool: Dimension (Dims/Notes)
keywords: associative dimension, dimension follows, linked dimension, dimension object, dimension group, dimension value
related: dimension-a-line, make-a-dimension-follow-its-objects, dimension-from-a-baseline
---

Every dimension in Rodeo measures a distance and writes its value on the drawing. Some dimensions are a single object that knows what it measures. Others are a group of plain lines and text. The difference decides whether a dimension moves when you move the thing it measures.

## Two kinds of dimension

A **dimension object** is one object, the way Vectorworks makes a dimension. Rodeo makes a linear, chain or baseline dimension as one when the drawing already has a plain linear dimension to copy its look from: its spacing, text and markers come from that one.

A **group** is what Rodeo makes when there is no such dimension to copy, and for the other kinds: radial, diameter, angular, ordinates. The group is lines, arcs and text, the way an exploded Vectorworks dimension looks. You can select it and move it, but nothing ties it to the objects it measures.

## Associative dimensions

A single linear dimension drawn from one corner (a vertex) to another keeps hold of those two corners. Here a rectangle is dimensioned from its bottom left corner to its bottom right corner, which gives it the value 4000.

![The rectangle with its width dimension below it, before it is moved](img/how-dimensions-are-built-1.webp)

Drag the rectangle up by a metre. The dimension moves with its two corners, keeps the same distance from the edge and reads 4000 again.

![The rectangle moved up, with the dimension moved with it. The orange rectangle did not move.](img/how-dimensions-are-built-2.webp)

If the two corners belong to different objects, the top object with a corner at that point is the one followed.

## When a dimension does not follow

- Moving the dimension by itself breaks the link.
- Deleting an object that the dimension measures breaks it too.
- Only single linear dimensions follow. Chains, baselines, ordinates, radial, diameter and angular dimensions do not.
- A dimension between objects on different layers does not follow, and walls do not follow either.
- Following works one way: moving the dimension does not move the objects.

To stop a dimension following on purpose, right-click it and choose **Disassociate**.

## Which to use

Use a single linear dimension between two corners when the drawing will change, such as a room width that a wall may move. Use a chain or baseline for a row of distances that you will read as a set, and accept that they will not follow edits. Use a radial or diameter dimension on a circle or arc, which stays a group.
