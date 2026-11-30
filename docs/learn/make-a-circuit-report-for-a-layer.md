---
title: Make a circuit report for a layer
summary: Run Current Layer Circuit Report to list every circuit on a ConnectCAD schematic layer, with its signal, its source and its destination, as a worksheet.
kind: how-to
area: connectcad
level: beginner
time: 3 min
menu: Stage › ConnectCAD › Current Layer Circuit Report
tool: Connect (ConnectCAD Schematics)
keywords: circuit report, cable report, circuit list, signal list, connectcad report, schematic list, all layers
related: make-a-device-report-with-totals, turn-a-report-into-a-cable-list, number-the-cables-by-signal-or-sequence, connect-two-devices-with-a-circuit
---

The circuit report lists every circuit on the active layer of a schematic, one row for each: its signal, the device and socket it starts at, and the device and socket it ends at. It is a worksheet, so you can read it in the editor and print or export it.

This example has Camera 1 and Vision Mixer joined by two circuits of the same signal, SDI.

## Steps

1. Draw the two devices and join their sockets with circuits, as in [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md). Here Camera 1's OUT1 goes to the Vision Mixer's IN1, and its OUT2 to the Vision Mixer's IN2.

2. Choose the **Select** tool, and click an empty part of the drawing so that nothing is selected.

3. Choose **Stage › ConnectCAD › Current Layer Circuit Report**. The report opens in the worksheet editor, titled **Current Layer Circuit Report**. Each circuit is on its own row, with **SDI** under **Signal**, and the source and destination under **Source Device**, **Source Socket**, **Destination Device** and **Destination Socket**.

   ![The circuit report with two rows: Camera 1 OUT1 to Vision Mixer IN1, and Camera 1 OUT2 to Vision Mixer IN2](img/make-a-circuit-report-for-a-layer-1.webp)

4. Click **Done** to close the editor. The circuits in the drawing are the ones the report lists: here the two circuits marked 1 and 2.

   ![The two circuits of the report, marked 1 and 2, between Camera 1 and Vision Mixer](img/make-a-circuit-report-for-a-layer-2.webp)

## Tips

- The **Number** and **Cable** columns are blank until you number the cables. See [Number the cables by signal or sequence](number-the-cables-by-signal-or-sequence.md).
- **Stage › ConnectCAD › All Layers Circuit Report** lists the circuits on every layer in one worksheet, with a **Layer** column first.
- The report holds the circuits as they are when you run it. Run it again after you change the drawing.
