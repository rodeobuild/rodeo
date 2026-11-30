---
title: Make a room from the walls round it
summary: Click inside walls that close a room, and the Space tool makes the room from them, with its area.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Space (Space Planning)
keywords: room from walls, inner boundary, space from walls, auto room, room area, create spaces
related: draw-a-room-by-its-corners, find-a-rooms-area-and-perimeter, draw-connected-walls-round-a-room
---

Once the walls of a room are drawn and joined, you do not need to trace the room's outline. The Space tool can find it from the walls. The room then follows them, so when you move a wall round it the room changes with it.

The steps below use a room of four walls, drawn with the **Wall** tool as in **Draw connected walls round a room**.

## Steps

1. Draw the walls of the room, closing them back at the first corner.
2. Click the tool sets button in the top bar, beside **Save**, and choose **Space Planning › Space**.
3. In the mode bar, click **Inner Boundary**.

   ![The mode bar with Inner Boundary picked out](img/make-room-from-walls-round-it-1.webp)

4. Click inside the room. The room is made from the inside faces of the walls, and it is selected with its name, number and area on its label.

   ![The room made from the walls, its label showing 11.310 m²](img/make-room-from-walls-round-it-2.webp)

## Tips

- The area is to the inside faces of the walls. A 4 m by 3 m room drawn between wall centre lines of 100 mm thickness comes out as 11.310 m², and its **Gross Area** to the centre lines is 12.000 m².
- **Picked Walls** is the other way in. Click each wall round the room, then press <kbd>Enter</kbd>. The room is the largest space the walls you picked close.
- **AEC › Space Planning › Create Spaces from Walls…** finds every room in the drawing at once.
- If a click finds no room, the walls do not close one. Join the walls at their corners and try again.

## Limits

- Curved room edges are made of straight runs.
