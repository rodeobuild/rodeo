---
title: Align and distribute 3D objects along X, Y and Z
summary: Line up three or more 3D objects on an axis, or space them out evenly, with the Align/Distribute 3D dialog.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Modify › Align › Align/Distribute 3D…
keywords: align 3D objects, distribute 3D, space objects evenly, line up solids, 3D alignment, equal spacing 3D
related: push-or-pull-a-face, draw-a-box-as-an-extruded-rectangle
---

Use **Align/Distribute 3D** to line up 3D objects on the X, Y or Z axis, or to space them out so the gaps between them are equal. This example spaces three boxes evenly along X.

## Steps

1. Click the tool sets button in the top bar, and choose **3D Modeling › Extruded Rectangle**. Drag three rectangles in the plan, of different widths, with gaps of different sizes between them.

   ![Three boxes in the plan, the middle one nearer the left box than the right](img/align-and-distribute-in-3d-1.webp)

2. Click **Select** in the top bar. Drag a box round all three boxes.
3. Choose **Modify › Align › Align/Distribute 3D…**. In the dialog, tick **X**. Leave **Alignment/Distribution Axes** on **Layer plane**.
4. Open the first drop-down on the X row and choose **Distribute**. Open the second and choose **Spacing**. Untick **Z**, which is ticked when the dialog opens.

   ![The 3D Object Align and Distribute dialog with X set to Distribute, Spacing, and Y and Z unticked](img/align-and-distribute-in-3d-2.webp)

5. Click **OK**. The two outside boxes stay where they are, and the middle box moves so the gaps on each side are equal.

   ![The three boxes in the plan, now spaced evenly along X](img/align-and-distribute-in-3d-3.webp)

## Tips

- To line the objects up instead, choose **Align** on the first drop-down and **Center**, **Minimum**, **Maximum** or **Insertion Point** on the second. **Center** puts every centre on one line.

## Limits

- The dialog moves 3D objects only. Its text says 2D objects stay where they are.
- Objects are moved by their centres, except symbols and plug-in objects, which move by their insertion points.
