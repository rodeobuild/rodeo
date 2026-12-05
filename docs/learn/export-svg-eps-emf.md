---
title: Export a drawing as SVG, EPS or EMF
summary: Save the drawing as an SVG, an EPS or a Windows metafile (EMF), keeping its lines, fills and line weights as vectors.
kind: how-to
area: import-export
level: beginner
time: 2 min
menu: File › Export › Export SVG…
keywords: export svg, export eps, encapsulated postscript, export emf, metafile, vector export, illustrator file
related: export-png-jpeg-tiff, export-dxf-for-autocad, import-picture-file
---

Use these formats when a drawing goes into a vector program, a printer's workflow or a web page and must stay sharp at any size. The lines and fills stay as shapes, not as pixels.

## Steps

1. Open the drawing you want to export. This one has a red circle and two rectangles, with fills and outlines of two weights.

   ![The drawing with three filled shapes, ready to export](img/export-svg-eps-emf-1.webp)

2. Choose **File › Export › Export SVG…**. The **Export** menu lists the three formats together: **Export SVG…**, **Export EPSF…** and **Export Metafile**.

   ![The Export menu with Export SVG…, Export EPSF… and Export Metafile marked](img/export-svg-eps-emf-2.webp)

3. Click **Export SVG…**. A small window opens, titled **Export SVG**. It has one row, **Version**, showing **SVG 1.1** greyed out: that is the one version Rodeo writes. Click **OK**, and the browser saves the file.

4. For an EPS, choose **File › Export › Export EPSF…**, click it, and click **OK** in the window, which shows **EPSF 3.0** greyed out.

5. For a Windows metafile, choose **File › Export › Export Metafile** and click it.

## Tips

- EPS and EMF write the layers that are on, at the active layer's scale, so hide what you do not want in the picture first.

## Limits

- EPS leaves out images and drop shadows. Its see-through colours are mixed with white.
- EMF leaves out pictures, hatched fills and clipping, and draws dashed lines solid. Its text is set in Arial.
- For a picture made of pixels, use [Export a drawing as a PNG, JPEG or TIFF](export-png-jpeg-tiff.md). The export menu is described in [Importing, exporting and printing](../guide/import-export.md#exporting-2d-drawings-and-images).
