---
title: Make a list of what is in a rack
summary: Make a worksheet of the equipment in a rack, from the top down, with each piece's rack units, make, model and the free units left.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Make Rack Equipment Worksheet (ConnectCAD Layout)
keywords: rack list, rack schedule, rack contents, equipment list, rack units, free units, rack worksheet, equipment schedule
related: place-equipment-in-a-rack, draw-an-equipment-rack-in-3d, draw-front-and-rear-rack-elevations
---

A rack list is the equipment in one rack, position by position, so you can check what is racked and how many units are left free. **Make Rack Equipment Worksheet** makes it as a worksheet, with the columns you choose.

This example uses `RACK1` with a Vision Mixer and a Monitor in it, from [Place equipment in a rack](place-equipment-in-a-rack.md).

## Steps

1. Choose **Tool sets › ConnectCAD Layout › Make Rack Equipment Worksheet**.

2. Click the rack in the plan.

3. The **Rack Equipment Columns** dialog opens. **Select Rack** shows `RACK1`. Each column has a tick under **Use**: leave the ones you want, and untick the rest. Drag a row by its line to change the order of the columns.

   ![The Rack Equipment Columns dialog with Select Rack set to RACK1 and a list of columns, each with a tick under Use](img/make-a-list-of-rack-contents-1.webp)

4. Click **OK**. The worksheet, **RACK1 Equipment**, lists the rack from the top. Each row gives the **Rack U** the equipment takes, its **Mounting**, its **Name** and its **Height RU**. The rows between items show **Free** and the units they cover.

   ![The RACK1 Equipment worksheet: the Vision Mixer at 40 to 42, the Monitor at 38 to 39, Free at 1 to 37, and 37 free units](img/make-a-list-of-rack-contents-2.webp)

5. Read **Free units** at the foot of the worksheet: 37 here, because the Vision Mixer and the Monitor take five of the 42 units. Click **Done** to keep the worksheet.

## Tips

- **Make** and **Model** are blank in this example. With **Link device name** ticked, equipment named after a device on the schematic takes that device's make and model, as in [Schematic and layout: two views of one system](schematic-and-layout-two-views.md).
