---
title: Align objects to the nearest grid point
summary: Move several selected objects so that each one's upper-left corner lands on the nearest point of the snap grid, in one step.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Modify › Align › Align to Grid
keywords: align to grid, snap to grid, grid, round positions, line up on grid, nearest grid point, snap grid
related: line-up-objects-along-an-edge, round-positions-to-set-increments
---

Use **Align to Grid** when objects were drawn a little off the grid and should sit on it, such as rooms or furniture placed by eye. Each object moves to the nearest grid point, so nothing has to be nudged by hand.

## Steps

1. Select the objects. Drag a box from empty drawing round all of them, so that every one is inside it. Here, three rectangles whose corners are off the grid.

   ![Three rectangles, selected, with their corners between the grid lines](img/align-objects-to-the-grid-1.webp)

2. Choose **Modify › Align › Align to Grid**. It is in the Align submenu, under the Modify menu.

   ![The Align submenu open, with Align to Grid picked out as 2](img/align-objects-to-the-grid-2.webp)

3. Each rectangle's upper-left corner moves to the nearest grid point. The three rectangles now sit on the grid, and the step is one undo.

   ![The three rectangles with their upper-left corners on grid points](img/align-objects-to-the-grid-3.webp)

## Variations

- The grid is the one shown on the drawing, and its spacing depends on the zoom. Align while the grid you want is showing.
- To round each object's position to a value you type, such as every 6 inches along a pipe, use **Modify › Align › Align by Increment…** instead.

## Limits

- **Align to Grid** moves objects by their upper-left corner. An object that is already on the grid does not move. If nothing needs moving, Rodeo says that the selection is already on the grid.
