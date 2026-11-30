---
title: Add a geometric tolerance frame to a drawing
summary: Place a GD&T feature control frame on a drawing with its characteristic, tolerance and datum set in the tool's preferences.
kind: how-to
area: detailing-machine
level: intermediate
time: 2 min
tool: Feature Control Frame (Dims/Notes)
keywords: geometric tolerance, GD&T, feature control frame, position tolerance, datum, FCF
related: add-a-weld-symbol-to-a-joint, circle-a-detail-with-a-callout, draw-a-hex-bolt-from-the-side
---

A feature control frame states a geometric tolerance, such as how far a hole may sit from its true position, and the datums it is measured from. Rodeo places the frame as one row of cells, set by the tool's preferences.

The steps below put a position tolerance above a plate.

## Steps

1. Click the tool sets button in the top bar, choose **Dims/Notes**, and pick **Feature Control Frame**.
2. Click **Tool preferences** in the mode bar at the foot of the window. Set **Geometric Characteristic** to **Position**, **Tolerance** to `0.25`, and **Primary Datum Reference** to `A`.

   ![The Feature Control Frame Preferences dialog with Position, 0.25 and datum A set](img/add-a-geometric-tolerance-frame-1.webp)

3. Click **OK**. The other settings keep their defaults: the diameter symbol is shown, the material condition is Maximum material (M), and the secondary and tertiary datums are B and C.
4. Click the drawing where the left end of the frame should go. A press dragged turns the frame instead.
5. Press <kbd>Esc</kbd> and choose the **Select** tool. The frame stays where you put it, above the plate.

   ![A feature control frame above a blue plate: a position symbol, diameter 0.25 M, and datums A, B and C](img/add-a-geometric-tolerance-frame-2.webp)

## Tips

- A datum with no letter is left out, so type a letter only for the datums you need.
- The frame's text size is in millimetres on paper. A layer at 1:n draws it n times larger.

