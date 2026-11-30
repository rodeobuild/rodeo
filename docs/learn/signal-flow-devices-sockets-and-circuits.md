---
title: Devices, sockets and circuits: how signal flow is drawn
summary: See how ConnectCAD draws signal flow, with devices as boxes, sockets for inputs and outputs, and circuits joining an output to an input.
kind: concept
area: connectcad
level: beginner
time: 5 min
tool: Device, Socket and Connect (ConnectCAD Schematics)
keywords: signal flow, schematic, connect devices, socket, circuit, input output, AV schematic, cable
related: draw-a-device-on-the-schematic, add-input-and-output-sockets, connect-two-devices-with-a-circuit, number-the-cables-by-signal-or-sequence
---

A ConnectCAD schematic shows how a signal moves through a system: a camera's picture goes to a vision mixer, and the mixer's output goes to a monitor. The schematic is made of three kinds of thing, and the picture below uses all three.

![Camera 1, Vision Mixer and Monitor on a schematic, with the parts numbered 1 to 4](img/signal-flow-devices-sockets-and-circuits-1.webp)

1. **A device** is a box with its name above it, such as Camera 1 or Vision Mixer. It stands for one piece of equipment. A device has no signal of its own: it is the sockets on its box that carry signals.

2. **A socket** is a connection point on a device's box, drawn as a small triangle with its name beside it. A red triangle pointing out is an **output**, and a green one pointing in is an **input**. Here OUT2 is an output of Camera 1. Each socket also has a signal (SDI, HDMI and so on) and a connector (BNC, HDMI and so on), which you set in the tool's preferences or in the socket's own editor.

3. **A circuit** is the cable run between two sockets. Rodeo draws it as a line through any corners you click. It is coloured by its signal, and it stays with its sockets when you move a device. Here the circuit from OUT2 to IN2 is the one numbered 3. Select a circuit to see its **Signal** in Object Info.

## What joins to what

A circuit runs from an output to an input. **Connect** refuses to join two inputs or two outputs, and it says why. A **bi-directional** socket can take a signal in and send one out, so it can join either kind.

Connect does not check the signal. A circuit joining SDI to HDMI is drawn, and **Check Drawing** marks it as a problem. See [Check a schematic for errors](check-a-schematic-for-errors.md).

## Which tool to use

- Use **Device** once for each piece of equipment. [Draw a device on the schematic](draw-a-device-on-the-schematic.md) shows how.
- Use **Socket** for each connection on a device. [Add input and output sockets to a device](add-input-and-output-sockets.md) shows how.
- Use **Connect** for each cable run between two sockets. [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md) shows how.

Once the circuits are drawn, [Number the cables by signal or sequence](number-the-cables-by-signal-or-sequence.md) gives each one a number for the cable list. The whole range of ConnectCAD tools is in the [ConnectCAD guide](../guide/connectcad.md).
