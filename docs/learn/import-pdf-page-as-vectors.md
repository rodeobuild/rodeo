---
title: Import a PDF page as lines and text
summary: Place one page of a PDF in a drawing as lines, fills and text you can select and edit, at a scale you choose, with File › Import › Import PDF….
kind: how-to
area: import-export
level: beginner
time: 3 min
menu: File › Import › Import PDF…
keywords: import pdf, pdf to cad, pdf lines, pdf vectors, trace pdf, pdf plan, pdf into drawing
related: bring-a-pdf-artwork-into-rodeo, import-picture-file, export-pdf-one-page-per-layer
---

Use this when a plan or sheet exists only as a PDF and you want its lines and words in your drawing, to draw over or measure. **File › Import › Import PDF…** places one page as vector objects, so its lines stay sharp at any zoom, and its text stays text.

The example is a small room plan in a PDF with a door, a window and a dimension.

## Steps

1. Choose **File › Import › Import PDF…**.

   ![The Import submenu with Import PDF… picked out](img/import-pdf-page-as-vectors-1.webp)

2. Choose your `.pdf` file in the dialog your browser shows. The **Import PDF** window asks for the **Scale 1:**, which starts at 100. Leave it at 100 if the page was drawn at 1:100. Leave **Line work and fills** and **Text** ticked to bring in both, or untick **Text** to leave the words out.

   ![The Import PDF window with the Scale 1: field marked, and its Line work and fills and Text boxes ticked](img/import-pdf-page-as-vectors-2.webp)

3. Click **Import**. The page comes in at its paper size, centred in the view, as one group. Choose **View › Fit to Objects** to see all of it.

   ![The room plan from the PDF in the drawing, with its lines, door, window, the words Living room and the dimension 6000](img/import-pdf-page-as-vectors-3.webp)

## Tips

- The page comes in as one group and one undo step. To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- Turned pictures, pictures in other formats (CMYK, JPEG 2000, stencil masks), shadings and clipping are left out, and the import says how many.
- An encrypted PDF is refused.
- The guide's [Import PDF](../guide/import-export.md#import-pdf) section lists the rest.
