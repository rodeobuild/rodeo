---
title: Bring a PDF artwork into Rodeo
summary: Import one page of a PDF as lines, fills, text and pictures with File › Import › Import PDF…, choose its scale and check what came in.
kind: how-to
area: coming-from
level: intermediate
time: 5 min
menu: File › Import › Import PDF…
keywords: import pdf, pdf into drawing, pdf to cad, pdf artwork, pdf line work, convert pdf to drawing, pdf vector import
related: import-picture-file, take-a-vectorworks-drawing-to-a-pdf, open-sketchup-skp-file
---

Use this when artwork or a drawing arrives as a PDF and you want its lines and text in a drawing, so you can select them, move them to scale and draw over them. The page comes in as vector objects, which stay sharp when you zoom in.

## Steps

1. Choose **File › Import › Import PDF…**.

   ![The Import submenu with Import PDF… picked out](img/bring-a-pdf-artwork-into-rodeo-1.webp)

2. Choose your PDF in the dialog your browser shows. The **Import PDF** dialog opens.

3. Under **Scale 1:**, leave `100` to place the page at the layer's scale, or type the scale you want. The page comes in at its paper size at that scale. Leave **Line work and fills** and **Text** ticked to bring both in. Untick one to leave it out.

   ![The Import PDF dialog with Scale 1: marked](img/bring-a-pdf-artwork-into-rodeo-2.webp)

4. Click **Import**. The page is placed in the middle of the view as one group, and the whole import is one undo step.

5. Choose **View › Fit to Objects** (<kbd>⌘6</kbd>) to see the page. The group is selected, so its outline shows the page's paper size and the shapes inside it.

   ![The imported page in the drawing, fitted to the window, with the group selected](img/bring-a-pdf-artwork-into-rodeo-3.webp)

## What comes in

- The page's line work and fills come in as lines and polygons, with holes kept, in the drawing's nearest colours and at their line weights.
- Its text comes in as text objects on their baselines, at their angles and sizes.
- Pictures on the page come in as image objects where they lie on the page, over or under the line work as the page paints them. A JPEG comes in as it is. Other pictures come in as PNG, and a JPEG with a transparent mask is composed into a PNG.

The import summary counts anything it leaves out.

## Tips

- The page comes in at its paper size at the scale you type, so a 297 mm page at 1:100 is 29.7 m across on the drawing. Choose the scale before you import.
- To move the group, drag it.
- Use <kbd>⌘Z</kbd> to take the whole import away if the scale is wrong, then import again.

## Limits

- Turned pictures, pictures in formats other than JPEG and PNG (such as CMYK, JPEG 2000 or stencil masks), inline pictures, shadings and clipping are left out. The import counts them.
- An encrypted PDF is refused.
- The import places one page of a PDF, as the guide's [Importing, exporting and printing](../guide/import-export.md#import-pdf) page describes.
