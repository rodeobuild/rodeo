---
title: Draw a room for the equipment layout
summary: Draw a layout room with its Room ID, and a room inside it, so the racks and equipment you place in them take their room's name.
kind: how-to
area: connectcad
level: beginner
time: 2 min
tool: Layout Room (ConnectCAD Layout)
keywords: layout room, room id, equipment room, rack room, room layout, nested room, connectcad
related: draw-an-equipment-rack-in-3d, place-equipment-in-a-rack, draw-a-close-up-of-equipment
---

A layout room is the space an equipment rack stands in: a machine room, a control room or a booth. Give each room an ID, and a rack placed inside it takes that ID. Rooms inside rooms join their IDs with dots, so a room called AV1 inside a room called MAIN is MAIN.AV1.

## Steps

1. Choose **Tool sets › ConnectCAD Layout › Layout Room**.

2. Click **Tool preferences**. Type `MAIN` in **Room ID**. **Height** is the room's height in mm for 3D, and **2D only** keeps the room flat in plan. Click **OK**.

   ![The Layout Room Preferences dialog with Room ID set to MAIN and Height 3000](img/draw-a-room-for-the-equipment-layout-1.webp)

3. Drag from one corner of the room to the opposite corner. The room is drawn as a rectangle with its ID at the top left.

4. Click **Tool preferences** again. Type `AV1` in **Room ID**, and click **OK**.

5. Drag a smaller rectangle inside **MAIN**. It is drawn as its own room, labelled **AV1**.

   ![The MAIN room with the AV1 room drawn inside it, each labelled at its top left](img/draw-a-room-for-the-equipment-layout-2.webp)

6. Choose the **Select** tool when you have finished.

## Tips

- A rack you place inside **AV1** takes the ID **MAIN.AV1**, as the user guide says of nested rooms. Check it in the rack's Object Info.
- Leave **2D only** unticked to see the room's walls in 3D, up to its height.
- A new room with an ID that another room already has gets a number added to it.
