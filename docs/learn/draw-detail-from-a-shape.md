---
title: Draw a detail on a sheet from a shape
summary: Draw a closed shape round part of a plan, then make a detail viewport of it on a sheet at the scale you choose, with a callout and a drawing label.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Create Detail Viewport…
tool: Rectangle
keywords: detail, detail viewport, enlarged detail, crop, callout, detail callout, drawing number, sheet detail
related: put-plan-viewport-on-sheet, how-a-sheet-shows-the-model, draw-a-rectangle
---

A detail is an enlarged view of one part of a plan, put on a sheet at a larger scale than the plan. The part is cut out by a closed shape you draw round it, and a callout on the plan marks where it came from. This shows you how to make one from a rectangle.

The steps use a small plan of three rectangles on **Design Layer-1**. Any plan will do.

## Steps

1. Draw the plan on the design layer. Click **Select** in the top bar when you have finished.
2. Click **Rectangle** in the top bar, and drag round the part you want to enlarge. Here the rectangle goes from the corner where the yellow and red rooms meet the blue one, across the join.

   ![The plan with a rectangle drawn across the corner where three shapes meet, marked 1](img/draw-detail-from-a-shape-1.webp)

3. Click **Select** in the top bar, so the rectangle is the only thing selected. The detail is cut from one closed shape only, so select nothing else.
4. Choose **View › Create Detail Viewport…**. The dialog opens with the scale of the design layer, 100, in **Scale 1:**.
5. Under **Scale 1:**, type `20`, so the detail is drawn five times the size of the plan. Under **Drawing Title**, type `Corner detail`. Leave **Create on Layer** on **New Sheet Layer**, and leave the callout and the drawing label ticked.

   ![The Create Detail Viewport dialog with Scale 1: set to 20, the title Corner detail, and the callout and drawing label ticked](img/draw-detail-from-a-shape-2.webp)

6. Click **OK**. Rodeo makes a sheet layer, **Sheet-1**, and puts the detail on it, cropped to the rectangle. It also draws a callout round the rectangle on the plan, and a drawing label under the detail.

   ![The detail on Sheet-1, showing the corner of the plan at 1:20, with the label Corner detail and Scale 1:20 under it](img/draw-detail-from-a-shape-3.webp)

Select the detail to see it in **Object Info**. Its **Name** is the drawing number and the sheet name, such as `1/Sheet-1`, and its **Scale** is 20.

## Tips

- If you would rather choose the name yourself, untick **Name viewport as Dwg No./Sheet No.** in the dialog, and type a **Viewport Name**.
- The number under **Drawing Number** is the next free number on the sheet. Change it if the sheet has its own numbering.
- Untick **Detail callout round the crop** to leave the plan without a callout.
- You can also draw the closed shape on a sheet layer, over a plan viewport. Rodeo takes the crop back to the design layers under it.

## Limits

- A detail is cut from one closed shape. A shape that is open, or two shapes, does not make one.
- Rodeo's files have not yet been opened in Vectorworks. Keep the original of a file you change until you have checked the copy.
