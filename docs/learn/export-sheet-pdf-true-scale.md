---
title: Export one sheet as a PDF at true scale
summary: Export one sheet layer as a PDF whose page is the sheet's own size, so a plan viewport at 1:50 measures the same on the PDF as on paper.
kind: how-to
area: sheets-publishing
level: intermediate
time: 3 min
menu: File › Export › Export PDF…
keywords: sheet pdf, pdf at scale, true scale pdf, export sheet, 1:50 pdf, print to scale, sheet to pdf, plan pdf scale
related: export-pdf-one-page-per-layer, put-plan-viewport-on-sheet, blank-page-to-printed-a3-sheet, publish-sheets-to-pdf
---

A PDF of a sheet is at true scale when its page is the sheet's own paper size and nothing is resized to fit. A plan viewport at 1:50 is then 1:50 on the PDF, the same as on paper. This shows you how to export one sheet that way.

The steps start from a sheet with a plan viewport at 1:50, made as in [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md). The plan is three rooms, 9 m by 6 m.

## Steps

1. Put the plan on a sheet: choose **View › Create Viewport…**, leave **Create on Layer** on **New Sheet Layer**, type `50` under **Scale 1:**, and click **OK**. The sheet is **Sheet-1**, and it is the active layer.

   ![The sheet Sheet-1 with the plan in its viewport at 1:50, the viewport marked](img/export-sheet-pdf-true-scale-2.webp)

2. Choose **File › Export › Export PDF…**.
3. Click **Active layer**. Only **Sheet-1** is ticked, and **Design Layer-1** is left out, so the PDF has the sheet alone.

   ![The Export PDF dialog with Active layer clicked, Sheet-1 ticked and Design Layer-1 unticked, Fit to page on Layer size and Export marked](img/export-sheet-pdf-true-scale-1.webp)

4. Leave **Use visible classes only** ticked, and leave **Fit to page** on **Layer size**. Click **Export**. The browser saves the PDF as a download.
5. Open the PDF. It has one page, the size of the sheet's paper, with the three rooms drawn in the middle at 1:50. A 9 m wall measures 180 mm on the page.

## Tips

- Measure the PDF to check the scale. At 1:50 a 9 m wall is 180 mm long on the page, so a ruler on a printout should agree.
- If you pick a paper size under **Fit to page**, the page is fitted to that paper and the drawing is no longer at 1:50 on it. Leave it on **Layer size** for true scale.
- To make a PDF of several sheets at once, use **All sheets** in the dialog, or see Publish sheets to PDF in the related tutorials.

## Limits

- Check the PDF at its own size, not zoomed to fit, when you measure it.
- Rodeo's files have not yet been opened in Vectorworks. Check a PDF against paper before you send it on.
