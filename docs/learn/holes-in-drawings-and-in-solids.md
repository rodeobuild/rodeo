---
title: Holes in drawings and in solids: what each tool does
summary: Tell a 2D drilled hole, which is a symbol on a drawing, from a 3D drilled hole, which is a solid you cut from a model with Subtract Solids.
kind: concept
area: detailing-machine
level: beginner
time: 3 min
menu: Model › Subtract Solids
tool: Hole - Drilled (Detailing)
keywords: drilled hole, 3D hole, hole in solid, subtract solids, tapped hole, drawing hole, boolean hole
related: draw-a-drilled-hole-plain-or-countersunk, cut-a-hole-in-a-solid, cut-a-bolt-hole-through-a-solid
---

A hole can be drawn in a drawing or cut through a solid. Rodeo has a tool for each, and they are not interchangeable: one is a symbol you can read, the other is a shape that takes material away.

## Holes in drawings

**Hole - Drilled** and **Hole - Tapped (Metric)** or **(Inch)** are in the **Detailing** tool set. They draw a hole as lines, seen from the top or cut through its axis. A plain hole, a counterbored one and a countersunk one are each drawn in the mode bar. A hole drawn this way is a plain grouped object, and it does not appear in the 3D view.

![Two holes of 20 mm drawn in plan: the one on the left a 2D drilled hole, the one on the right a 3D drilled hole, which looks the same from the top](img/holes-in-drawings-and-in-solids-1.webp)

## Holes in solids

The **- 3D** tool beside each one, such as **Hole - Drilled - 3D**, places a real hole. It is a solid shaped like the hole, with its mouth at the layer's level and running down. It is seen from the top like the 2D hole, so the two look the same in plan. The difference shows once you cut with it.

To cut the hole from a solid, select the solid and the hole solid, then choose **Model › Subtract Solids**. The hole is removed from the solid. [Cut a hole in a solid with another solid](cut-a-hole-in-a-solid.md) shows the steps for a block.

## Which to use

- For a drawing of a plate, a flange or a detail, use the 2D hole.
- For a model you will view in 3D or cut from, use the 3D hole and Subtract Solids.
- The 3D hole is a separate object from its 2D drawing, so it is not grouped with it.

## Limits

- The 3D tapped hole is drawn at its tap drill's size, with no thread.
