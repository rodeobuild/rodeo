---
title: How a sheet shows the model
summary: A sheet does not hold a copy of your drawing. A viewport is a window onto a design layer at a scale, so the sheet shows the model as it is now.
kind: concept
area: sheets-publishing
level: beginner
time: 3 min
menu: View › Create Viewport…
keywords: sheet, viewport, sheet layer, design layer, model and paper, scale, live drawing on a sheet, layout
related: design-layers-and-sheet-layers, put-plan-viewport-on-sheet, redraw-sections-after-model-changes
---

Rodeo keeps the drawing and the paper apart. The model is drawn on **design layers** at full size, in millimetres. A **sheet layer** is the paper. A **viewport** is a window on the sheet that shows part of the design layers at a scale you choose. This explains what the sheet holds and what it shows.

## What the sheet holds

A sheet holds only the viewports and the sheet's own objects, such as a title block or a note. The walls, rooms and shapes stay on the design layers. The sheet shows them through its viewports.

In this example the design layer holds three rectangles, and one plan viewport on **Sheet-1** shows them at 1:50.

![The sheet with one plan viewport, marked, showing three rectangles at a fiftieth of their size](img/how-a-sheet-shows-the-model-1.webp)

The viewport is a box, and the drawing inside it is the design layer cropped to the box and scaled. Change the scale and the same design layer is drawn smaller or larger on the sheet.

## What the viewport holds

Select the viewport and **Object Info** shows its settings. **Scale** is the scale it draws at, here `50`. **Left** and **Bottom** give where its box sits on the sheet. Under **Layers**, each design layer is listed with its visibility, so you can choose which layers the viewport shows.

![Object Info for the viewport showing its layer Sheet-1, Scale 50, and the design layer it shows](img/how-a-sheet-shows-the-model-2.webp)

## Why one drawing can go on many sheets

Because the viewport only refers to the design layer, you can place the same plan on several sheets at different scales, for example a plan at 1:50 for a room sheet and at 1:200 for the whole floor. The model is drawn once.

A plan viewport follows the design layer as you edit it. A section, elevation or detail is drawn from the model when it is made, and it is drawn again when you choose **View › Update Selected Viewports** or **View › Update All Viewports**. Section viewports are the case to watch: they are cut from the 3D model when they are made, so see [Sheets, viewports and worksheets](../guide/sheets.md) for how they are updated.

## Limits

- Section, elevation and detail viewports are drawn from the model when they are made and stay so until you update them. Plan viewports follow the design layer as you edit it. See [Sheets, viewports and worksheets](../guide/sheets.md).
