---
title: Draw a legend of signals on a schematic
summary: Place a Signal Legend on a ConnectCAD schematic that lists each signal in the drawing, a sample of its line and how many circuits carry it.
kind: mini
area: connectcad
level: beginner
time: 1 min
tool: Legend (ConnectCAD Schematics)
keywords: legend, signal legend, key, circuit colours, schematic, connectcad, signal count
related: connect-two-devices-with-a-circuit, check-a-schematic-for-errors, signal-flow-devices-sockets-and-circuits
---

A signal legend is a key to the circuits on a schematic. It lists each signal on the active layer, with a sample of its line, its name and how many circuits carry it. Draw it once the circuits are in place.

This example has Camera 1 and Vision Mixer joined by two circuits of the same signal, SDI.

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Legend**.

2. Click where the legend's top left goes, under the devices. Then click again to the right of it, at the same height, so the legend lies flat.

3. Choose the **Select** tool. The legend shows **Signal Legend**, then a row for each signal: here **SDI**, with the number of circuits that carry it on the right.

   ![The Signal Legend under Camera 1 and Vision Mixer, with SDI and a count of 2](img/draw-a-signal-legend-on-schematic-1.webp)

## Tips

- Choose **Tool preferences** in the mode bar before you click, to change the **Title** or untick **Show Count**.
- After you change the circuits, click the legend and then **Refresh Legend** in its Object Info. Until then it keeps the rows it was drawn with.
