---
title: Draw a title block for a drawing sheet
summary: Place a sized sheet border with a title block for its project, sheet title, drawn by, date, scale and sheet number, in one click.
kind: tutorial
area: text-dimensions
level: intermediate
time: 10 min
tool: Title Block Border (Dims/Notes)
keywords: title block, sheet border, drawing sheet, A3, sheet number, drawn by, title block border, paper size
related: add-a-callout-with-a-note, format-selected-text, place-a-line-of-text
---

A title block sits in the corner of every sheet you print. It names the project and the drawing, who drew it, when, at what scale and under what number. In Rodeo the **Title Block Border** tool draws the sheet's border, its grid letters and numbers, and the title block, sized to the drawing's scale. You fill in the words once, in the tool's settings, and then place the sheet with a click.

This tutorial makes an ISO A3 landscape sheet with a title block, around a small plan at 1:100.

![The finished title block in the bottom right corner of the sheet, reading Riverside, Ground Floor, CB, 2026-11-29, 1:100 and A-101](img/draw-a-title-block-for-a-sheet-1.webp)

## What you need

- A new drawing. The layer scale is 1:100 and the units are millimetres, which is what a new drawing starts with.
- A small plan to sit inside the sheet. This tutorial uses three rooms, but any drawing will do.

The sheet is drawn at the layer's scale, so an A3 sheet at 1:100 is 42 metres wide in the drawing. That is why the picture of the whole sheet is zoomed out. You do not need to draw the sheet yourself.

## Steps

### 1. Pick the tool

1. Click **Tool sets**, then **Dims/Notes**, and choose **Title Block Border** from the list.

   ![The Dims/Notes list with Title Block Border picked out](img/draw-a-title-block-for-a-sheet-2.webp)

2. Click the **Tool preferences** button in the Mode bar at the bottom. It is the icon with a turned corner, after the tool's name. The **Title Block Border Settings** dialog opens.

### 2. Choose the sheet and fill in the title block

3. Choose **ISO A3** from the **Sheet Size** drop-down. Leave **Orientation** on **Landscape**.

   ![The Title Block Border Settings dialog with ISO A3 chosen for Sheet Size](img/draw-a-title-block-for-a-sheet-3.webp)

4. Scroll down to the title block fields. Type the project in **Project Name**, the drawing's name in **Sheet Title**, a number in **Sheet Number** and your initials in **Drawn By**. For this example: **Riverside**, **Ground Floor**, **A-101** and **CB**.

5. Leave **Date** as today's date, and leave **Scale (blank: the layer's)** empty. The scale then reads the layer's own scale, which here is 1:100.

   ![The title block fields filled in: Project Name Riverside, Sheet Title Ground Floor, Sheet Number A-101 and Drawn By CB](img/draw-a-title-block-for-a-sheet-4.webp)

6. Click **OK**.

The other settings in the dialog are the margins, the **Border Line Weight**, whether the grid letters and numbers are shown, the **Crop Marks**, and **Show Title Block**. Their defaults suit most sheets. Leave them as they are for now.

### 3. Place the sheet

7. Move the pointer over the drawing. The Mode bar reads **Click where the border's centre goes**, and a dashed outline of the whole sheet follows the pointer.

   ![The dashed outline of an A3 sheet follows the pointer over a small plan](img/draw-a-title-block-for-a-sheet-5.webp)

8. Click where the centre of the sheet should go. The sheet is placed centred on that point, with the title block in the bottom right corner of the frame.

9. Click **Select** in the top bar to stop placing sheets and see the drawing as it is.

   ![The placed sheet around the plan, with grid letters and numbers in its margins and the title block in the bottom right corner](img/draw-a-title-block-for-a-sheet-6.webp)

## Stages to check

Look at the sheet with the Select tool and zoom in on the title block. Each caption (**PROJECT**, **SHEET TITLE**, **DRAWN BY**, **DATE**, **SCALE**, **SHEET**) sits above its value. The project and the sheet number are set larger than the rest, so they are easy to find.

## Tips

- Set the **Scale Factor** on the same dialog to make the title block bigger or smaller on the sheet. Keep it at 1 for a standard title block. A factor too large for the frame stops the sheet from being placed, and a message says so.
- Use **Hide border** to leave only the title block, for a sheet that has its own paper border.
- The date starts as today's date. Change it in the dialog when you need another date.

## Limits

- The title block is a set of ordinary lines and text in one group.
- Title block layouts and styles, revision and issue data, fold marks, countersignatures, locking to the page centre and fills are not kept.
- The values in the dialog are kept for the tool, not for the drawing. A title block placed earlier keeps the values it was placed with.

## Try next

- Change **Sheet Number** to **A-102** in **Tool preferences** and click elsewhere on the drawing to place the next sheet.
- Add a callout to the plan with [Add a callout with a leader and a note](add-a-callout-with-a-note.md).
- Put a line of text in the plan with [Place a line of text](place-a-line-of-text.md), and make it match the title block's font with [Change the font, size and style of text](format-selected-text.md).
