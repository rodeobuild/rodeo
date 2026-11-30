---
title: Patch lights to channels and dimmers
summary: Number each light's channel, type its dimmer, and give it a DMX universe and address with the Patch window.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting Paperwork › Patch…
keywords: patch lights, channel, dimmer, DMX address, universe, patch window, lighting patch, console patch
related: how-lighting-devices-hang-and-get-patched, make-an-instrument-schedule-from-your-lights, number-lights-with-spotlight-numbering
---

Patching a rig means recording, for each light, the channel the console knows it by, the dimmer it is wired to and, for a DMX console, the address it answers on. The **Patch** window does the channel and the DMX address. The dimmer is a field you type in Object Info. The steps use the four lights from [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md).

## Steps

1. Choose **Stage › Lighting Paperwork › Patch…**. The window has three tabs: **Patch Wizard**, **Numbering** and **Universe Map**.

   ![The Lighting Paperwork menu with Patch picked out](img/patch-lights-to-channels-and-dimmers-1.webp)

2. Click **Numbering**. Set **Number** to **Channel numbers** and type `11` in **Start at**. The table shows each light's new channel. Click **Apply Numbers**.

   ![The Numbering tab with Channel numbers and Start at 11 set](img/patch-lights-to-channels-and-dimmers-2.webp)

3. Click **Patch Wizard**. Leave **Start universe** at 1 and **Start address** at 1. The table shows each light's universe and address. Click **Apply Patch**.

   ![The Patch Wizard table with the four lights in universe 1 at addresses 1 to 4](img/patch-lights-to-channels-and-dimmers-3.webp)

4. Close the window. Click a light. In Object Info, type `Dimmer` in **Filter by name**, then type the light's dimmer in **Dimmer**. Do the same for each light. The picture shows the first light with dimmer 11.

   ![Object Info for a light filtered to Dimmer, showing 11](img/patch-lights-to-channels-and-dimmers-4.webp)

## Tips

- **Spare addresses after each** leaves that many unused addresses after each light, so a light can take more channels later.
- The **Universe Map** tab draws each universe's 512 addresses. An address used by two lights is outlined in red.
- **File › Export › Export ASCII Patch…** writes the patch for a lighting console. Each light goes from its channel to its dimmer, or to its DMX address when the dimmer is not a number.

## Limits

- The Patch window does not set dimmers. Type them in Object Info.
- A light wider than one universe is left out of the wizard, and the window says so.
