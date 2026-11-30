---
title: Set which layers each viewport shows in one grid
summary: Use the Visibility Grid to show, gray or hide each design layer in every sheet viewport at once, from one table.
kind: how-to
area: sheets-publishing
level: intermediate
time: 4 min
menu: Window › Visibility Grid…
keywords: visibility grid, viewport layers, hide layer in viewport, design layers on sheet, viewport visibility, gray layer viewport, which layers a viewport shows
related: put-plan-viewport-on-sheet, how-a-sheet-shows-the-model, design-layers-and-sheet-layers
---

A plan viewport shows some of the design layers on its sheet. You can set that for each viewport in its **Object Info**, one at a time. The Visibility Grid shows every viewport's choice in one table, and changes several at once. Use it when a drawing has several sheets and you want, say, the furniture left out of one of them.

The steps use two design layers, **Design Layer-1** with a plan of rooms and **Design Layer-2** with a small orange block, and two viewports, one on each of two sheets.

## Steps

1. Choose **Window › Visibility Grid…**, and click **Design Layers** in the grid's top bar. The table has a row for each design layer and a column for each viewport. Each cell shows an eye, which means the layer is **Visible** in that viewport.

   ![The Visibility Grid with the Design Layers tab, Design Layer-2 under Viewport-2 marked](img/set-layers-each-viewport-shows-1.webp)

2. Click the cell where **Design Layer-2** meets **Viewport-2**. The cell changes to **Grayed**. Click it again, and it changes to **Hidden**, with a crossed-out eye.

   ![The grid with the cell for Design Layer-2 under Viewport-2 showing the hidden icon](img/set-layers-each-viewport-shows-2.webp)

3. Click **Done**. Viewport-2 no longer draws **Design Layer-2**, so the orange block is left out of that sheet. Viewport-1 on its own sheet still shows it.

   ![Viewport-2 on Sheet-2 showing the plan without the orange block](img/set-layers-each-viewport-shows-3.webp)

## Tips

- Click a layer's name, or a viewport's name over the column, to open a menu that sets every viewport for that layer, or every layer for that viewport.
- Shift-drag across cells to set several at once.
- Use the sheet list above the grid to narrow it to one sheet's viewports.

## Limits

- Rodeo's files have not yet been opened in Vectorworks. Keep the original of a file you change until you have checked the copy.
