---
title: Change a wall's length, height or position
summary: Set a wall's length, height, start and end in Object Info, so that the wall is exactly the size you need.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Wall (Building Shell)
keywords: wall length, wall height, edit wall, wall position, object info wall, change wall size, wall start end
related: draw-a-wall-in-a-plan, draw-connected-walls-round-a-room, walls-are-objects-not-lines
---

A wall's size and position are set in its **Object Info**, not by dragging its ends. Type a number and press <kbd>Enter</kbd>, and the wall is drawn again at once. This is the way to make a wall exactly 5000 mm long, or 3000 mm high.

## Steps

1. Draw a wall from one point to another, as in [Draw a wall in a plan](draw-a-wall-in-a-plan.md). The pictures use a wall 4000 mm long, drawn along the horizontal axis.

2. Click **Select** in the top bar, then click the wall. The wall is selected, and **Object Info** in the right-hand palette shows its **Wall** group, with its **Height** and **Length**.

   ![Object Info for a selected wall, with Height and Length marked](img/change-a-walls-length-and-height-1.webp)

3. Click the **Length** field, type `5000`, and press <kbd>Enter</kbd>. The wall's end moves, and the wall is 5000 mm long from its start.

4. Click the **Height** field, type `3000`, and press <kbd>Enter</kbd>. The wall is 3000 mm high. Its **Top** follows.

   ![Object Info for the wall, showing Height 3000 mm and Length 5000 mm](img/change-a-walls-length-and-height-2.webp)

## Tips

- **Start X**, **Start Y**, **End X** and **End Y** set the wall's ends by their coordinates, and **Bottom** and **Top** set how high the wall stands above its layer's elevation.
- Changing a wall's length or height is one undo step, so <kbd>⌘Z</kbd> puts the wall back.
- A wall joined at its end to another follows the change: when you move its end, the joined wall's end moves too, so the joined wall can end up sloping.

## Limits

- A wall's thickness and style are read only in its Object Info.
- A wall with a door or window in it refuses a change that would pass through the opening, or a top that would come down through it, and says why.
- The wall's length from **Length** is measured from its start, so a change keeps the start where it is.
