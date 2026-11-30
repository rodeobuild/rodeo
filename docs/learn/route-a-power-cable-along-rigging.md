---
title: Route a power cable along a rigging path
summary: Draw a cable path, then click a cable onto it so the cable follows the path, is sized into stock parts and is labelled with its run and length.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Tool sets › Rigging › Cable
tool: Cable (Rigging)
keywords: cable run, power cable, cable path, cable length, stage cable, feeder, multicore, rigging cable
related: draw-a-power-distributor-and-its-outputs, draw-a-truss-ladder-flat-or-standing, check-the-load-on-a-rig
---

A cable run on a stage or in a rig is drawn once along its route, and Rodeo sizes it and labels it for you. Draw the route as a path, then click the cable onto it: the cable follows the path to where you leave it.

## Steps

1. Choose **Tool sets › Rigging › Cable Path**. Click each corner of the route in turn, then press <kbd>Enter</kbd>. The path is drawn as a thin line.

2. Choose **Tool sets › Rigging › Cable**. Click **Tool preferences**.

3. In **Cable Preferences**, type a **Cable Run ID** such as A1. Leave **Automatically follow paths** ticked, so the cable runs along a path you click. Click **OK**.

   ![The Cable Preferences dialog with the Cable Run ID typed in and Automatically follow paths ticked](img/route-a-power-cable-along-rigging-1.webp)

4. Click on the path where the cable should start. The cable is drawn along the path from that point.

5. Click where the cable should leave the path. It leaves at the point of the path nearest your click.

6. Press <kbd>Enter</kbd> to finish. The cable is drawn thick, with its run ID and length in a label over its middle.

   ![The cable drawn along part of the path, labelled A1 and 5000 mm](img/route-a-power-cable-along-rigging-2.webp)

## Tips

- The cable is sized into the fewest stock cable parts, with a connector mark where each meets the next. The **Cable Parts** field in **Cable Preferences** lists the lengths.

## Limits

Rodeo draws the single connection described here. The distributor modes, the cable styles and inventories, and the connectors by name are not in this tool. To place a power distributor and its outputs, use the Distributor tool in the same Rigging tool set.
