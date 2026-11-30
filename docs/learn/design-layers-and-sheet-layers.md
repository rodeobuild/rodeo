---
title: Design layers and sheet layers: model and paper
summary: Tell the two kinds of layer apart: design layers hold the drawing at a scale, and sheet layers are the paper you print from.
kind: concept
area: sheets-publishing
level: beginner
time: 4 min
menu: Window › Palettes › Sheet Layers
keywords: design layer, sheet layer, layers, paper space, model space, sheet, page, drawing scale
related: put-plan-viewport-on-sheet, blank-page-to-printed-a3-sheet, scale-and-units-what-the-numbers-mean
---

A Rodeo drawing has two kinds of layer, and each does a different job. A **design layer** holds what you draw: walls, rooms and objects at their real size, in millimetres, shown at a scale such as 1:100. A **sheet layer** is a piece of paper. It has a page, and it holds what you print: plan viewports of the design layers, title blocks, notes and schedules.

You draw on design layers and lay out on sheet layers. The drawing stays in one place, and a sheet shows it at whatever scale the sheet needs.

## The two kinds in the editor

A new drawing has one design layer, **Design Layer-1**, at 1:100. Its row in the **Layers** tab shows its name, its scale and how many objects it holds.

Choose **Window › Palettes › Sheet Layers** to open the Navigation section of the right dock, then click **Layers** to see the design layers.

![The Layers tab of the Navigation section, with Design Layer-1 at 1:100 picked out](img/design-layers-and-sheet-layers-1.webp)

Click **Sheets**, then **+ Sheet layer**. Rodeo adds **Sheet-1**, makes it the active layer and lists it with the word **Sheet** beside it. Its row shows **Untitled sheet** under the name until you give it a title.

![The Sheets tab with Sheet-1 listed after + Sheet layer was clicked](img/design-layers-and-sheet-layers-2.webp)

## What each kind is for

- **Design layers** are for drawing. Draw the walls and rooms once, at real size. Each design layer has its own scale, which sets how it prints when it is printed on its own.
- **Sheet layers** are for paper. A sheet layer is drawn at 1:1, so an object on it is the size it prints. Its page is set with **File › Page Setup…**. In a metric drawing a new sheet has an A3 landscape page, shown as a frame on the sheet, until you choose another.
- A **plan viewport** puts a design layer on a sheet at a scale of your choice. It draws the design layer live, so a change to the drawing shows on every sheet that has a viewport of it.

To get a drawing onto paper, make a sheet layer, put a viewport of the design layer on it, and print the sheet. [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md) does the first two steps, and [From a blank page to a printed A3 sheet](blank-page-to-printed-a3-sheet.md) does all of them.

## Tips

- The **Layer options** list in the Layers tab decides what the other layers do while you work on one. The list here reads **Show/Snap/Modify Others**, so the other layers show, and can be snapped to and changed.
- Add a second design layer with **+ Design layer** in the Layers tab when you want to keep parts of the model apart, such as a ground floor and a roof. Each one can be shown or hidden in a viewport.
- Rename a sheet by typing in its name field in the Sheets tab. Its title is typed on the row beneath.

## Limits

- Plan viewports draw live. Section, elevation and detail viewports are drawn once from the model and need **View › Update Selected Viewports** after the model changes. See the user guide's [Sheets, viewports and worksheets](../guide/sheets.md).
- A sheet layer's page is only the paper it prints on. Nothing is printed from it until you print or export it.
