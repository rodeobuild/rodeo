---
title: Place equipment in a rack
summary: Put equipment into a rack with the Equipment Item tool, so it takes the first free rack units from the top and keeps its unit number.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Equipment Item (ConnectCAD Layout)
keywords: place equipment, rack unit, rack U, equipment in rack, mount equipment, 1U, rack elevation, connectcad layout
related: draw-an-equipment-rack-in-3d, draw-a-device-on-the-schematic, open-the-3d-view
---

Equipment goes into a rack at the first free unit from the top, so the rack fills downwards. Draw the rack first, as in [Draw an equipment rack in plan and 3D](draw-an-equipment-rack-in-3d.md). This example puts a Vision Mixer, three units high, and a Monitor, two units high, into `RACK1`.

## Steps

1. Choose **Tool sets › ConnectCAD Layout › Equipment Item**.

   ![The tool sets menu with ConnectCAD Layout open and Equipment Item picked out](img/place-equipment-in-a-rack-1.webp)

2. Click the **Tool preferences** button in the mode bar. In **Name**, type `Vision Mixer`. In **Height**, type `133.35`, which is three rack units in millimetres. In **Height RU**, type `3`. Leave **Rack Width** on **Full** and **Mounting** on **Front**, and click **OK**.

   ![The Equipment Item Preferences dialog with Name Vision Mixer, Height 133.35 mm and Height RU 3](img/place-equipment-in-a-rack-2.webp)

3. Click over the rack. The Vision Mixer goes in at the first free unit from the top.

4. Click the **Tool preferences** button again. Set **Name** to `Monitor`, **Height** to `88.9` and **Height RU** to `2`, and click **OK**. Then click over the rack. The Monitor goes in under the Vision Mixer.

5. Choose the **Select** tool, and click the right-hand edge of the Monitor's outline in the plan. Clicking inside the rack selects the rack instead. In Object Info, type `Rack U` in **Filter by name**.

   ![Object Info for the Monitor, showing Rack U 38](img/place-equipment-in-a-rack-3.webp)

## Rack U

**Rack U** is the lowest unit the equipment takes, counted up from the bottom of the rack. The Vision Mixer takes units 40, 41 and 42, the top three of a 42-unit rack, so its Rack U is 40. The Monitor takes units 38 and 39, so its Rack U is 38.

## Tips

- **Height RU** sets how many units the equipment takes. **Height** sets the size it is drawn at. Changing Height RU in the preferences does not change Height, so set both, as in the steps.
- Click outside any rack to put equipment on its own, with its front at the click.
- With **Link device name** on, equipment named after a device on the schematic takes that device's make, model and size. See [Draw a device on the schematic](draw-a-device-on-the-schematic.md).

## Limits

- Modular equipment, which goes into a rack frame's slots, is set with **Modular** and **Number of Slots** in the same preferences. This tutorial does not cover rack frames.
