---
title: What survives a round trip to Vectorworks
summary: What Rodeo keeps when it opens a Vectorworks drawing and saves it back, what it does not read yet, and why to keep the original until the copy is checked.
kind: concept
area: files
level: intermediate
time: 4 min
menu: File › Save
keywords: round trip, vectorworks round trip, vwx save back, keep original, what gets lost, vectorworks compatibility, check saved copy
related: how-rodeo-keeps-vectorworks-files-intact, open-vwx-file-in-browser, edit-vectorworks-file-and-save-back, save-a-drawing-and-find-it-again
---

A round trip is a drawing going out of Vectorworks, being worked on in Rodeo, and coming back to Vectorworks as a file. Rodeo keeps what it reads from the file. What it does not read, it cannot keep. And the files it writes have not yet been opened in Vectorworks, so a round trip is not finished until you have checked the result there.

## An example

Open a Vectorworks drawing with **File › Open…**, then choose **File › File Info…**. The dialog lists what the file holds and the versions it names.

![The File Info dialog for a drawing, with the Vectorworks version it was last saved with picked out](img/concept-round-trip-vectorworks-1.webp)

The **Created with** and **Last saved with** lines are the versions the file names. Rodeo keeps those names when you save, so the file still says which Vectorworks wrote it. **Contents** counts the layers, classes, objects and resources. Write these numbers down before you change anything: when you open the saved copy in Vectorworks, the same counts are the first thing to check.

Now choose **File › Save**, or **File › Save a Copy As…**.

![The File menu with Save and Save a Copy As… picked out](img/concept-round-trip-vectorworks-2.webp)

**Save** writes the drawing back to the file it came from. **Save a Copy As…** writes the drawing as it stands to a new file, and the window goes on working on its own. Use a copy while you are still testing.

## What does not come back

Anything Rodeo does not read when it opens a file is not in the drawing, so it is not in the file you save. Which parts those are depends on the version the file was saved in, and [How Rodeo keeps your Vectorworks files intact](how-rodeo-keeps-vectorworks-files-intact.md) lists them. In short: the older the version, the more is left out, from images and worksheets to the data attached to objects. The guide's [Files](../guide/files.md#opening-and-saving) page lists each format in full.

## What Rodeo writes

- Where the browser allows it, **Save** writes the drawing back to the same file. In other browsers, **Save** downloads a copy instead, and the original stays where it was.
- For a file saved by Vectorworks 2018 or 2019, or in the 2013, 2016 or 2017 format, **Save** asks where to write. The original file stays as it was.
- Nothing Rodeo writes has yet been opened in Vectorworks. Keep your original. Open the saved copy in Vectorworks, or in the free Vectorworks Viewer, and compare it with the original before you rely on it.

## When to use which

Use the round trip when the drawing is a Vectorworks file you want to keep working on, in Vectorworks or in Rodeo. When someone needs a printable copy, or a file for another program, export instead: **File › Export › Export PDF…** writes the drawing as a PDF, and **File › Export › Export DXF** writes a DXF. An export is a different file from the drawing, so keep the Vectorworks file as the one you work from.

## Tips

- The dot on the drawing's tab shows whether there are changes still to save. [Save a drawing and find it again](save-a-drawing-and-find-it-again.md) explains the rest.
