---
title: Draw the area a room or wall covers
summary: Draw a polygon round the inside of each room, or the outside of a building, from the walls that make it.
kind: how-to
area: architecture
level: beginner
time: 3 min
menu: AEC › Create Polys from Walls…
keywords: room area polygon, net area, gross area, floor area, wall footprint, create polys
related: make-room-from-walls-round-it, label-room-with-name-and-area
---

When you want the area of a room, or the footprint of a building, draw a polygon from its walls. **Create Polys from Walls** makes one from the walls you select, so the polygon follows their faces.

## Steps

1. Draw a room with the **Wall** tool, from **Tool sets › Building Shell › Wall**. Click each corner and click the first corner again to close the room. This example makes a room of 4000 by 3000 mm.

2. Choose the **Select** tool and drag a box round the walls, so they are all selected.

3. Choose **AEC › Create Polys from Walls…**.

4. In the dialog, choose **Net Area (Room) Polys**, then click **OK**.

   ![The Create Polys from Walls dialog with Net Area (Room) Polys chosen](img/draw-area-room-or-wall-covers-1.webp)

5. Rodeo draws a polygon inside the walls, the room's floor. It is selected after the command, so you can see its outline.

   ![The walls of a room with the polygon inside them selected](img/draw-area-room-or-wall-covers-2.webp)

## Variations

- **Gross Area Polys** draws the polygon round the outside of the walls. Use it for a building's footprint, or for a gross floor area.
- Select walls of several rooms together to draw each room's polygon in one go. Each room the walls close gets its own polygon.

## Tips

- Doors and windows in a wall leave no gap in the polygon. Rodeo takes each wall as the area its plan covers, with the gaps for doors and windows filled.
- To make a room with its name and area as a Space object instead, use the Space tool or **AEC › Space Planning › Create Spaces from Walls…**.
