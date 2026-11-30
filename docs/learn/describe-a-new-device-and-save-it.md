---
title: Describe a new device and save it
summary: Describe a device's make, model, sizes and sockets in the Device Builder, place it on the schematic, and pick it again by make and model.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Device Builder (ConnectCAD Schematics)
keywords: device builder, make and model, device list, describe device, device database, new device, sockets, connectcad
related: draw-a-device-on-the-schematic, add-input-and-output-sockets, copy-a-device-with-the-eyedropper
---

The **Device Builder** describes a whole device in one dialog, with its sockets, and places it on the schematic. Rodeo keeps each device you describe in your devices in this browser, so you can pick it again by make and model.

## Steps

1. Choose **Tool sets › ConnectCAD Schematics › Device Builder**.

2. Click where the device's top left goes. The **Device Builder** opens.

3. Type the **Make** `Yamaha`, the **Model** `MTX3`, a **Device Name** such as `MIX1`, and a **Display Description** such as `Digital mixer`. The preview on the right shows the device as you type.

   ![The Device Builder with Yamaha, MIX1 and Digital mixer filled in, and the rows Use, Type, Signal and Connector showing](img/describe-a-new-device-and-save-it-1.webp)

4. The sockets are rows at the foot of the dialog. The first row is one **IN** socket with **SDI** and **BNC** on the **Left** side, and the second is one **OUT** on the **Right**. Change a row's **#** to add more sockets of that kind, or click **Add** for another row.

5. Click **OK**. The device is placed with its top left at your click, and it is kept in your devices.

   ![The device placed on the schematic, with IN1 on its left and OUT1 on its right](img/describe-a-new-device-and-save-it-2.webp)

6. To place the same device again, choose **Device Builder** and click where it should go. Open the **Make/Model** drop-down at the top right and choose **Yamaha MTX3**. Its fields are filled in from the saved device.

   ![The Device Builder with Yamaha MTX3 chosen in Make/Model](img/describe-a-new-device-and-save-it-3.webp)

7. Click **OK**. The new device takes the next name, **MIX2**, because MIX1 is in the drawing.

   ![Two mixers on the schematic, MIX1 and MIX2](img/describe-a-new-device-and-save-it-4.webp)

## Tips

- **Create Temporary Device** places the device without keeping it in your devices.
- The **Device Builder** tool's preferences set the box's minimum width, the space at its top and bottom, and whether the device list is offered.
