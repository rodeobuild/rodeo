---
title: Rig a truss on two towers with lights, in 3D
summary: Run a straight truss between two truss towers, hang lights on it, and see the rig stand in the 3D view.
kind: tutorial
area: stage
level: intermediate
time: 10 min
menu: Rigging › Straight Truss
tool: Straight Truss (Rigging)
keywords: truss rig, goalpost, truss tower, lighting truss, stage rig, 3D truss, hang lights on truss
related: stand-a-truss-tower-on-plate, draw-a-truss-that-hangs-in-3d, join-trusses-at-a-corner-or-cross, place-a-lighting-instrument-and-aim-it
---

A common small rig is a truss run across the stage and carried at each end by a tower, with lights hung along it. You draw the truss in plan, stand the towers under its ends, and hang the lights. The 3D view then shows the whole rig standing. Give the towers the truss's Height, so they reach it.

In this tutorial you will draw a 5 m truss, stand two towers under its ends, hang two lights on it and look at the rig in 3D.

![The finished rig in 3D: a truss standing on two towers with two lights hung from it](img/rig-a-stage-with-trusses-in-3d-4.webp)

## What you need

A new blank drawing in millimetres at 1:100. Rodeo draws the 3D view from the same drawing, so you need nothing else.

## Steps

### 1. Draw the truss

1. Click the tool sets button in the top bar, and choose **Rigging › Straight Truss**. The bar at the foot of the window says what to drag.

   ![The tool sets menu with Rigging open and Straight Truss picked out](img/rig-a-stage-with-trusses-in-3d-1.webp)

2. Drag from the point 0, 0 to the point 5000, 0 on the drawing. The truss runs from the first point to the second, centred on the line. Its sections are 3000 mm long, so the last one is 2000 mm and is drawn in red, as the short last section.

### 2. Set the towers' height

3. Click the tool sets button, and choose **Rigging › Truss Tower**.
4. Click **Tool preferences**. Type `6000` in **Height**.

   ![The Truss Tower preferences with Height set to 6000](img/rig-a-stage-with-trusses-in-3d-2.webp)

5. Click **OK**.

### 3. Stand the towers under the truss

6. Click the drawing at 0, 0, then at 5000, 0. Each click stands a tower on a base plate, with the plate lying on the layer. Its middle sits on the point.

### 4. Hang two lights

7. Click the tool sets button, and choose **Rigging › Lighting Device**.
8. Click the truss at 2000, 0 where the first light hangs, then click 2000, -3000 where it should focus. Do the same at 4000, 0 for the second light.
9. Choose the **Select** tool, then fit the drawing.

   ![The plan with the truss, the two towers and two lights hung along the truss](img/rig-a-stage-with-trusses-in-3d-3.webp)

### 5. See the rig in 3D

10. Click **3D** in the top bar. The truss stands between the towers, and each light hangs below it, turned to its focus.

## Tips

- Give the towers the truss's **Height**, so the truss sits on their tops. The towers here are 6000 mm high.
- In 3D each light hangs under the truss, as the last picture shows.

## Limits

- Rodeo does not check the towers against the load on them. For the load figures on a rig, see [Check the load on a rig](check-the-load-on-a-rig.md), which are estimates.
- A truss joined to another truss at a corner or a cross uses its own tool. See [Join trusses at a corner or cross](join-trusses-at-a-corner-or-cross.md).
