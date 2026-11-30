---
title: Draw a dimensioned furniture detail
summary: Draw a table top to size, dimension its width, call out its finish with a note, and set the note's font and size.
kind: tutorial
area: text-dimensions
level: intermediate
time: 5 min
tool: Dimension, Callout (Dims/Notes)
keywords: furniture detail, dimensioned detail, table detail, callout, dimension, detail drawing, annotated detail
related: dimension-a-line, add-a-callout-with-a-note, format-selected-text
---

A detail drawing shows one piece of furniture or a fitting larger than the plan, with its sizes and a note on what it is made of. Use one when a plan is too small to show the piece clearly. This tutorial draws a table top 1200 mm wide, dimensions it, and adds a callout that names the finish.

![The finished detail: a table top, its 1200 dimension and the note Oak top, solid in bold Georgia](img/draw-a-dimensioned-furniture-detail-4.webp)

## What you need

- A new drawing. It opens at the layer scale of 1:100 in millimetres, which is what the sizes here are in.

Nothing else is needed. The tutorial draws the table top itself.

## Steps

### 1. Draw the table top

1. Choose the **Rectangle** tool from the top bar.

2. Drag from the origin out to 1200 mm across and 800 mm up. The top is a rectangle 1200 by 800 mm.

### 2. Dimension the width

1. Click **Tool sets**, then choose **Dims/Notes**, and click **Dimension**. The Mode bar shows **Linear** picked, which is the kind you want for a width.

   ![The Mode bar for the Dimension tool, with Linear picked](img/draw-a-dimensioned-furniture-detail-1.webp)

2. Click the bottom left corner of the top, then the bottom right corner.

3. Move the pointer below the top and click. The dimension is placed with its value, 1200.

### 3. Call out the finish

1. Click **Tool sets**, then **Dims/Notes**, and choose **Callout**.

2. Click on the top, where the leader should point.

3. Click to the right, where the note should sit.

4. Type **Oak top, solid**, then press <kbd>Enter</kbd>. The note is drawn with its leader.

### 4. Set the note's font and size

A callout is a group, so you pick its text inside the group. Hold <kbd>⌘</kbd> as you click it.

1. Choose the **Select** tool, then <kbd>⌘</kbd>-click the note's text. Its frame turns blue.

2. Choose **Text › Format Text…**.

   ![The Text menu with Format Text… picked out](img/draw-a-dimensioned-furniture-detail-2.webp)

3. Choose **Georgia** from **Font**, type **14** in **Size**, and tick **Bold** under **Style**.

   ![The Format Text dialog with Georgia, 14 pt and Bold set](img/draw-a-dimensioned-furniture-detail-3.webp)

4. Click **Format**. The note changes at once. Press <kbd>Esc</kbd> twice to leave the group and clear the selection.

## Tips

- Dimension the widths and depths you will need on site first, then the callouts, so the notes do not sit on top of the dimension lines.
- Format Text works on every selected text at once, so a set of notes can share one font and size. See [Change the font, size and style of text](format-selected-text.md).
- To change the note again later, select it the same way and repeat step 4.

## What to try next

- Draw a row of drawer fronts beside the top and dimension them with a chain. In the Dimension tool, key <kbd>2</kbd> makes a chain: each further click dimensions on from the last point, and <kbd>Enter</kbd> ends it.
- Mark where the detail is taken from on its plan with a section marker (Dims/Notes), once you have the plan open.

## Limits

- The top is a plain rectangle with no fill. Give it a fill from Object Info if the surface should show.
