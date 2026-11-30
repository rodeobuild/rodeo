---
title: Export a drawing as a PNG, JPEG or TIFF
summary: Save the drawing as a PNG, JPEG, TIFF or BMP picture at a chosen resolution, in colour or greyscale.
kind: how-to
area: import-export
level: beginner
time: 2 min
menu: File › Export › Export Image File…
keywords: export png, export jpeg, export tiff, save as image, picture of drawing, bitmap export, export bmp
related: export-svg-eps-emf, export-dxf-for-autocad, import-picture-file
---

Export Image File writes the drawing as a picture, for a document, a website or a message. You choose the file type, the resolution and whether it is in colour.

## Steps

1. Choose **File › Export › Export Image File…**.

   ![The Export menu with Export Image File… picked out](img/export-png-jpeg-tiff-1.webp)

2. In the **Export Image File** dialog, leave **Export area** on **All visible objects** to get the whole drawing, or choose **Current view** to get only what the window shows. Set **Resolution** in dpi. The line under the options gives the size on paper and the picture's size in pixels.

3. Under **File type**, choose **PNG**, **JPEG**, **TIFF** or **BMP**. Under **Color**, choose **Full color**, **Grayscale** or **Black and white**.

   ![The Export Image File dialog with JPEG chosen, and JPEG quality shown](img/export-png-jpeg-tiff-3.webp)

4. For a JPEG, set **JPEG quality** to **Maximum**, **High**, **Medium** or **Low**. A higher quality makes a bigger file.

5. Click **Export**. The picture is saved as a file, with the drawing's fills and line weights in it.

   ![The Export Image File dialog with the File type, Color and Export button marked](img/export-png-jpeg-tiff-2.webp)

## Tips

- For a picture with a transparent background, tick **Save Alpha Channel** with a PNG or TIFF.
- The longer side of the picture is capped at 8000 pixels, whatever the resolution.

## Limits

- Export Image File writes the drawing at the layer's scale.
- SVG, EPS and metafile files are covered in [Export a drawing as SVG, EPS or EMF](export-svg-eps-emf.md). The whole export is described in [Importing, exporting and printing](../guide/import-export.md#exporting-2d-drawings-and-images).
