---
title: Combine ports into one panel and split it back
summary: Join several term panel ports of one name into a single panel device with a row for each port, then split it back into separate ports.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
menu: Stage › ConnectCAD › Combine Panels
tool: Term Panel (ConnectCAD Schematics)
keywords: combine panels, split panels, term panel, panel ports, panel device, port rows, connectcad
related: place-panel-ports-on-a-jackfield, add-input-and-output-sockets, signal-flow-devices-sockets-and-circuits
---

A panel with many ports is easier to draw as one device, with a row for each port, and easier to read as separate devices. **Combine Panels** and **Split Panels** change between the two, and the circuits stay joined to the ports they were on.

Both work on the selection. Combine needs two or more panel devices with the same name and type on one layer. Split needs a panel device with more than one port.

## Steps

1. Choose the **Term Panel** tool from **Tool sets › ConnectCAD Schematics**.

2. In the mode bar, open **Placement** and choose **Linear Array**.

   ![The mode bar with Linear Array chosen for the Term Panel tool](img/combine-and-split-panel-ports-1.webp)

3. Click where the row starts, then click where it ends. Each port is a separate panel device, numbered on: 01, 02, 03 down the row.

4. Choose the **Select** tool, then choose **Edit › Select All**.

5. Choose **Stage › ConnectCAD › Combine Panels**. The ports become one device with a row for each port, in the place of the first port, and it stays selected.

   ![The Stage › ConnectCAD menu with Combine Panels picked out](img/combine-and-split-panel-ports-2.webp)

   ![Three term panel ports combined into one device, with a row for each port](img/combine-and-split-panel-ports-3.webp)

6. To put them back, keep the combined device selected and choose **Stage › ConnectCAD › Split Panels**. Each row becomes a device of its own, stacked below the first, with its circuits kept.

   ![Three term panel devices again after Split Panels](img/combine-and-split-panel-ports-4.webp)

## Tips

- Combine only joins devices with the same name and type. Ports named by another panel stay where they are.
- Split puts the new devices below the original, so check that they do not sit on other devices.
