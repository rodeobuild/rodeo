---
title: Set text along a curve
summary: Put a line of text along a circle or arc, so its letters follow the curve, with the text above the path or below it.
kind: how-to
area: text-dimensions
level: intermediate
time: 2 min
menu: Text › Text Along Path…
tool: Circle (Basic)
keywords: text along path, curved text, text on circle, text around arc, lettering on curve, arc text
related: place-a-line-of-text, format-selected-text, apply-a-text-style
---

Use this for lettering that follows a curve: the name of a route round a circular plaza, or words on an arc above a door. The text has to be one line, and the path can be a line, polyline, polygon, rectangle, arc or circle.

## Steps

1. Choose the **Circle** tool from the top bar. Click the centre of the circle, then click a point on its edge.

2. Choose the **Text** tool. Click the drawing, type **ROOM ENTRANCE**, and press <kbd>Enter</kbd> to finish the text.

3. Choose the **Select** tool. Drag a box round both the circle and the text, starting on empty drawing outside them.

4. Choose **Text › Text Along Path…**.

   ![The Text menu with Text Along Path picked out](img/set-text-along-a-curve-1.webp)

5. In the **Text Along Path** dialog, leave **Preserve Height and Width** on, tick **Above Path**, and click **OK**.

   ![The Text Along Path dialog with Above Path ticked](img/set-text-along-a-curve-2.webp)

6. The letters are set along the circle, each turned to the curve where its middle falls. The text object is gone: the letters are grouped with the circle.

   ![The words ROOM ENTRANCE running up the right side of a circle, their letters turned to follow it](img/set-text-along-a-curve-3.webp)

## Tips

- With **Scale Width Only**, the letters are stretched to the path's length. The path must be long enough for the text when you keep the height and width.
- Tick **Reverse Direction** to run the text the other way along the path.
- To set the letters on the other side of the path, untick **Above Path**.

## Limits

- The text must be a single line. A text in several lines is refused.
- The text and the path must be on the same layer and outside groups. Open or ungroup a group first.
- The letters become curves, so they cannot be edited as text afterwards.
