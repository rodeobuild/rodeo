---
title: Set DMX addresses for a rig
summary: Give selected lighting devices a DMX universe and start address in one go, with each next light on the next free address.
kind: how-to
area: stage
level: intermediate
time: 3 min
menu: Stage › Lighting › DMX Patch…
tool: Lighting Device (Rigging)
keywords: DMX address, DMX patch, universe, dimmer patch, lighting console, channel patch, address lights
related: patch-lights-to-channels-and-dimmers, number-every-hanging-position-at-once, export-the-patch-for-a-lighting-console
---

Each light on a DMX rig needs a universe and a start address, so the console can send it its levels. **DMX Patch…** lists the lighting devices in the drawing, and gives the ones you select addresses in order, one after another, by their footprint.

## Steps

1. Choose **Stage › Lighting › DMX Patch…**. The dialog lists every lighting device with its channel, universe, DMX address and footprint.
2. Select the devices to patch. Click the first row, then <kbd>⇧</kbd>-click the last. The patch only changes the selected rows.
3. Under **Patch Settings**, choose **Patch Universe and Address**. Leave **Universe** at 1, and **Address** at the first address to use, here 1.

   ![The DMX Patch dialog with two devices selected, Patch Universe and Address chosen, and Patch beside Address](img/set-dmx-addresses-for-a-rig-1.webp)

4. Click **Patch**. The first device takes address 1 and the next takes 2, because each light has a footprint of one channel. The status line reads **Patched 2 devices.**

   ![The two devices patched to addresses 1 and 2, with the next free address shown as 3](img/set-dmx-addresses-for-a-rig-2.webp)

5. Click **OK**. The patch is one undo step.

## Tips

- Press <kbd>Enter</kbd> in a **Patch Settings** field to patch, the same as clicking **Patch**.
- **Find Next Conflict** moves to a device whose address overlaps another, and **Unpatch** clears the selected devices' addresses.
- The grid below the list shows every address in the universe. Point at one to see what is on it, and drag a device to move it.
