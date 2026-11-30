---
title: How Rodeo keeps your Vectorworks files intact
summary: What happens to a Vectorworks file when Rodeo opens it, which parts Rodeo does not read yet, and how saving leaves your original file alone.
kind: concept
area: files
level: beginner
time: 3 min
menu: File › Save As…
keywords: vwx, vectorworks file, open vectorworks, convert vectorworks, original file, keep file, save a copy
related: concept-round-trip-vectorworks, save-a-drawing-and-find-it-again, save-drawing-back-to-file, concept-formats-read-and-write
---

Rodeo opens a Vectorworks `.vwx` file as a drawing you can edit. It writes a file only when you save. For an older Vectorworks file, the save asks where to write, so the original stays where it was. This page says which files come in whole, which parts Rodeo does not read yet, and how to keep your original.

![The start screen, which says Rodeo opens Vectorworks files, with Open file… picked out](img/how-rodeo-keeps-vectorworks-files-intact-2.webp)

Open a file with **Open file…** on the start screen, or drop it anywhere on the window.

## Which versions open as they are

A file saved by Vectorworks 2020 or later opens as it is.

A file saved by Vectorworks 2018 or 2019, or in the Vectorworks 2013, 2016 or 2017 format, opens converted to the current format, in the file's own units. A file that a newer Vectorworks exported for one of those versions is converted the same way. Rodeo checks these readings on test drawings. Four drawings exported for Vectorworks 2018 each draw the same as the same drawing exported for 2022. One drawing exported for 2017 draws the same as the same drawing exported for 2021, in every layer and in 3D.

Files from before 2013 are refused, with the year they were saved in. No file saved by Vectorworks 2014 or 2015 has been tested. A file cut short, such as one that only partly downloaded, is refused with a message that says so.

## What Rodeo does not read yet

- **Vectorworks 2018 and 2019:** the drawing comes in whole, 2D and 3D, with its images, worksheets and textures. Not yet read: the data attached to objects (record fields and plug-in settings), and wall and slab styles.
- **Vectorworks 2013, 2016 and 2017:** images, worksheets, textures and the data attached to objects are not read.
- **Vectorworks 2016:** the test files held no rectangle, oval, arc, text, dimension or viewport. Those are read as Vectorworks 2013 wrote them where the record fits that layout, and left out where it does not.

The guide does not say whether these parts come back in a save. Keep the original file until you have checked the copy. [What survives a round trip to Vectorworks](concept-round-trip-vectorworks.md) explains what to check.

## Keep your original

Use these to keep the file you started from.

![The File menu with Save As… and Save a Copy As… picked out](img/how-rodeo-keeps-vectorworks-files-intact-1.webp)

- **Save** on a converted file asks where to write it. Give it a new name, and the original stays as it was.
- **File › Save a Copy As…** writes the drawing as it stands to a new file. The window goes on working on the file it had, with its unsaved changes.
- A save that fails leaves the file as it was, and your changes stay unsaved. Keep the drawing open until a save goes through.
- **File › Revert** reopens the saved file and drops the changes made since.

## Which to use

Use **Save** when the change is one you want in the file. Use **Save a Copy As…** when you want to try something and keep the file you started from.

For how to find a drawing again, see [Save a drawing and find it again](save-a-drawing-and-find-it-again.md). For saving a change back to its file, see [Save a drawing back to its file](save-drawing-back-to-file.md). For the full list of formats, see [Which formats Rodeo reads and which it writes](concept-formats-read-and-write.md).
