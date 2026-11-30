---
title: Place connectors on facilities boxes
summary: Place input and output connectors of a custom panel at a facilities box, one at a click or a numbered row, each named by its panel and port.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Connector Panel (ConnectCAD Schematics)
keywords: connector panel, facilities box, wall box, custom panel, connector, input output, panel ports, connectcad
related: place-panel-ports-on-a-jackfield, combine-and-split-panel-ports, draw-a-rack-mount-panel-layout
---

A connector panel is a custom panel at a facilities box, such as a wall box where a room's connectors are fitted. Each connector is one device, an input or an output, that takes the circuit on its left and sends it on from its right. Place them with the **Connector Panel** tool.

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Connector Panel**.

2. In the mode bar, choose **Linear Array** for the placement. A row needs two clicks, one where it starts and one where it ends.

   ![The mode bar with Linear Array chosen for the Connector Panel tool, and Connector Panel Input chosen as its type](img/place-connectors-on-facilities-boxes-1.webp)

3. Click where the row starts, then click where it ends. Each connector is named by its panel, **BOX1**, and numbered on: 01, 02 and 03.

4. To place outputs, choose **Connector Panel Output** in the mode bar before you click.

5. Choose the **Select** tool when you have finished.

   ![Three connectors named BOX1 and numbered 01, 02 and 03, each with a green input on its left and a red output on its right](img/place-connectors-on-facilities-boxes-2.webp)

## Tips

- A single click places one connector. Clicking on a circuit puts the connector into that circuit.
- **Tool preferences** sets the **Prefix**, **Group**, **Panel** and **Port** that the next connectors take, the **Connector** type and the **Manufacturer**. The next port counts on from the one before.
- Each connector takes the circuit on its left and passes it on from its right, as a connector in the system.
