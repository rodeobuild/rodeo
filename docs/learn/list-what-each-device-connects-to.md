---
title: List what each device connects to
summary: Make a Device Connections Report worksheet that lists every socket of every device and the device at its other end of each circuit.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
menu: Stage › ConnectCAD › Device Connections Report
keywords: device connections report, connections list, what connects to what, sockets report, circuit list, connectcad
related: make-a-device-report-with-totals, make-a-circuit-report-for-a-layer, connect-two-devices-with-a-circuit
---

The **Device Connections Report** lists each device with its sockets, and for each socket the circuit that leaves it and the socket it connects to. Use it to check a drawing by hand, or to see what a device is wired to.

This example has Camera 1 wired to Vision Mixer by one circuit, from [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md).

## Steps

1. Choose **Stage › ConnectCAD › Device Connections Report**. Rodeo makes a new worksheet, named for the report, and opens it in **Edit Worksheet**.

   ![The Stage menu's ConnectCAD submenu with Device Connections Report picked out](img/list-what-each-device-connects-to-1.webp)

2. Read the rows. Each device has a heading row with its name and layer, then a row for each socket. For **Camera 1**, the socket **OUT1** is connected to **Vision Mixer : IN1**.

   ![The Edit Worksheet dialog for the Device Connections Report, with OUT1 on Camera 1 connected to Vision Mixer : IN1](img/list-what-each-device-connects-to-2.webp)

3. A socket with no circuit reads **Not connected** in its **Connected To** column.

4. Click **Done**. The worksheet stays in the drawing with the rows you read.

## Tips

- Each row's cells can be edited before you click **Done**, which is useful for notes. Changes go into the drawing on **Done**, and **Undo** takes them back.
- For the same list as a cable list, use **Convert Report to List**, as in [Turn a report into a cable list](turn-a-report-into-a-cable-list.md).
