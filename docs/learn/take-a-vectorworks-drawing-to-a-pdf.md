---
title: Take a Vectorworks drawing through to a PDF
summary: Open a Vectorworks drawing, put its plan on a new sheet at 1:50, and export the sheet as a PDF with File › Export › Export PDF….
kind: tutorial
area: coming-from
level: intermediate
time: 10 min
menu: File › Export › Export PDF…
keywords: vectorworks to pdf, export vectorworks drawing to pdf, vwx to pdf, print vectorworks sheet, sheet pdf, plan pdf, vectorworks sheet export, put plan on sheet
related: put-plan-viewport-on-sheet, print-your-first-drawing, open-vwx-file-in-browser
---

If you have a plan in a Vectorworks file and need it as a PDF to send or print, this is the route: open the drawing, put the plan on a sheet, and export the sheet. The sheet is what the PDF shows. The plan stays on the drawing's design layer, so you can change it later and export again.

The picture at the top is the sheet after the steps: the plan drawn at 1:50 in the middle of an A3 page.

![The plan at 1:50 in the middle of the sheet's A3 page](img/take-a-vectorworks-drawing-to-a-pdf-3.webp)

## What you need

A Vectorworks drawing (`.vwx`) on your computer. The steps use a plan of one room on its design layer. Any drawing with a plan in it will do. If you have not opened a Vectorworks file in Rodeo before, read [Open a Vectorworks file in your browser](open-vwx-file-in-browser.md) first; it says which versions open as they are and which are converted.

## Steps

1. Choose **File › Open…** and choose your file in the dialog your browser shows. The drawing opens in a new tab. A card may offer **Work Like Vectorworks** after a few seconds. Choose **Not now**.

   ![The drawing open in its own tab, with the plan of one room](img/take-a-vectorworks-drawing-to-a-pdf-1.webp)

2. Choose **View › Create Viewport…**. The **Create Viewport** dialog opens with the drawing's scale in it.

3. Leave **Viewport Name** as it is. Leave **Create on Layer** on **New Sheet Layer**, so the viewport goes on a sheet of its own. Under **Scale 1:**, type `50`. Leave the design layer's list at **Visible**, so its objects are drawn in the viewport.

   ![The Create Viewport dialog with New Sheet Layer chosen and the scale set to 50](img/take-a-vectorworks-drawing-to-a-pdf-2.webp)

4. Click **OK**. Rodeo makes a sheet layer called **Sheet-1**, puts the viewport on it, and draws the plan inside it at a fiftieth of its size. The plan is small on the page, because a 6 m room at 1:50 is 120 mm across.

   ![The sheet with the plan drawn small inside its viewport](img/take-a-vectorworks-drawing-to-a-pdf-3.webp)

5. Choose **File › Export › Export PDF…**.

   ![The Export menu with Export PDF… picked out](img/take-a-vectorworks-drawing-to-a-pdf-4.webp)

6. In the **Export PDF** dialog, click **All sheets**. Only **Sheet-1** should be ticked. The count at the top right says how many layers are picked. Leave **Use visible classes only** ticked, and leave **Fit to page** as it is, so each sheet prints at its own size.

   ![The Export PDF dialog with All sheets chosen, Sheet-1 ticked, and Export marked](img/take-a-vectorworks-drawing-to-a-pdf-5.webp)

7. Click **Export**. The browser saves the PDF as a download.

## What the PDF holds

A sheet layer prints on its own page at 1:1, unless you pick a paper size, so the page is the sheet's size and the plan keeps its scale of 1:50 on it. The sheet in this tutorial has the default page of the drawing, A3 landscape in a metric drawing. To choose another paper, use **File › Page Setup…**. The page is drawn as an outline centred on the sheet's origin.

Text is set in Helvetica, bold or oblique as it is in the drawing, and narrow fonts are set narrow. Images and viewport renders go in as images, JPEG as they are and PNG with their transparency.

Open the PDF and look at it before you send it or print it.

## Tips

- To change the scale of the plan on the sheet, select the viewport and type a new value under **Scale** in **Object Info**. Edits to the design layer show in the viewport as you make them, so you can export again without redrawing. [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md) covers viewports in more detail.
- To print the sheet rather than keep a PDF, choose **File › Print…** instead. [Print your first drawing](print-your-first-drawing.md) shows the print dialog.
- If you want the PDF to show more than the sheet, tick the design layer in the **Export PDF** dialog as well. Each design layer then gets its own page at its scale.
- The steps do not change your original file. Leave the original as it is until you have checked the PDF.

## Limits

- The PDF holds the layers you tick. Hidden classes are left out unless you untick **Use visible classes only**.
- Section, elevation and detail viewports are drawn once from the model, and need **View › Update Selected Viewports** when the model changes. This tutorial makes a plan viewport, which updates by itself.
