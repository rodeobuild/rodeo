---
title: Extrude a chain of shapes along a path
summary: Run a profile of shapes along a path you click, with the back shape mitred round the corners and the shape in front repeated as ribs.
kind: mini
area: architecture
level: intermediate
time: 3 min
menu: Tool sets › Building Shell › Chain Extrude
tool: Chain Extrude (Building Shell)
keywords: chain extrude, sweep along path, extrude along path, profile along path, ribs, railing section
related: draw-a-steel-or-timber-member, draw-a-straight-stair, draw-a-column-in-a-plan
---

Chain Extrude runs a profile along a path, such as a band round a building's edge. You draw the profile first, then click the path.

## Steps

1. Choose the **Rectangle** tool. Drag a square of 400 mm, from -200, -200 to 200, 200 mm, centred on the origin. This is the back shape.

2. Drag a smaller square of 160 mm, from -80, -80 to 80, 80 mm, over it. This is the shape in front, which repeats along the path.

3. Choose the **Select** tool, then drag a box round both squares so both are selected.

4. Click **Tool sets**, choose **Building Shell**, then **Chain Extrude**. The mode bar reads **Chain Extrude** with its hint.

   ![The mode bar showing the Chain Extrude tool and its hint](img/extrude-chain-of-shapes-along-path-1.webp)

5. Click the path's corners: 0, 0, then 4000, 0, then 4000, 3000 mm. Press <kbd>Enter</kbd> to end the path.

6. Click **Select** in the top bar. The chain is drawn along the path, with the back shape mitred at the corner and the small squares repeated along the sides.

   ![A band turning a corner, with small ribs repeated along it](img/extrude-chain-of-shapes-along-path-2.webp)

## Tips

- Double-click, or press <kbd>Enter</kbd>, ends a path. A click on its first corner closes it.

## Limits

- The chain can't be reshaped, and its profile can't be edited afterwards.
