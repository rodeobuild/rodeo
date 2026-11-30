---
title: From a blank page to a printed A3 sheet
summary: Draw a small plan, put it on an A3 sheet with a title block, and send that sheet to print from File › Print….
kind: tutorial
area: sheets-publishing
level: intermediate
time: 15 min
menu: File › Print…
tool: Title Block Border (Dims/Notes)
keywords: A3 sheet, print a drawing, page setup, title block, sheet layer, print to paper, print PDF, drawing sheet, paper size
related: design-layers-and-sheet-layers, put-plan-viewport-on-sheet, draw-a-title-block-for-a-sheet, print-your-first-drawing
---

You start from a new drawing and end with a sheet ready to print. The sheet is A3 landscape. It has a small plan of three rooms, a title block in the bottom right corner, and the sheet is sent to print from **File › Print…**. It takes about fifteen minutes and uses the Wall, Viewport, Page Setup, Title Block Border and Print commands.

The picture at the top is the finished sheet.

![The finished A3 sheet: a plan of three rooms in the middle, a border with grid letters and numbers, and the title block Riverside, Ground Floor, A-101 in the bottom right corner](img/blank-page-to-printed-a3-sheet-1.webp)

## What you need

A new drawing, from the start screen or with **File › New**. It has one design layer at 1:100, in millimetres. The plan is drawn there, and the sheet is made beside it on a sheet layer. You do not draw the sheet yourself: Rodeo draws its border and title block.

## Stages

### 1. Draw the plan

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Wall**.
2. Click the bottom-left corner of a rectangle about 9 m wide and 3 m high. Click the bottom-right corner, then the top-right, then the top-left, and click the bottom-left corner again to close it.
3. Press <kbd>Esc</kbd>. Click the bottom wall at a point 3 m from its left end, then click the top wall at the same point, and press <kbd>Esc</kbd>.
4. Do the same 6 m from the left end. The plan is now three rooms of 3 m by 3 m.
5. Click **Select** in the top bar to stop drawing walls.

### 2. Put the plan on a sheet

6. Choose **View › Create Viewport…**. Leave **Create on Layer** on **New Sheet Layer**, and type `50` under **Scale 1:**. Click **OK**.

   ![The Create Viewport dialog with New Sheet Layer and the scale 50](img/blank-page-to-printed-a3-sheet-2.webp)

Rodeo makes the sheet layer **Sheet-1**, makes the viewport on it, and makes Sheet-1 the active layer. The plan is now on the sheet at a fiftieth of its size. [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md) explains the viewport in more detail.

### 3. Set the paper

7. Choose **File › Page Setup…**. Under **Sheet layer**, Sheet-1 is picked. Under **Size**, choose **ISO A3 (420 × 297 mm)**. Leave **Orientation** on **Landscape**, and click **OK**.

   ![The Page Setup dialog for Sheet-1, with ISO A3 and Landscape chosen, and Width 420 mm and Height 297 mm](img/blank-page-to-printed-a3-sheet-3.webp)

The page is centred on the sheet's origin, where the plan is centred too. Its frame is the paper that prints.

### 4. Add the title block

8. Click the tool sets button, choose **Dims/Notes › Title Block Border**, and click **Tool preferences** in the Mode bar at the foot of the window.
9. Under **Sheet Size**, choose **ISO A3**. Leave **Orientation** on **Landscape**.

   ![The Title Block Border Settings dialog with Sheet Size set to ISO A3 and Orientation to Landscape](img/blank-page-to-printed-a3-sheet-4.webp)

10. Scroll down to the title block fields. Type **Riverside** in **Project Name**, **Ground Floor** in **Sheet Title**, **A-101** in **Sheet Number** and **Draft** in **Drawn By**. Leave **Date** as today's date, and click **OK**.

    ![The title block fields filled in: Project Name Riverside, Sheet Title Ground Floor, Sheet Number A-101 and Drawn By Draft](img/blank-page-to-printed-a3-sheet-5.webp)

11. Click the middle of the sheet, where the plan is. The border is placed centred on that point, with the title block in its bottom right corner.
12. Click **Select** in the top bar. The sheet is now complete.

### 5. Print the sheet

13. Choose **File › Print…**, or press <kbd>⌘P</kbd>. The **Print** dialog lists the layers of the drawing, with a count of the ones picked.
14. Click **Active layer**. Sheet-1 is now the only layer ticked, because it is the one you are working on. Leave **Use visible classes only** ticked and **Fit to page** on **Layer size**, so the sheet prints on its own A3 page.

    ![The Print dialog with Active layer clicked, Sheet-1 ticked and Design Layer-1 unticked](img/blank-page-to-printed-a3-sheet-6.webp)

15. Click **Print**. Rodeo makes a PDF of the sheet and sends it to the browser's print window, where you choose your printer. If the browser will not print it there, the PDF opens in a new tab to print from.

Click **Cancel** instead to leave the dialog without printing.

## Tips

- Pick the paper for a sheet with **Page Setup**, and the viewport's scale with **Scale 1:** in **Object Info**. At 1:50 the 9 m plan is 180 mm wide on the sheet.
- Put a second sheet on the same drawing by choosing **View › Create Viewport…** again and **New Sheet Layer**. Each sheet has its own page and title block.

## Limits

- The title block is a set of ordinary lines and text in one group.
- Rodeo's files have not yet been opened in Vectorworks. Keep the original of a file you change until you have checked the copy.
