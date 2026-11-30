---
title: Put a door in a wall
summary: Set a door into a straight wall by clicking it, so the wall is cut for the opening and the door is drawn in it.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Door (Building Shell)
keywords: door, insert door, door in wall, wall opening, swing door, cut opening
related: put-a-window-in-a-wall, draw-connected-walls-round-a-room, walls-are-objects-not-lines
---

A door goes into a straight wall. Rodeo cuts the opening through the wall and draws the door in it, so the gap shows in the plan and in 3D.

The steps below use a room of four walls, drawn with the **Wall** tool as in **Draw connected walls round a room**. The door needs a wall to go in first.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Door**. The bar at the foot of the window tells you what to click.

   ![The tool sets menu with Building Shell open and Door picked out](img/put-a-door-in-a-wall-1.webp)

2. Click the wall where the middle of the door should go. The side you click is the side the door opens to. Here the click is inside the room, so the door opens into it.
3. The wall is cut for the opening, and the door is drawn in the gap with its leaf swinging.

   ![The bottom wall cut for a door, with the leaf swinging into the room](img/put-a-door-in-a-wall-2.webp)

4. The door is selected, and **Object Info** lists its parameters. Type `Width` in **Filter by name** to find the width. A new door is 900 mm wide.

   ![Object Info for the door, filtered to Width, showing 900 mm](img/put-a-door-in-a-wall-3.webp)

## Tips

- Each click on a wall puts in one door, and the tool stays active for the next.
- Use the Door tool's **Preferences** to change what a new door is: its configuration (swing, sliding, bi-fold and others), its width and its height.
- A click is refused, with a message, when the opening would run past the end of the wall or into another door or window.

## Limits

- A door goes in straight walls only. Round walls take no doors or windows yet.
- A wall's 3D is cut round the opening part by part. A part Rodeo cannot cut there stays as it was, and a message says how many.
