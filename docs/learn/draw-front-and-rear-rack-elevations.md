---
title: Draw front and rear rack elevations
summary: Draw the front and rear of a selected equipment rack as viewports on a new sheet, with its equipment and its rack units numbered.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
menu: Stage › ConnectCAD Layout › Create Rack Elevation…
tool: Equipment Item (ConnectCAD Layout)
keywords: rack elevation, rack drawing, front elevation, rear elevation, rack units, equipment rack sheet, connectcad layout
related: place-equipment-in-a-rack, draw-an-equipment-rack-in-3d, draw-a-riser-sheet-of-cable-network
---

A rack elevation is the front and rear of a rack drawn flat, as a rack drawing would show it, with each piece of equipment named and the rack units numbered.

This example uses `RACK1` with a Vision Mixer and a Monitor in it, from [Place equipment in a rack](place-equipment-in-a-rack.md).

## Steps

1. Click the **Select** tool and click the rack's body in the plan, away from its equipment's outlines. Its Object Info shows **Rodeo Equipment Rack**.

2. Choose **Stage › ConnectCAD Layout › Create Rack Elevation…**. The command works on the rack you have selected.

3. In **Create Rack Elevation**, leave **Sheet Layer (Destination)** on **New Sheet Layer**, and leave **Viewport Name** as the rack's name, `RACK1`. Both **Front** and **Rear** are ticked under **Views to Create**. Click **OK**.

   ![The Create Rack Elevation dialog with a new sheet layer, the viewport name RACK1, and Front and Rear ticked](img/draw-front-and-rear-rack-elevations-1.webp)

4. The new sheet layer, **Sheet-1**, is made, with two viewports side by side. The Vision Mixer and the Monitor show in the front view, because they are mounted on the front. The rear view is empty because nothing is mounted on the rear. Each view has its rack units numbered down the side.

   ![Two rack viewports side by side on Sheet-1, the front showing the Vision Mixer and the Monitor, and the rear empty](img/draw-front-and-rear-rack-elevations-2.webp)

## Tips

- To draw an elevation for more than one rack, select them all before you choose the command. The racks are drawn side by side in one view.
- Untick **Rear** to draw the front alone.

