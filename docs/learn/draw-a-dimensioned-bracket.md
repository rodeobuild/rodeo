---
title: Draw a dimensioned bracket
summary: Draw a flat 120 × 80 mm plate with a rounded corner and two holes, then dimension its size, holes and radius.
kind: tutorial
area: drawing
level: intermediate
time: 15 min
tool: Rectangle (Basic)
keywords: bracket, plate, dimension a part, technical drawing, fillet a corner, holes, dimensions, 2D part drawing
related: draw-a-rectangle, draw-a-circle-from-its-centre, round-the-corner-of-two-lines, dimension-a-line, dimension-a-run-in-a-chain, type-exact-sizes-with-data-bar
---

A bracket is a flat plate with holes in it, and its drawing has to give the size, where the holes are and how big they are. This tutorial draws a plate 120 mm long and 80 mm high, with two 10 mm holes and one rounded corner, then dimensions it. You will type exact sizes, change a layer's scale, and use three kinds of dimension.

![The finished bracket: 120 and 80 overall, two holes 25 mm from the ends and 70 mm apart, each 10 mm across, and a corner radius of 10 mm](img/draw-a-dimensioned-bracket-1.webp)

## What you need

- The **Basic** tool set, for **Rectangle**, **Circle** and **Fillet**.
- The **Dims/Notes** tool set, for **Dimension**.
- The **Layers** tab of **Navigation**, which holds the layer's **Scale**.

Nothing else. The drawing starts empty, in millimetres.

## 1. Set the scale

A new drawing's layer is at 1:100, which draws dimension arrows and text far larger than a plate this size. This tutorial draws the plate at its real size, so change the scale first.

1. In the **Navigation** palette, open the **Layers** tab.
2. In the **Scale** field, type `1` and press <kbd>Enter</kbd>. The layer is now at 1:1, and the bar at the top left of the drawing shows **1:1**.

## 2. Draw the plate

1. Choose **Rectangle** from the **Basic** tool set.
2. Hover near the origin until the readout at the foot of the drawing says **X 0 mm Y 0 mm**, then click. This is the bottom left corner.
3. Press <kbd>Tab</kbd>, type `120`, press <kbd>Tab</kbd> again, type `80`, then press <kbd>Enter</kbd>.

   ![The Rectangle tool with its data bar showing the width and height being typed](img/draw-a-dimensioned-bracket-3.webp)

Object Info now shows the rectangle with a width of 120 mm and a height of 80 mm, and the Layers tab still reads 1:1.

![The Layers tab with the Scale at 1, beside the 120 by 80 mm rectangle](img/draw-a-dimensioned-bracket-2.webp)

 The same typing works for any rectangle, as [Type exact sizes with the data bar](type-exact-sizes-with-data-bar.md) shows.

## 3. Round one corner

The Fillet tool rounds the corner between two straight lines, so first turn the rectangle into four lines.

1. Choose **Modify › Convert › Convert to Lines**. The rectangle becomes four lines.

   ![The Modify menu with Convert to Lines picked out](img/draw-a-dimensioned-bracket-4.webp)

2. Press <kbd>Esc</kbd> to clear the selection.
3. Choose **Fillet** from the **Basic** tool set.
4. Click the bottom line, near its right end.
5. Press <kbd>Tab</kbd>, type `10` in the **R** field and press <kbd>Enter</kbd>.

   ![The Fillet tool with the radius field set to 10 mm after the bottom line is clicked](img/draw-a-dimensioned-bracket-5.webp)

6. Click the right-hand line, near its bottom end. The bottom right corner is now rounded with a radius of 10 mm, and both lines stop at the arc.
7. Press <kbd>Esc</kbd> to leave the Fillet tool.

Only the bottom right corner is rounded. The other three stay square, because the dimensions in step 5 measure between square corners: the width between the two top corners, and the height between the two left corners.

## 4. Draw the two holes

1. Choose **Circle** from the **Basic** tool set.
2. Click the centre of the first hole, 25 mm from the left and 40 mm up.
3. Press <kbd>Tab</kbd>, type `5` and press <kbd>Enter</kbd>. The radius is 5 mm, so the hole is 10 mm across.
4. Click the centre of the second hole, 95 mm from the left and 40 mm up.
5. Press <kbd>Tab</kbd>, type `5` and press <kbd>Enter</kbd>.
6. Press <kbd>Esc</kbd>.

   ![The plate with its two holes, drawn with the Circle tool](img/draw-a-dimensioned-bracket-6.webp)

The holes sit on the centre line of the plate, 40 mm from its top and bottom edges.

## 5. Dimension it

Choose **Dimension** from the **Dims/Notes** tool set. It starts in **Linear** mode. Most dimensions are three clicks: the first point, the second, then where the dimension line goes. While the Dimension tool is active, do not type numbers: the digit keys switch its mode.

1. Overall width: click the top left corner, click the top right corner, then click above the plate. The dimension reads 120.
2. Overall height: click the bottom left corner, click the top left corner, then click to the left of the plate. It reads 80.
3. Left hole: click the left edge, level with the holes, then click the centre of the left hole, and click below the plate. It reads 25.
4. Right hole: click the right edge, level with the holes, then click the centre of the right hole, and click below the plate. It reads 25.
5. Spacing: click the centre of the left hole, then the centre of the right hole, and click below the plate, further down than step 3 and 4. It reads 70.

6. Hole size: click **Diameter** in the Mode bar. Click the edge of the left hole, then click where its label goes, up and to the right. Repeat for the right hole. Each reads Ø10.
7. Corner radius: click **Radial** in the Mode bar. Click the arc at the bottom right, then click where its label goes, to the lower right. It reads R10.
8. Press <kbd>Esc</kbd>.

## Tips

- Before you click, the label at the cursor names what the point will snap to, such as **Endpoint**, **Centre** or **On object**. Wait for the label you want.
- A dimension's line can go anywhere you click. Put the dimensions outside the plate, so the holes and the arc stay clear.

## Limits

- The height of the holes is not dimensioned here. In testing, a vertical dimension from the bottom left corner to a hole centre read 39 mm for a hole 40 mm up, so this tutorial leaves it out. The centre line is stated in the text above, so you can add a note to the drawing if you need one.
- The Fillet tool works on straight lines only, which is why the rectangle is converted to lines in step 3.
