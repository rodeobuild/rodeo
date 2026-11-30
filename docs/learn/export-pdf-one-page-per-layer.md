---
title: Export a PDF with one page per layer
summary: Export a drawing as a PDF with each design layer on its own page at that layer's scale, by choosing the layers in the Export PDF dialog.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export PDF…
keywords: pdf per layer, one page per layer, export pdf layers, separate pages, layer pdf, design layer pdf
related: take-a-vectorworks-drawing-to-a-pdf, export-png-jpeg-tiff, export-svg-eps-emf
---

Use this when each layer of a drawing needs its own page, for example a plan on one page and a furniture layer on another. Rodeo writes one page for each design layer you choose, drawn at that layer's scale.

## Steps

1. Draw on the first design layer, then make a second one. Here the first layer holds a room at 1:100, and the second layer, at 1:50, holds a small rectangle in orange.

   ![The Navigation palette with Design Layer-1 and Design Layer-2 listed, Design Layer-2 active](img/export-pdf-one-page-per-layer-1.webp)

2. Choose **File › Export › Export PDF…**.

   ![The Export submenu with Export PDF… picked out](img/export-pdf-one-page-per-layer-2.webp)

3. In the **Export PDF** dialog, click **Visible design layers**. Each design layer that is visible is ticked, and the count at the top right reads **2 of 2 selected**. Leave **Use visible classes only** ticked.

   ![The Export PDF dialog with Visible design layers chosen, both layers ticked and Export marked](img/export-pdf-one-page-per-layer-3.webp)

4. Click **Export**. The browser saves the PDF as a download. Open it: it has two pages, the first for Design Layer-1 and the second for Design Layer-2, each at its own scale.

## Tips

- To leave a layer out, untick it in the list before you click **Export**.
- **Fit to page** is set to the layer's own size by default. Picking a paper size there fits each page to that paper instead.

## Limits

- Each design layer gets a page. To put several layers on one page, put them on a sheet with a viewport: see [Take a Vectorworks drawing through to a PDF](take-a-vectorworks-drawing-to-a-pdf.md).
- Text is set in Helvetica, and images go in as pictures.
