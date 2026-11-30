---
title: Model a cup by cutting a hollow from a solid
summary: Make a cup as two cylinders, a solid outside and a smaller one inside it, then subtract the inner solid so the cup is hollow with a floor.
kind: tutorial
area: 3d-modelling
level: intermediate
time: 10 min
menu: Model › Subtract Solids
tool: Circle
keywords: model a cup, hollow solid, subtract solids, cylinder with hole, mug model, cup from cylinders, boolean subtract
related: cut-a-hole-in-a-solid, join-two-solids-into-one, extrude-a-shape-to-a-height
---

A cup is a solid cylinder with a smaller cylinder taken out of its top. You make the outside as a circle extruded up 3000 mm, and the inside as a smaller circle extruded the same height and raised 300 mm, so it leaves a floor. **Subtract Solids** then takes the inside away from the outside. The picture at the end is the cup in the 3D view.

## What you will make

A cup 3600 mm across and 3000 mm high, with walls 200 mm thick and a floor 300 mm thick. It is one solid, so you can select it and move or delete it as one object.

## What you need

A blank drawing, from the start screen or **File › New**.

## Steps

1. Choose the **Circle** tool from the top bar. Drag from the centre of the drawing, at 0, 0, out to 2000 mm to the right, for the outside. Then drag again from the same centre out to 1800 mm, for the inside. Click **Select** in the top bar.

   ![Two concentric circles in the plan, the outer one radius 2000 mm and the inner 1800 mm](img/model-a-mug-with-a-sweep-1.webp)

2. Click the outer circle, on its edge at 2000 mm to the right of the centre. Choose **Model › Extrude…**. In the dialog, type `3000` in **Extrusion**, and click **Extrude**. The outer circle is now a solid 3000 mm high.

   ![The Extrude dialog with Extrusion set to 3000](img/model-a-mug-with-a-sweep-2.webp)

3. Click the inner circle, on its edge at 1800 mm, and choose **Model › Extrude…** again. Type `3000` in **Extrusion**, and click **Extrude**. Both circles are now solids. The inner one is the one that will be taken away.

4. With the inner solid still selected, open **Object Info** on the right. Type `300` in **Bottom**. The inner solid now starts 300 mm up, so a floor is left under it. **Height** still reads 3000 mm.

   ![Object Info for the inner solid, with Bottom 300 mm and Height 3000 mm](img/model-a-mug-with-a-sweep-3.webp)

5. Choose **Edit › Select All**, so that both solids are selected. Choose **Model › Subtract Solids**.

   ![The Model menu with Subtract Solids picked out](img/model-a-mug-with-a-sweep-4.webp)

6. Choose **View › 3D View** and wait for the cup to be drawn. The outside is a solid wall, and the inside is hollow down to the floor.

   ![The cup in the 3D view, with a hollow inside and a floor 300 mm up](img/model-a-mug-with-a-sweep-5.webp)

## Variations

- Make the walls thicker by drawing the inner circle smaller before you extrude it. The wall is the outer radius minus the inner radius.
- To add something to the cup, such as a second solid, select both and choose **Model › Add Solids**. [Join two solids into one](join-two-solids-into-one.md) has the steps.

## Tips

- **Subtract Solids** takes the other solids from the backmost one, so extrude the outside first, as this example does.

## Limits

- This cup has no handle. A handle needs a curved path, and that is a different tool, **Model › Sweep…**, described in the [3D modelling guide](../guide/3d-modeling.md).
