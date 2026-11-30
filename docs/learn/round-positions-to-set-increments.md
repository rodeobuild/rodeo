---
title: Round object positions to set increments
summary: Move selected objects so their positions sit on the nearest multiple of a set distance, such as 1000 mm, with Modify › Align › Align by Increment….
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Align › Align by Increment…
keywords: align by increment, round position, snap to increment, lighting positions, every 6 inches, equal spacing marks
related: align-objects-to-the-grid, line-up-objects-along-an-edge
---

Use **Align by Increment** when objects have to sit on marks at a regular distance, such as lights on a bar every 6 inches, or walls set out every metre. You type the distance, and each object is moved to the nearest mark. Positions you have not typed exactly are tidied up in one step.

## Steps

1. Select the objects to round. Here, three rectangles, placed by eye, not on any mark. Choose **Edit › Select All** to take everything in the drawing.

   ![Three rectangles scattered across the drawing, not on any regular mark](img/round-positions-to-set-increments-1.webp)

2. Choose **Modify › Align › Align by Increment…**. The Align by Increment dialog opens. **X** and **Y** are ticked, so the objects move across and up or down. Untick one to leave that direction alone.

3. In **Round to the nearest**, type **1000**, in millimetres. Leave **Use snap grid** unticked, so the marks are the distance you typed.

   ![The Align by Increment dialog with 1000 mm typed in Round to the nearest, marked 1](img/round-positions-to-set-increments-2.webp)

4. Click **OK**. Each object moves by its centre, or by its insertion point where it has one, to the nearest multiple of 1000 mm. The move is one undo step.

   ![The three rectangles moved onto the nearest marks, their centres now on whole metres](img/round-positions-to-set-increments-3.webp)

## Tips

- A Shift-click on **Modify › Align › Align by Increment…** does the job at once with the last settings, without the dialog. The dialog's **Shift+click** drop-down sets what that does.
- Objects with an insertion point, such as symbols and lights, move by that point. Everything else moves by its centre.
- To put objects on a snap grid point rather than a typed distance, tick **Use snap grid**.
- Z rounds to the increment as well, when you tick it. It goes by the middle of what the object shows in 3D.
- To line objects up by their edges instead, use [Line up objects by their edges or centres](line-up-objects-along-an-edge.md).
