---
title: Publish a set of sheets to PDF
summary: Put two sheets of one drawing into a single PDF, one page for each sheet, at the scales they were drawn at.
kind: tutorial
area: sheets-publishing
level: intermediate
time: 10 min
menu: File › Publish…
keywords: publish pdf, sheet set pdf, several sheets pdf, pdf of sheets, publish drawings, sheet set, issue set, multi page pdf
related: export-sheet-pdf-true-scale, put-plan-viewport-on-sheet, blank-page-to-printed-a3-sheet, publish-saved-views-to-pdf
---

When a drawing has more than one sheet, you usually send them out together as one set. **File › Publish…** writes the sheets you choose into one PDF, with a page for each sheet. This tutorial makes two sheets of the same plan, one at 1:50 and one at 1:100, and publishes them as a single PDF.

The plan is three rooms, 9 m by 6 m, drawn on **Design Layer-1**. It is the same drawing on both sheets, so each sheet shows it at its own scale.

## What you will make

A PDF of two pages. The first page is **Sheet-1**, with the plan at 1:50, and the second is **Sheet-2**, with the same plan at 1:100. Each page is the size of its sheet.

## What you need

A drawing with the plan on its design layer. Draw it with the **Wall** or **Rectangle** tools, or use any plan you have. The steps below assume the three rooms are already there.

## Stages

### 1. Make the first sheet

1. Choose **View › Create Viewport…**. Leave **Create on Layer** on **New Sheet Layer**, type `50` under **Scale 1:**, and click **OK**. Rodeo makes **Sheet-1** and puts the plan on it at 1:50.

   ![The sheet Sheet-1 with the plan in its viewport at 1:50, the viewport marked](img/publish-sheets-to-pdf-3.webp)

### 2. Make the second sheet

2. Choose **View › Create Viewport…** again. Under **Create on Layer**, choose **New Sheet Layer**. Type `100` under **Scale 1:**, and click **OK**. Rodeo makes **Sheet-2**, with the plan at 1:100.

   ![The sheet Sheet-2 with the same plan at 1:100, the viewport marked](img/publish-sheets-to-pdf-4.webp)

3. Choose **Window › Palettes › Sheet Layers**. The Navigation palette opens on its **Sheets** tab, which lists **Sheet-1** and **Sheet-2**, each with a count of the objects on it. This is the list you publish from.

   ![The Sheets tab of the Navigation palette listing Sheet-1 and Sheet-2](img/publish-sheets-to-pdf-2.webp)

### 3. Publish the sheets

4. Choose **File › Publish…**. The **Publish** dialog lists every layer, with **2 of 3 selected**. **Sheet-1** and **Sheet-2** are ticked, and **Design Layer-1** is not, so the PDF has only the two sheets.

   ![The Publish dialog with Sheet-1 and Sheet-2 ticked, Design Layer-1 unticked, and Format, Fit to page and Publish marked](img/publish-sheets-to-pdf-1.webp)

5. Leave **Format** on the option that writes one PDF with a page for each layer. Leave **Fit to page** on **Layer size**, so each page is its sheet's own size. Leave **Use visible classes only** ticked.
6. Click **Publish**. The browser saves the PDF as a download. Open it: page one is **Sheet-1** at 1:50, and page two is **Sheet-2** at 1:100.

## Tips

- To publish the same set again, open the dialog and click **Save Set…** under **Publishing set**. The set keeps your choice of layers and options under a name, for this drawing in this browser, so you can pick it from the list next time.
- To publish a single sheet, untick the other sheet before you click **Publish**. [Export one sheet as a PDF at true scale](export-sheet-pdf-true-scale.md) does the same from **File › Export › Export PDF…**.
- Choose a paper size under **Fit to page** only if you want every page fitted to that paper. Then the drawing is no longer at its scale on the page.

## Limits

- The PDF is one file. For a file of each sheet, choose the other format in the dialog's **Format** list, and each sheet is written as its own file.
- Rodeo's files have not yet been opened in Vectorworks. Check a PDF against paper before you send it on.
