---
title: Publish saved views as PDF pages
summary: Save two views of a drawing, then publish them to one PDF with a page for each view, each showing what opening the view would show.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: File › Publish…
keywords: saved views pdf, publish views, view pages pdf, zoomed views pdf, save view, pdf of views, drawing views pdf
related: publish-sheets-to-pdf, export-pdf-one-page-per-layer, set-layers-each-viewport-shows
---

A saved view keeps where the window looks, how far it is zoomed, and the active layer and class. **File › Publish…** can write saved views into a PDF, one page for each view, after any layers you choose. Use it to send out a drawing's areas without making sheets for them.

The steps use a plan of three rooms on **Design Layer-1**, and two saved views: **Whole plan** and **Left room**.

## Steps

1. Zoom so the whole plan is in the window, then choose **View › Save View…**. Type `Whole plan` under **View name**, and click **Save**.

   ![The Save View dialog with View name set to Whole plan, and Restore layer and class visibility marked](img/publish-saved-views-to-pdf-1.webp)

   Leave **Restore layer and class visibility** unticked for this one.

2. Zoom in on the left room. Choose **View › Save View…** again, type `Left room`, and click **Save**.
3. Choose **File › Publish…**. The dialog lists the design layers, then **Saved views** with a count of the views ticked. Both views are listed, each with the number of layers it shows.
4. Untick **Design Layer-1**, so the PDF has the views only. Tick **Whole plan** and **Left room**. The count reads **2 of 2 selected**.

   ![The Publish dialog with Design Layer-1 unticked, Whole plan and Left room ticked, and Publish marked](img/publish-saved-views-to-pdf-2.webp)

5. Click **Publish**. The browser saves the PDF as a download. It has two pages, the first showing the whole plan, and the second showing the left room. Each page is cropped to the area the view showed on the canvas, at its size.

## Tips

- To keep a set of views and layers for next time, click **Save Set…** under **Publishing set** in the dialog. The set is kept under its name, in this browser, for this drawing.
- If a view should show fewer layers, hide them before you save the view, and tick **Restore layer and class visibility**.

## Limits

- Each page is cropped to the area the view shows on the canvas at the size it is when you publish, so a view that is zoomed far out makes a small page.
- Rodeo's files have not yet been opened in Vectorworks. Check a PDF against the drawing before you send it on.
