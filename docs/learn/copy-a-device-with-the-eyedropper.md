---
title: Copy a device's sockets to others
summary: Pick up a device with the Device eyedropper, then apply it to other devices so they take its sockets, manufacturer and description.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Device (ConnectCAD Schematics), Pick Up and Apply
keywords: eyedropper, copy device, pick up device, apply properties, copy sockets, match devices, connectcad
related: draw-a-device-on-the-schematic, add-input-and-output-sockets, connect-several-devices-in-one-go
---

When several devices are of one kind, draw the first one with its sockets and copy them to the rest. The **Device** tool's eyedropper picks a device up and applies it to others, so each one takes the same sockets, in the same places, with the same manufacturer and description.

This example has Camera 1 with two outputs, and two empty cameras to copy them to.

## Steps

1. Draw **Camera 1** with **Tool sets › ConnectCAD Schematics › Device**, as in [Draw a device on the schematic](draw-a-device-on-the-schematic.md). Give it a **Description** of `PTZ camera` and a **Manufacturer** of `Acme` in **Tool preferences**.

2. Add two outputs on its right edge with the **Socket** tool, as in [Add input and output sockets to a device](add-input-and-output-sockets.md).

3. Draw **Camera 2** and **Camera 3** with the **Device** tool. Give them the descriptions `Dome camera` and `Bullet camera`, and leave them with no sockets.

   ![Camera 1 with two outputs beside Camera 2 and Camera 3, which have none](img/copy-a-device-with-the-eyedropper-1.webp)

4. Choose the **Device** tool and click **Pick Up** in the mode bar. Click **Camera 1**. The mode bar moves on to **Apply**.

   ![The mode bar with Pick Up chosen](img/copy-a-device-with-the-eyedropper-2.webp)

5. Click **Camera 2**, then click **Camera 3**. Each one gets the two outputs in the same places, and takes Camera 1's manufacturer and description. Their names stay as they were.

   ![Camera 2 and Camera 3 with OUT1 and OUT2 and the description PTZ camera](img/copy-a-device-with-the-eyedropper-3.webp)

6. Choose the **Select** tool when you have finished.

## Tips

- Click a device that is selected with others to apply the eyedropper to all the selected devices at once.
- **Tool preferences** in Apply mode sets the **Eyedropper Transfer Preferences**. Tick **Manufacturer** or **Description (model)** to apply only to devices already made by, or described as, the same. **Missing Socket Action** says what happens to a device's sockets that the one you picked up does not have. **Transfer attached records** copies the records too.
- Pick Up does not copy the name or tag, so each device keeps its own.

## Limits

Apply works on devices only. Distribution amplifiers, panels, externals and adapters are not transferred.
