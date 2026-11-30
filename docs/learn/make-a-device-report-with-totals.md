---
title: Make a device report with totals
summary: Run Current Layer Device Report to list each device on a ConnectCAD schematic, with its power and a total for each kind and for the whole drawing.
kind: how-to
area: connectcad
level: beginner
time: 4 min
menu: Stage › ConnectCAD › Current Layer Device Report
tool: Device (ConnectCAD Schematics)
keywords: device report, equipment list, power total, schedule of devices, bill of equipment, connectcad report, BTU
related: make-a-circuit-report-for-a-layer, turn-a-report-into-a-cable-list, draw-a-device-on-the-schematic
---

The device report lists every device on the active layer of a ConnectCAD schematic: its name, description, manufacturer, sockets, power, BTU and weight. Below the list it adds the devices up by description and manufacturer, and gives a total for the whole layer.

This example draws two devices with a description and a manufacturer, and gives each a power in watts.

## Steps

1. Draw **Camera 1** and **Vision Mixer** with the **Device** tool, as in [Draw a device on the schematic](draw-a-device-on-the-schematic.md). In **Tool preferences**, type **Description** `Camera` and **Manufacturer** `Example Co` for Camera 1. For the Vision Mixer, use **Description** `Switcher` and the same manufacturer.

2. Choose the **Select** tool. Click Camera 1, and in **Object Info** type `30` in **Power (W)**. Click the Vision Mixer, and type `150` in **Power (W)**. The **BTU** field fills in by itself.

   ![Object Info for the Vision Mixer with Power (W) set to 150 and Auto BTU calculation ticked](img/make-a-device-report-with-totals-2.webp)

3. Choose **Stage › ConnectCAD › Current Layer Device Report**. The report opens in the worksheet editor, titled **Current Layer Device Report**. Each device is on its own row. Under **Summary** each description and manufacturer has a count and its totals, and the **Total** row adds them up: here 2 devices and 180 W.

   ![The device report: a row for each device, then Summary and a Total row of 2 devices and 180 W](img/make-a-device-report-with-totals-1.webp)

4. Click **Done** to close the editor. The report stays in the drawing as a worksheet.

## Tips

- **BTU** is worked out from the power, at 3.41 BTU an hour for each watt, while **Auto BTU calculation** is on.
- **Sockets** counts the sockets each device has, so add sockets first if you want that column filled.
- The report lists only the layer you are on.

## Limits

- The report holds the values as they are when you run it. Run it again after you change a device.
