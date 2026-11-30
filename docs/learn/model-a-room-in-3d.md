---
title: Model a room in 3D from its plan
summary: Draw the walls of a room in plan, extrude them to the room's height, and look at the room in the 3D view.
kind: tutorial
area: 3d-modelling
level: beginner
time: 10 min
menu: Model › Extrude…
tool: Rectangle (Basic)
keywords: room, 3D room, walls, extrude walls, model a room, plan to 3D, wall height, box room
related: draw-a-box-as-an-extruded-rectangle, extrude-a-shape-to-a-height, open-the-3d-view, look-at-model-from-isometric-angle
---

A room in plan is only lines until you give its walls a height. In this tutorial you draw the four walls of a room 6000 mm by 4000 mm, extrude them to 2700 mm, and look at the result in the 3D view. Once a plan has a height, you can check its proportions by eye before you draw anything else.

![The finished room in the 3D view, seen from above at an angle](img/model-a-room-in-3d-5.webp)

## What you need

- A new, empty drawing. Rodeo's units are millimetres, so the numbers below are in millimetres.
- Nothing else. You do not need a template or a plan to start from.

## Steps

### 1. Draw the walls in plan

Each wall is a thin rectangle, 200 mm thick. Drawn with the Rectangle tool, the four walls overlap at the corners, and the corners still extrude cleanly.

1. Click **Rectangle** in the top bar.

   ![The top bar with the Rectangle button marked](img/model-a-room-in-3d-1.webp)

2. Drag the four walls, in millimetres:
   - the bottom wall from (0, 0) to (6000, 200)
   - the top wall from (0, 3800) to (6000, 4000)
   - the left wall from (0, 0) to (200, 4000)
   - the right wall from (5800, 0) to (6000, 4000)

   Drag from the first corner to the opposite corner, and let go. The room is then 6000 mm wide and 4000 mm deep inside its walls' outside lines.

3. Press <kbd>Esc</kbd> to stop drawing rectangles.

   ![The four walls in plan, with the room's outline drawn in black](img/model-a-room-in-3d-2.webp)

### 2. Select the walls

The extrude works on everything selected. Select all four walls at once so that they all get the same height.

4. Choose **Edit › Select All**.

### 3. Extrude the walls to a height

5. Choose **Model › Extrude…**.

   ![The Model menu with Extrude picked out](img/model-a-room-in-3d-3.webp)

6. In the **Create Extrude** dialog, click in **Extrusion** and type **2700**. That is the wall height in millimetres.

   ![The Create Extrude dialog with an Extrusion of 2700 mm](img/model-a-room-in-3d-4.webp)

7. Click **Extrude**. Each wall becomes a solid 2700 mm high, standing on its layer.

### 4. Look at the room in 3D

8. Choose **View › 3D View**. The room appears in the 3D view, seen from above at an angle, with the view cube in the corner. Wait a moment for the view to settle.

   ![The room in the 3D view](img/model-a-room-in-3d-5.webp)

   The room is open at the top and has no floor. That is the plan's outline, with walls as high as you set them, and nothing else yet.

## Tips

- Drag from one corner to the opposite corner for each wall. A wall that starts in the wrong place can be moved later: select it, then type an **Offset X** or **Offset Y** in **Move** in **Object Info**, and click **Move**.
- To see the plan again, click **2D** in the top bar.
- If a wall does not appear in the 3D view, check that all four walls were selected in step 4.

## What to try next

- Draw a floor: a rectangle the size of the room, extruded to a thin height, so the room has something under it.
- Extrude a box for a piece of furniture inside the room with **Extruded Rectangle** in the **3D Modeling** tool set, which makes a solid straight away.
- Turn the room round with the view cube to check its wall height from the side.
