---
title: Take a Vectorworks file out, edit it and save it back
summary: Open a Vectorworks drawing in Rodeo, add a window to a wall and rename a room, then save the change back to the file and check the tab shows it is saved.
kind: tutorial
area: files
level: intermediate
time: 10 min
menu: File › Open…
tool: Window (Building Shell)
keywords: edit vectorworks file, open vwx and save, change vectorworks drawing in browser, save vwx back, save as vectorworks file, edit plan online
related: open-vwx-file-in-browser, concept-round-trip-vectorworks, save-a-drawing-and-find-it-again
---

This takes a Vectorworks drawing out of its file, changes it in Rodeo, and saves the change back, so the file has the new version in it. You will open the file, add a window to a wall, rename a room, and save. It takes about ten minutes.

The picture at the top is the plan at the end, with a window in the top wall and the room named Kitchen.

![The plan with a window added to the top wall and the room renamed Kitchen](img/edit-vectorworks-file-and-save-back-5.webp)

## What you need

A Vectorworks drawing (`.vwx`) on your computer, and a straight wall in it with room to add a window. Rodeo opens files saved by Vectorworks 2020 or later as they are, and converts older ones as [Open a Vectorworks file in your browser](open-vwx-file-in-browser.md) describes.

Keep a copy of the file before you start. Rodeo's files have not yet been opened in Vectorworks, so keep the original until you have checked the saved copy in Vectorworks or the free Vectorworks Viewer.

## Steps

1. Choose **File › Open…** and choose your file in the dialog your browser shows. The drawing opens in a new tab, named after the file. A card may offer **Work Like Vectorworks** a few seconds later. Choose **Not now** to keep Rodeo's layout.

   ![The drawing open in its own tab, with the plan of one room](img/edit-vectorworks-file-and-save-back-1.webp)

2. Click **Tool sets** at the end of the tool row in the top bar, then choose **Building Shell › Window**.

   ![The tool sets menu with Building Shell picked out, and Window in its list](img/edit-vectorworks-file-and-save-back-2.webp)

3. Click the top wall, just inside the room, where you want the window. The window is cut into the wall. Press <kbd>Esc</kbd> to stop the Window tool.

   ![The top wall with the new window in it, marked](img/edit-vectorworks-file-and-save-back-3.webp)

   A window needs a straight wall. Clicking where the opening would run past the end of the wall, or into another opening, is refused with a message.

4. Click **Select**, the arrow among the tools in the top bar, so that clicking picks things again. Click the room's name on the drawing. **Object Info** on the right shows the text, and its words are in the box marked **Content**.

   ![Object Info for the text, with the Content box marked](img/edit-vectorworks-file-and-save-back-4.webp)

5. Click in the **Content** box, press <kbd>⌘A</kbd> to select the words, and type the new name. Press <kbd>Tab</kbd> to leave the box. The name changes on the drawing.

6. Choose **File › Save**.

   ![The File menu with Save picked out](img/edit-vectorworks-file-and-save-back-6.webp)

   In Chrome or Edge, **Save** writes the change back to the file you opened. In other browsers, **Save** downloads a copy of the drawing instead, and your original stays as it was. For a file saved by Vectorworks 2018 or 2019, or in the 2013, 2016 or 2017 format, **Save** asks where to write, so the original file stays as it was. Either way, keep the file you save until you have checked it in Vectorworks.

7. Look at the tab. Its dot shows unsaved changes. Once the save has gone through, the tab shows a close button, and the dot is gone.

   ![The tab of the drawing with no unsaved dot, after saving](img/edit-vectorworks-file-and-save-back-7.webp)

## Tips

- <kbd>⌘Z</kbd> takes back the last change, so you can undo a window that is in the wrong place before you save.
- To keep the drawing as it was, and save the edited version as a second file, choose **File › Save a Copy As…**. The window goes on working on the drawing, so you can keep editing it.
- Rodeo keeps a copy of a drawing with unsaved changes in the browser every 5 minutes. If the tab closes before you save, the copy is offered back when Rodeo starts.
- If you change a drawing and then want to open it again in Vectorworks, check the room names, the counts in **File › File Info…**, and the windows and doors first. The [round trip concept](concept-round-trip-vectorworks.md) explains what Rodeo keeps and what it does not read.

## Limits

- Rodeo's files have not yet been opened in Vectorworks. Check the saved copy in Vectorworks, or in the free Vectorworks Viewer, before you rely on it.
- For a file saved by Vectorworks 2018 or 2019, the data attached to objects (record fields and plug-in settings) and the wall and slab styles are not read yet. For the 2013, 2016 and 2017 formats, images, worksheets, textures and the data attached to objects are not read. Check those parts in Vectorworks, not in Rodeo.
- A window goes into a straight wall only. Round walls take none yet.
