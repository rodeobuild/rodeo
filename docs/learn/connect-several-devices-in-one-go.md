---
title: Connect several devices in one go
summary: Select two or more devices on a ConnectCAD schematic and join all their facing sockets with one command, Connect Selected.
kind: mini
area: connectcad
level: beginner
time: 2 min
menu: Stage › ConnectCAD › Connect Selected
keywords: connect selected, connect many, join sockets, bulk connect, circuits at once, connectcad
related: connect-two-devices-with-a-circuit, add-input-and-output-sockets, draw-a-device-on-the-schematic
---

**Connect Selected** joins the sockets of the selected devices that face each other, so you do not draw each circuit with the **Connect** tool. This example has Camera 1 and the Vision Mixer, each with two sockets facing across the gap.

## Steps

1. Draw the two devices and add their sockets as in [Add input and output sockets to a device](add-input-and-output-sockets.md): Camera 1 has outputs OUT1 and OUT2 on its right side, and the Vision Mixer has inputs IN1 and IN2 on its left side.

2. Choose the **Select** tool. Drag a box round both devices, so that both are selected.

3. Choose **Stage › ConnectCAD › Connect Selected**.

   ![The ConnectCAD menu with Connect Selected marked 1](img/connect-several-devices-in-one-go-1.webp)

4. A circuit is drawn from OUT1 to IN1, and from OUT2 to IN2. Click empty drawing to clear the selection.

   ![Two circuits drawn at once between Camera 1's outputs and the Vision Mixer's inputs](img/connect-several-devices-in-one-go-2.webp)

## Tips

- Select only the devices you want joined: the command works on the selection.
