---
title: Add a GD&T feature control frame
summary: Set the characteristic, tolerance and datums of a GD&T frame in Preferences, then click to place it on the drawing.
kind: how-to
area: text-dimensions
level: intermediate
time: 3 min
tool: Feature Control Frame (Dims/Notes)
keywords: GD&T, feature control frame, FCF, geometric tolerance, position tolerance, datum, tolerance frame, drawing symbol
related: note-a-hole-size-and-depth, add-a-fillet-weld-symbol, dimension-a-line
---

A feature control frame is the box on a drawing that states a geometric tolerance, such as how far a hole may move from its true position. This is how to place one.

## Steps

1. Click **Tool sets**, then choose **Dims/Notes**, and choose **Feature Control Frame** from the list.

   ![The Dims/Notes tools with Feature Control Frame picked out](img/add-a-feature-control-frame-1.webp)

2. Click **Tool preferences**. In the dialog:
   - Choose **Position** from **Geometric Characteristic**.
   - Type **0.25** in **Tolerance**.
   - Type **B** in **Secondary Datum Reference**.

   ![The Feature Control Frame Preferences dialog with Position, 0.25 and datum B set](img/add-a-feature-control-frame-2.webp)

3. Click **OK**. Then click on the drawing where the frame's left end should go. The frame is placed with its symbol, tolerance, condition and datums.

   ![A feature control frame reading position, diameter 0.25, M, A, B, C under a plate](img/add-a-feature-control-frame-3.webp)

## Tips

- A datum with no letter is left out of the frame. To show only A and B, clear **Tertiary Datum Reference**.
- **Show Diameter Symbol** is ticked by default, and puts the ⌀ before the tolerance. Untick it for a tolerance without it.
- **Text size** in the same dialog is in millimetres on paper. On a layer at a larger scale the frame is drawn larger, as the dialog's note says.
