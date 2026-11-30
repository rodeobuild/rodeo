---
title: Build a simple AV signal flow
summary: Draw a camera, vision mixer and monitor on a ConnectCAD schematic, wire them together, number the cables, and check them.
kind: how-to
area: connectcad
level: intermediate
time: 25 min
tool: ConnectCAD Device
keywords: AV signal flow, camera, vision mixer, monitor, sockets, number cables, check drawing, ConnectCAD
related: check-a-schematic-for-errors, number-the-cables-by-signal-or-sequence, place-equipment-in-a-rack, draw-a-device-on-the-schematic, add-input-and-output-sockets, connect-two-devices-with-a-circuit
---

A signal flow shows which device feeds which. This tutorial draws three devices on the ConnectCAD schematic, a camera feeding a vision mixer feeding a monitor, gives each one sockets, connects them, numbers the cables and checks the drawing. 

![The schematic: Camera 1 to Vision Mixer to Monitor, each connection running from an output socket to an input socket](img/build-an-av-signal-flow-with-rack-1.webp)

## What you need

- The **ConnectCAD Schematics** tool set, for **Device**, **Socket** and **Connect**.
- The **Stage › ConnectCAD** menu, for **Number Cables…** and **Check Drawing…**.

The drawing starts empty, in millimetres.

## 1. Draw the three devices

A device is drawn as a box on the schematic and named by you.

1. Open **Tool sets** and choose **ConnectCAD Schematics › Device**.
2. Click **Tool preferences**, type `Camera 1` in **Device Name** and click **OK**.
3. Drag a box on the drawing about 4 m wide and 2.4 m high. The device appears with its name above it.
4. Set **Device Name** to `Vision Mixer` and drag a box to its right.
5. Set **Device Name** to `Monitor` and drag a box below the mixer.

## 2. Add sockets

Each socket is a connector on a device. Inputs take a signal, outputs send one.

1. Choose **ConnectCAD Schematics › Socket**.
2. In the mode bar, choose **Input**.
3. Click the left edge of the **Vision Mixer** and then the left edge of the **Monitor**. Each gets an input, named **IN1**.
4. In the mode bar, choose **Output**.
5. Click the right edge of **Camera 1**, and the right edge of the **Vision Mixer**. Each gets an output, named **OUT1**.

## 3. Connect them

1. Choose **ConnectCAD Schematics › Connect**.
2. Click the output of **Camera 1**, then the input of the **Vision Mixer**. A line joins them.
3. Click the output of the **Vision Mixer**, then the input of the **Monitor**. The line runs round the corner to the monitor.

The picture at the top of this tutorial shows the drawing at this point.

## 4. Number the cables

Each circuit needs a cable number. The editor can give them all at once.

1. Choose **Stage › ConnectCAD › Number Cables…**.
2. Click **OK**. The default numbers each cable by its signal, so both lines take a number such as **V001** and **V002**.

![The Stage menu open at ConnectCAD, with Number Cables picked out](img/build-an-av-signal-flow-with-rack-2.webp)

The numbers appear beside each line.

## 5. Check the drawing

**Check Drawing** looks for a socket name used twice, a device name used twice or missing, a circuit whose device has gone, and a circuit joining sockets of different signals.

1. Choose **Stage › ConnectCAD › Check Drawing…** and click **OK**.
2. Choose **Stage › ConnectCAD › ConnectCAD Status**.

With these three devices the status says **No issues found.**

![The ConnectCAD Status panel reading No issues found](img/build-an-av-signal-flow-with-rack-3.webp)


## Tips

- Number cables after the last connection, so the numbers include all of them.

## Limits

- The sockets take the names **IN1** and **OUT1** by default, as the tool gives them.
- Racks and equipment are a separate job: see [Place equipment in a rack](place-equipment-in-a-rack.md).
