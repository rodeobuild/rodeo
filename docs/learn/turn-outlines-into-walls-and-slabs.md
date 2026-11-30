---
title: Turn outlines into walls
summary: Turn the lines of a drawn outline into walls, each mitred at its corners, in one step from AEC › Create Objects from Shapes….
kind: how-to
area: architecture
level: beginner
time: 2 min
menu: AEC › Create Objects from Shapes…
tool: Rectangle (Basic)
keywords: outline to walls, shape to wall, trace walls, convert lines to walls, wall outline, create walls from lines
related: draw-connected-walls-round-a-room, draw-a-wall-in-a-plan, make-room-from-walls-round-it
---

If you have drawn the outline of a building in plain lines, you can turn it into walls rather than drawing each wall again. **Create Objects from Shapes** makes a wall along each side of the selected shapes, with the corners mitred.

## Steps

1. Choose the **Rectangle** tool and drag across the plan to draw the outline of the building. This example drags from 0, 0 to 4000, 3000 mm.

2. Choose the **Select** tool, then click the outline's edge to select it.

3. Choose **AEC › Create Objects from Shapes…**.

4. In the dialog, keep **Object type** on **Walls**. Choose a **Style** from the list, such as **Unstyled · 100 mm thick · 2700 mm high**. Tick **Delete source shapes** so the outline goes once the walls exist.

   ![The Create Objects from Shapes dialog with Object type, Style and Delete source shapes marked](img/turn-outlines-into-walls-and-slabs-1.webp)

5. Click **Create**. The walls appear on the outline's layer, each one mitred to the next at the corners.

   ![Walls in plan, mitred at each corner, where the outline was](img/turn-outlines-into-walls-and-slabs-2.webp)

6. To check the walls, click the **3D** button in the top bar.

   ![The same walls in 3D, a box with an open top](img/turn-outlines-into-walls-and-slabs-3.webp)

## Tips

- Each side becomes its own wall, so a square outline makes four walls. Undo with <kbd>⌘Z</kbd> takes the whole step back.
- Keep **Delete source shapes** off to keep the outline as a reference under the walls.

## Limits

- A slab is the other choice in **Object type**, but it copies a rectangular slab the drawing already has. In a new drawing the list reads **None in this drawing** and the dialog says there is no slab to copy, so this tutorial makes walls only.
- For drawing walls one run at a time, use [Draw connected walls round a room](draw-connected-walls-round-a-room.md).
