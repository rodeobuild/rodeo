---
title: Copy objects from one drawing into another
summary: Select objects in one drawing, copy them, open a second drawing in a new tab, and paste them in at the same place.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Edit › Paste in Place
keywords: copy between drawings, paste into another file, two drawings, tabs, copy and paste, merge drawings
related: draw-a-rectangle, draw-a-dimensioned-bracket
---

Use this to bring part of one drawing into another, such as a detail or a standard shape. Copy and paste go through the system clipboard, so they also work between files. Each drawing you open has a tab of its own.

## Steps

1. Select the objects to copy. Choose the **Select** tool, then drag a box round them.
2. Choose **Edit › Copy** (<kbd>⌘C</kbd>).
3. Choose **File › New**. A second drawing opens in a new tab above the drawing, and the first stays in its own tab.

   ![The Edit menu open in the new drawing, with Paste in Place picked out](img/copy-objects-into-another-drawing-1.webp)

4. Choose **Edit › Paste in Place** (<kbd>⌥⌘V</kbd>). The objects come in at the same coordinates they had in the first drawing.

   ![The two tabs, Untitled 1 and Untitled 2, with the three objects pasted into the second](img/copy-objects-into-another-drawing-2.webp)

## Paste or Paste in Place

- **Edit › Paste** (<kbd>⌘V</kbd>) moves the objects so that their middle is at the middle of the window. Use it when you want them somewhere new.
- **Edit › Paste in Place** keeps their coordinates, so a detail drawn at one spot is at the same spot in the other drawing.

Both are greyed out until something has been copied, in this drawing or in another open in the same browser.

## Tips

- Switch between tabs with a click, or with <kbd>←</kbd> and <kbd>→</kbd> once a tab has the focus.
- Each tab keeps its own undo, so a paste is undone in the drawing it went into.
- To keep the new drawing, choose **File › Save As…** and give it a name.

## Limits

Walls, slabs, plug-in objects and lights copy only within their own drawing. Another drawing does not take them yet, so copy the plan lines and shapes around them instead, or place them again there.
