---
title: Place a photo or picture in a drawing
summary: Place a PNG or JPEG picture in a drawing with File › Import › Import Image File(s)…, choose how it is compressed, and fit the view to it.
kind: how-to
area: import-export
level: beginner
time: 2 min
menu: File › Import › Import Image File(s)…
keywords: import image, place photo, insert picture, jpeg in drawing, png import, picture in plan, logo in drawing, image file
related: open-a-drawing-you-already-have, bring-a-pdf-artwork-into-rodeo, open-sketchup-skp-file
---

Use this to put a photo, a scanned sketch or a logo into a drawing, for example to trace over it or to show it on a sheet. Rodeo takes PNG and JPEG pictures, and GIF, WebP and BMP pictures come in as PNG.

## Steps

1. Choose **File › Import › Import Image File(s)…**.

   ![The Import submenu with Import Image File(s)… picked out](img/import-picture-file-1.webp)

2. Choose your picture in the dialog your browser shows. The **Image Import Options** dialog opens. It asks once for all the pictures you chose, and says what the picture is, for example `photo.jpg, 2048 × 1536 pixels`.

3. In **Image Import Options**, leave **Compression Method** as **PNG**, or choose **JPEG**. The line under it says how big each would make the file. Untick **Import as black and white** unless you want every pixel to be black or white.

   If the picture has transparent parts, **Import alpha channel** keeps them. Without it, the picture is laid on white.

   ![The Image Import Options dialog with PNG chosen](img/import-picture-file-2.webp)

4. Click **OK**. The picture is placed in the middle of the view and is selected. Its position is in **Object Info**, under **Image**.

5. Choose **View › Fit to Objects** (<kbd>⌘6</kbd>) to see the whole picture in the window.

   ![The picture in the drawing, fitted to the window and selected](img/import-picture-file-3.webp)

## Tips

- A picture is placed at 72 dpi, so one pixel is one point on paper. To move the picture, select it and type its **X** and **Y** under **Image** in **Object Info**.
- Pictures dropped on an open drawing come in the same way. A new blank drawing takes pictures too.
- Several pictures go in a row across the middle of the view, all selected, and one undo takes them all away.
- To place a picture you have copied to the clipboard, choose **Edit › Paste as Bitmap** instead. It places the picture on the drawing, as the import does. After copying objects in the drawing, **Paste as Bitmap** draws them as one picture, with their fills and line weights, and places it exactly over them.
- A picture made with **File › Export › Export Image File…** has the drawing's fills and line weights, so a logo you export comes back in with its colours.
- To undo the import, press <kbd>⌘Z</kbd>.

## Limits

- Rodeo places the picture as it is. It does not trace it or clean it up.
- A picture that is part of a PDF comes in with **File › Import › Import PDF…** instead. See [Bring a PDF artwork into Rodeo](bring-a-pdf-artwork-into-rodeo.md).
