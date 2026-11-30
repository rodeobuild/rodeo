---
title: Schematic and layout: two views of one system
summary: Understand how a ConnectCAD schematic of devices and circuits and its layout of racks and equipment describe the same system, and how a name links them.
kind: concept
area: connectcad
level: intermediate
time: 4 min
tool: Equipment Item (ConnectCAD Layout)
keywords: schematic, layout, connectcad, signal flow, racks, equipment, device name, link device name
related: draw-a-device-on-the-schematic, place-equipment-in-a-rack, check-every-circuit-has-cable-route
---

A ConnectCAD drawing has two views of one system. The **schematic** shows what connects to what: devices, their sockets and the circuits between them. The **layout** shows where things stand: the racks and the equipment in them. Neither view is a copy of the other. The name of a piece of equipment is what ties it to a device.

## The schematic

The schematic is drawn with the **ConnectCAD Schematics** tools, as in [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md). A device is a box with a name, such as **Camera 1**, and sockets down its sides. A circuit joins an output socket to an input socket and says what signal it carries. The schematic answers the question "what is connected to what".

## The layout

The layout is drawn with the **ConnectCAD Layout** tools. An equipment rack is drawn with **Equipment Rack 3D**, and the equipment is put in it with **Equipment Item**. The layout answers the question "where is it, and how big is it". A rack takes its Room ID from the layout room it stands in, and its power and weight from the equipment in it.

## One name, two views

Each piece of equipment has a **Name**. With **Link device name** ticked, the equipment is linked to the schematic device of the same name. The equipment then keeps the schematic device of that name up to date with its make, model, size and location. The device on the schematic is told where it is racked.

This example has a **Vision Mixer** device on the schematic, and an equipment item called `Vision Mixer` in **RACK1**, with **Link device name** ticked in its preferences.

![The Equipment Item preferences with Name Vision Mixer, Height RU 3 and Link device name ticked](img/schematic-and-layout-two-views-1.webp)

Once the equipment is placed in the rack, the Vision Mixer device on the schematic shows **Rack RACK1 U40** under its box. The rack itself is drawn in the layout, below the schematic.

![The schematic with Camera 1 and the Vision Mixer, and the rack below with the Vision Mixer's location written under its device](img/schematic-and-layout-two-views-2.webp)

## When to use which

- Draw the schematic first to get the signal flow right, with the circuits and sockets.
- Draw the layout when you need to know where equipment stands, how big the racks are, and what power and weight they take.
- Keep the names the same in both, or the equipment will not link to its device.

## Tips

