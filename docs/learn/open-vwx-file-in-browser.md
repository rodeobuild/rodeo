---
title: Open a Vectorworks file in your browser
summary: Open a Vectorworks drawing (.vwx) in Rodeo with File › Open…, and see which versions open as they are, which are converted and what is not read yet.
kind: how-to
area: files
level: beginner
time: 2 min
menu: File › Open…
keywords: open vwx, vectorworks file, open vectorworks drawing, vectorworks in browser, vwx viewer, open .vwx online
related: open-a-drawing-you-already-have, concept-round-trip-vectorworks, edit-vectorworks-file-and-save-back
---

Use this when you have a drawing saved by Vectorworks and want to look at it, measure it or change it in Rodeo. Opening it does not change the file on your computer.

## Steps

1. Choose **File › Open…**, or press <kbd>⌘O</kbd>.

   ![The File menu with Open… picked out](img/open-vwx-file-in-browser-1.webp)

2. Choose your file in the dialog your browser shows. The drawing opens in a new tab, named after the file without its `.vwx`. Your first drawing stays open in its own tab beside it.

   ![The drawing open in its own tab, beside the Untitled tab](img/open-vwx-file-in-browser-2.webp)

## Which versions open

Files saved by Vectorworks 2020 or later open as they are.

A file saved by Vectorworks 2018 or 2019, or in the Vectorworks 2013, 2016 or 2017 format, opens converted to the current format, in the file's units. When you save it, Rodeo asks where to write, so the original file stays as it was.

A file in any other layout is refused, and the message says the year it was saved in.

If a file will not open, a card over the drawing says why. You can give your email there so you hear when a fix lands. See [Files](../guide/files.md#when-a-file-doesnt-open).

## Tips

- You can also drop the file on the Rodeo window.
- The first time you open a file from another application, a small card offers that application's layout, such as **Work Like Vectorworks**. Choose **Not now** to keep Rodeo's own layout. The card is offered once in each browser.
- To open a drawing that is not a Vectorworks file, such as a DWG, a Revit project or a SketchUp model, see [Open a drawing you already have](open-a-drawing-you-already-have.md).

## Limits

- For a file saved by Vectorworks 2018 or 2019, the data attached to objects (record fields and plug-in settings) and the wall and slab styles are not read yet.
- For a file in the 2013, 2016 or 2017 format, images, worksheets, textures and the data attached to objects are not read.
- Rodeo's files have not yet been opened in Vectorworks. Keep your original, and check any edited copy in Vectorworks or the free Vectorworks Viewer before you rely on it. [Save a drawing and find it again](save-a-drawing-and-find-it-again.md) explains how saving works.
