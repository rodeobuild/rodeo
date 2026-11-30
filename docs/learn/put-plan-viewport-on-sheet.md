---
title: Put a plan of the drawing on a sheet
summary: Make a plan viewport on a new sheet layer at the scale you choose, so the drawing appears on the sheet and stays live as you edit it.
kind: how-to
area: sheets-publishing
level: beginner
time: 3 min
menu: View › Create Viewport…
tool: none
keywords: viewport, plan viewport, sheet, sheet layer, drawing on a sheet, scale, layout, put drawing on paper
related: design-layers-and-sheet-layers, blank-page-to-printed-a3-sheet, draw-a-title-block-for-a-sheet
---

A plan viewport shows part of your design layers on a sheet, at a scale you choose. You make the drawing once and place it on as many sheets as you need. This shows you how to put a plan of the drawing on a new sheet.

The steps use a plan of three rooms drawn on **Design Layer-1**: a long outer wall with two walls across it, drawn with the **Wall** tool. Any plan will do.

## Steps

1. Draw the plan on the design layer, and press <kbd>Esc</kbd> to stop the Wall tool. Click **Select** in the top bar to pick things again.
2. Choose **View › Create Viewport…**. The **Create Viewport** dialog opens with the drawing's scale in it.
3. Leave **Viewport Name** as it is, or type a name for the viewport. Leave **Create on Layer** on **New Sheet Layer**, so the viewport goes on a sheet of its own.
4. Under **Scale 1:**, type `50`. The drawing is shown at a fiftieth of its size on the sheet.

   ![The Create Viewport dialog with New Sheet Layer chosen and the scale set to 50](img/put-plan-viewport-on-sheet-1.webp)

5. Leave the design layer's list at **Visible**, so its objects are drawn in the viewport. Click **OK**.
6. Rodeo makes the sheet layer, **Sheet-1**, makes the viewport on it, and selects the viewport. The view zooms to it, and the plan is drawn inside a box on the sheet.

   ![The plan drawn inside its viewport box on Sheet-1, with the viewport marked](img/put-plan-viewport-on-sheet-2.webp)

7. Look at **Object Info** on the right. Under **Viewport** it shows the **Scale** of 50, and **Name** shows the name you gave it.

   ![Object Info for the viewport showing Scale 50 and the name Viewport-1](img/put-plan-viewport-on-sheet-3.webp)

## Tips

- To change the scale later, select the viewport and type a new value under **Scale** in **Object Info**. The drawing in the viewport is redrawn at that scale.
- If you select a closed shape first, such as a rectangle round one room, the dialog offers **Use the selected object as the viewport's crop**. The viewport then shows only what is inside that shape.
- Edits to the design layer show in the viewport as you make them. Nothing needs redrawing.
- To put the sheet on a page, choose **File › Page Setup…**, as in [From a blank page to a printed A3 sheet](blank-page-to-printed-a3-sheet.md). Without one, the sheet has a default A3 landscape page in a metric drawing.

## Limits

- This is a plan viewport. Section, elevation and detail viewports are drawn once from the model, and need **View › Update Selected Viewports** when the model changes. See [Sheets, viewports and worksheets](../guide/sheets.md).
- **Rotate** does not turn viewports yet.
