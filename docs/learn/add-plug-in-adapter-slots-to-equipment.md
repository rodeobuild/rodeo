---
title: Add plug-in adapter slots to equipment
summary: Click a piece of equipment with the Adapter Slot tool and place slots on its front, so plug-in modules have a slot to fit and show as openings in 3D.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
tool: Adapter Slot (ConnectCAD Layout)
keywords: adapter slot, plug-in module, card slot, equipment slot, modular equipment, breakout, rack module
related: place-equipment-in-a-rack, draw-front-and-rear-rack-elevations, draw-an-equipment-rack-in-3d
---

Some equipment takes plug-in modules: cards that slide into a frame at the front or the rear. An adapter slot is the opening for one module. **Adapter Slot** places slots on a piece of equipment, so the module has somewhere to go and the equipment shows its openings in 3D.

This example puts slots on a Vision Mixer that stands on its own, which is the same way to place it as in [Place equipment in a rack](place-equipment-in-a-rack.md).

## Steps

1. Draw the equipment. Choose **Tool sets › ConnectCAD Layout › Equipment Item**. Click **Tool preferences**, type `Vision Mixer` in **Name**, `133.35` in **Height** and `3` in **Height RU**, and click **OK**. Click the drawing to put it down.

2. Choose **Tool sets › ConnectCAD Layout › Adapter Slot**, then click the Vision Mixer. The **Adapter Slots: Vision Mixer** dialog opens, with its front drawn as a grey panel.

3. Leave **Location** on **Front**, and **Width** and **Height** at 80 mm and 30 mm, or type your own. **Socket** is the name the next slot will take.

4. Click the grey panel where the slot goes. A slot appears, named **SLOT1**, with a cross through it, and **Socket** moves on to **SLOT2** for the next one. Click a slot to change it, or click **Delete Slot** in the **Slot** section below to remove it.

   ![The Adapter Slots dialog with one slot placed on the front, named SLOT1, and its details in the Slot section](img/add-plug-in-adapter-slots-to-equipment-1.webp)

5. Click **OK**. Click **3D** in the top bar. The slot shows as a dark opening in the front of the Vision Mixer.

   ![The Vision Mixer in 3D with a rectangular opening in its front for the slot](img/add-plug-in-adapter-slots-to-equipment-2.webp)

## Tips

- In the **Slot** section, type an **Adapter Type** to say what module goes in the slot. With the equipment linked to a device, a slot named for one of that device's sockets shows the adapter on that socket.
- **Mode** on the dialog sets whether you place slots one at a time or in rows and blocks.
