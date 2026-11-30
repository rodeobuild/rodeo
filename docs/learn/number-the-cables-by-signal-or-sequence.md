---
title: Number the cables by signal or sequence
summary: Give each circuit on a ConnectCAD schematic a cable number, such as V001, by its signal or by its place in the drawing.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
menu: Stage › ConnectCAD › Number Cables…
keywords: cable numbers, number cables, circuit numbers, cable schedule, signal letter, sequence, V001, connectcad
related: connect-two-devices-with-a-circuit, check-a-schematic-for-errors, signal-flow-devices-sockets-and-circuits
---

A cable number names a circuit so that it can be found on the cable list and on the cable's label. **Number Cables** gives every circuit on the layer a number, and keeps the numbers that are already there.

This example uses Camera 1, Vision Mixer and Monitor, with three circuits drawn between their sockets, as in [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md).

## Steps

1. Choose **Stage › ConnectCAD › Number Cables…**.

   ![The Stage menu with ConnectCAD open and Number Cables picked out](img/number-the-cables-by-signal-or-sequence-1.webp)

2. In the **Number Cables** dialog, choose a **Numbering System**. **Signal and Sequence** is the first choice. It numbers each circuit by its signal's letter, so video runs are V001, V002 and so on.

   ![The Number Cables dialog with Signal and Sequence chosen](img/number-the-cables-by-signal-or-sequence-2.webp)

3. Leave **Number** on **All circuits in the layer**, or choose **Only selected circuits** after you select some. Leave **Numbering Direction** on **Left to Right, then Down**, and **Number Format (digits)** on 3.

4. Click **OK**. Each circuit is given its number, and the numbers are written beside the circuits.

   ![The three circuits numbered V001, V002 and V003](img/number-the-cables-by-signal-or-sequence-3.webp)

## Tips

- A circuit that already has a number keeps it. To number them all again, choose **Stage › ConnectCAD › Clear Cable Numbers**, which asks you to confirm, and then number them again.
- The other systems in the list number by the source device and its socket, or in one sequence. The **Numbering Direction** decides which circuit comes first.
- **Number Format (digits)** sets how many digits the number has, from 1 to 6.
- A number that is already used somewhere else in the drawing is skipped, so no two circuits share one. [Check a schematic for errors](check-a-schematic-for-errors.md) finds any that are used twice.
