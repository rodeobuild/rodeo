---
title: How rooms follow their walls
summary: A room made from walls stays inside them, so when you move a wall its room is drawn again and its area changes with it.
kind: concept
area: architecture
level: beginner
time: 3 min
tool: Space (Space Planning)
keywords: room follows walls, auto room, linked room, room area update, space from walls, moving walls
related: make-room-from-walls-round-it, draw-connected-walls-round-a-room, label-room-with-name-and-area
---

A room made from walls is not a loose outline. It is drawn from the walls round it, so when you change a wall, the room is drawn again to match, and its area is measured again.

## The idea

A room made with **Inner Boundary** takes its edges from the inside faces of the walls round it. Rodeo keeps the link: the room's boundary is worked out from those walls each time one of them changes. You do not have to redraw the room after a wall moves.

## An example

The room below was made from four walls, 6000 mm by 4000 mm between their centre lines. Its area, to the inside faces of the walls, is 23.010 m².

![A room of four walls, labelled Space, number 1, 23.010 square metres](img/how-rooms-follow-their-walls-1.webp)

Select the right-hand wall and drag it 1000 mm to the right. The top and bottom walls, joined to it, follow. The room is drawn again inside the new walls, and its area is now 27.261 m². No room was touched.

![The room after its right-hand wall was moved out, now 27.261 square metres](img/how-rooms-follow-their-walls-2.webp)

## When to use which

- Use **Inner Boundary** or **Picked Walls** when the walls are the room's edges. The room then keeps up as the walls change, which suits a plan you are still changing.
- Draw the room's outline with **Rectangle** or **Polygon** when the room has no walls round it, or its edge is not a wall. A room drawn that way does not follow anything.
- Move a room's corners with the Reshape tool and it stops following its walls, until you turn that back on.

## Limits

- The room follows the walls' faces, not the walls' centre lines. A room's gross area, to the centre lines, is in its Size data.
- Curved room edges are made of straight runs.
- Vectorworks steps into door openings, so a room's net area can be a little larger in a drawing from Vectorworks with doors. See [Find a room's area and perimeter](find-a-rooms-area-and-perimeter.md).
