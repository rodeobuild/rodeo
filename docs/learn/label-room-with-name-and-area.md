---
title: Label a room with its name and area
summary: Name a room in Object Info, so its label shows the name, the number and the area, and the label follows the room.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Space (Space Planning)
keywords: room label, room name, room area label, space name, label room, room number, area on plan
related: draw-a-room-by-its-corners, find-a-rooms-area-and-perimeter, make-room-from-walls-round-it
---

A room's label on the plan is drawn from its data: its name, its number and its area. Name the room in **Object Info**, and the label shows the name in place of the word **Space**.

The pictures use a room drawn by its corners, 4000 mm by 3000 mm, as in [Draw a room by its corners](draw-a-room-by-its-corners.md).

## Steps

1. Draw the room with the **Space** tool, in its **Rectangle** mode, by dragging from one corner to the opposite corner. The room is selected when you release the mouse, and its label shows **Space**, the number **1** and the area.

2. Click **Select** in the top bar.

3. Look at **Object Info** in the right-hand palette. Under **Parameters: Space**, the **Space** group has the **Name** field. Scroll the palette down if you cannot see it.

   ![The Object Info palette for the room, with its Name field marked](img/label-room-with-name-and-area-1.webp)

4. Click the **Name** field, type `Kitchen`, and press <kbd>Enter</kbd>.

5. The label is drawn again: **Kitchen**, the number **1** and the area **12.000 m²**.

   ![The room labelled Kitchen, with its number 1 and its area 12.000 m²](img/label-room-with-name-and-area-2.webp)

## Tips

- The label's number and area come from the room, so the area changes if the room is reshaped. The **Number** field is just below **Name**.
- The label is shown because **Show Label** is on in the **Label** group of **Object Info**. Turn it off to hide the label and keep the room.
- In the same group, **Label Shows** chooses what the label has in it, and each of **Show Area**, **Show Dimensions** and **Show Occupancy** adds a line when it is on.
- **Label Fields…** adds other fields, such as the finishes, as lines of the label.

## Limits

- A room drawn by Vectorworks has its labels as separate data tags, which Rodeo cannot tie to the room, so they do not follow an edit. Turn on **Show Label** on such a room to have Rodeo draw its label instead.
- The label's fields are Rodeo's own. Vectorworks shows them as data, but does not draw them.
