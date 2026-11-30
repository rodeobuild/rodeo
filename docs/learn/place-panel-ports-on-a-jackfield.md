---
title: Place panel ports on a jackfield
summary: Place a row of jack pairs on a jackfield in the schematic, each named by its panel and numbered on, ready for patch cords between outputs and inputs.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Jackfield (ConnectCAD Schematics)
keywords: jackfield, jack pair, patch panel, jack panel, patch cord, video jack, audio jack, panel ports, connectcad
related: combine-and-split-panel-ports, place-connectors-on-facilities-boxes, connect-several-devices-in-one-go
---

A jackfield is a patch panel: each jack pair takes the output that feeds it on its left and feeds an input on its right, so a patch cord can join any output to any input. Place a jackfield's pairs one at a time, or as a row, with the **Jackfield** tool.

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Jackfield**.

2. In the mode bar, choose **Linear Array**, then choose the type of jack, such as **Video Jack**. The other types are **Audio Jack**, **Data Jack** and **Optical Jack**.

   ![The mode bar for the Jackfield tool, with Linear Array and Video Jack chosen](img/place-panel-ports-on-a-jackfield-1.webp)

3. Click where the row starts, then click where it ends. Each jack pair is a device named by its panel, **A1**, and numbered on: 01, 02 and 03 down the row.

4. Choose the **Select** tool. Each pair has a socket on its left, which takes the output that feeds it, and a socket on its right, which feeds the input.

   ![Three jack pairs named A1 and numbered 01, 02 and 03](img/place-panel-ports-on-a-jackfield-2.webp)

## Tips

- With the mode bar on **Single Click**, a click places one jack pair, and clicking on a circuit splits it with the pair in it.
- The next port counts on from the one before, to the panel's size and on to the next panel.
- For a jack pair that is joined through when no patch cord is in it, use the **Linked Jackfield** tool.
- **Tool preferences** sets the prefix, group, panel and port that the next jack pairs take, and the manufacturer.
