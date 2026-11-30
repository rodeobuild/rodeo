---
title: Move a wall and keep its joins
summary: Drag a wall to a new place, and see the walls joined to it follow, mitred at their corners.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Select
keywords: move wall, drag wall, wall corners, joined walls, stretch wall, wall mitre
related: change-a-walls-length-and-height, join-two-walls-at-a-corner, make-one-wall-cross-another
---

When you move a wall, the walls joined to it should follow, so the room keeps its corners. Rodeo does this: drag a wall, and the walls that meet it move with it, mitred again at each corner.

## Steps

1. Draw a room of four walls with the **Wall** tool, from **Tool sets › Building Shell › Wall**. This example is 4000 by 3000 mm.

2. Choose the **Select** tool and click the right-hand wall, at 4000, 1500 mm.

   ![The right-hand wall selected in a room of four walls](img/move-a-wall-and-keep-its-joins-1.webp)

3. Drag the wall to the right, from 4000, 1500 mm to 4800, 1500 mm. The wall moves 800 mm.

4. Look at the corners. The top and bottom walls now run to the moved wall, and each corner is mitred along the line where the two walls' faces cross.

   ![The room after the right-hand wall moved, with its corners mitred](img/move-a-wall-and-keep-its-joins-2.webp)

## Tips

- To move a wall by an exact amount, change its **Length** in **Object Info**. The wall's length is measured from its start, so its far end moves. The walls joined there follow as they do when you drag.
- Doors and windows in the wall keep their place from the end that stays where it is, and turn with the wall.

## Limits

- A joined wall that cannot follow is refused, and a message says why. For example, a wall whose end would move through a door.
- A wall stacked on the moved one at another height stays where it is.
- The wall's style and thickness are read-only in **Object Info**.

The [Architecture](../guide/architecture.md) page of the user guide describes how walls follow each other.
