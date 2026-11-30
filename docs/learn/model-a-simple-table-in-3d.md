---
title: Model a simple table in 3D
summary: Draw a table's legs and top as rectangles, extrude them to their heights, raise the top with its Bottom, and join the parts into one solid.
kind: tutorial
area: 3d-modelling
level: beginner
time: 10 min
menu: Model › Add Solids
tool: Rectangle (Basic)
keywords: table, 3D table, furniture, legs, table top, extrude, add solids, model furniture, simple 3D model
related: model-a-room-in-3d, draw-a-box-as-an-extruded-rectangle, extrude-a-shape-to-a-height, open-the-3d-view
---

A table is a good first model because it is made of a few plain boxes, and each part has its own height. In this tutorial you draw four legs and a top, give each its height, and join them into one solid. The table is 1200 mm wide, 700 mm deep and 740 mm high, with the top 40 mm thick.

![The finished table in the 3D view, seen from above at an angle](img/model-a-simple-table-in-3d-6.webp)

## What you need

- A new, empty drawing. Sizes are in millimetres.
- The Rectangle tool, which is in the top bar.

## Steps

### 1. Draw the legs

Each leg is a 60 mm square. You draw the four legs first, so that they can be extruded together to 700 mm.

1. Click **Rectangle** in the top bar.

   ![The top bar with the Rectangle button marked](img/model-a-simple-table-in-3d-1.webp)

2. Drag four 60 mm squares, in millimetres, at the four corners of the table's footprint:
   - from (0, 0) to (60, 60)
   - from (1140, 0) to (1200, 60)
   - from (0, 640) to (60, 700)
   - from (1140, 640) to (1200, 700)

3. Press <kbd>Esc</kbd> to stop drawing rectangles.

   ![The four legs drawn in plan at the corners of a 1200 by 700 mm footprint](img/model-a-simple-table-in-3d-2.webp)

### 2. Extrude the legs to 700 mm

4. Choose **Edit › Select All** so that the four legs are selected.

5. Choose **Model › Extrude…**. In the **Create Extrude** dialog, click in **Extrusion** and type **700**.

   ![The Create Extrude dialog with an Extrusion of 700 mm](img/model-a-simple-table-in-3d-3.webp)

6. Click **Extrude**. Each leg becomes a solid 700 mm high.

### 3. Draw and extrude the top

The top is one rectangle over the legs. It is drawn alone, so that it is the only thing selected when you extrude it.

7. Drag from (0, 0) to (1200, 700) for the top.

   ![The table top drawn over the legs in plan, selected](img/model-a-simple-table-in-3d-4.webp)

8. Choose **Model › Extrude…**, type **40** in **Extrusion**, and click **Extrude**. The top is now 40 mm thick, but it still starts at the floor.

### 4. Raise the top to the height of the legs

9. Look at **Object Info** on the right. The top is selected, and it shows **Bottom** and **Height**. Click in **Bottom**, type **700** and press <kbd>Enter</kbd>. The top's bottom moves up to 700 mm, and its height stays 40 mm, so it stops at 740 mm.

   ![Object Info for the top, with Bottom set to 700 mm](img/model-a-simple-table-in-3d-5.webp)

### 5. Join the parts and look at the table

10. Choose **Edit › Select All**, then **Model › Add Solids**. The five parts become one solid.

11. Choose **View › 3D View** to see the table.

    ![The table in the 3D view](img/model-a-simple-table-in-3d-6.webp)

## Tips

- If the top does not sit on the legs, check the **Bottom** in **Object Info**. It should read 700 mm.
- Draw the legs before the top. A new rectangle is selected when you draw it, so the top can be extruded on its own with no need to select it.
- To change the table's footprint later, select the top and change its **Width** and **Depth** in **Object Info**.

## What to try next

- Make a chair from the same parts: a seat extruded 450 mm up, and a back extruded above it.
- Make a box in one drag with **Extruded Rectangle**, from the **3D Modeling** tool set, for a drawer or a shelf.
- Put the table into the room from [Model a room in 3D from its plan](model-a-room-in-3d.md).
