---
title: Export the patch for a lighting console
summary: Save a lighting patch as a USITT ASCII file a console can import, choosing whether it clears the console's existing patch first.
kind: how-to
area: stage
level: intermediate
time: 3 min
menu: Stage › Lighting Paperwork › Export to Console › USITT ASCII Patch (.asc)…
tool: Lighting Device (Rigging)
keywords: ASCII patch, USITT, lighting console patch, export patch, channel patch, DMX address, console import
related: set-dmx-addresses-for-a-rig, export-lighting-devices-to-a-spreadsheet, patch-lights-to-channels-and-dimmers
---

A lighting console learns the patch, which channel goes to which dimmer or DMX address, from a file. Rodeo writes that file as USITT ASCII, the text most consoles import. Give every instrument its channel and address first, then export.

## Steps

1. Give each instrument a DMX address. Choose **Stage › Lighting › DMX Patch…**, select the instruments, and under **Patch Settings** choose **Patch Universe and Address**. Click **Patch**, then **OK**. The steps are in [Set DMX addresses for a rig](set-dmx-addresses-for-a-rig.md). An instrument needs a whole-number channel as well, and the file leaves out any that lack one. The message after the export names them.

2. Choose **Stage › Lighting Paperwork › Export to Console › USITT ASCII Patch (.asc)…**. The **Export to Console** submenu holds this and **Patch CSV…**.

   ![The Stage menu's Export to Console submenu with USITT ASCII Patch picked out](img/export-the-patch-for-a-lighting-console-1.webp)

3. The browser saves a file named after the drawing and ending in **patch.asc**. A message reports how many instruments it patched. Instruments left out are named in the message too.

4. To choose whether the console clears its patch, choose **File › Export › Export ASCII Patch…** instead. The dialog asks **Clear patch**.

   ![The Export ASCII Patch dialog with Clear patch set to Yes](img/export-the-patch-for-a-lighting-console-2.webp)

5. Set **Clear patch** to **Yes** to delete the console's whole patch when it imports the file, or **No** to keep it, though the new patch may overwrite some channels. Click **OK**.

## Tips

- The file starts with an Ident block, then **Clear Patch**, then one **Patch** line for each channel, and ends with **EndData**. The console reads it as one list.
- A device of several channels is patched one channel after another, each to its own dimmer or address.
- **Patch CSV…** in the same submenu writes the patch and each instrument's details as a spreadsheet list, for paperwork rather than for the console.
- Export again after you change a channel or an address. The file does not follow the drawing.

## Limits

- Rodeo writes the USITT ASCII text and the CSV list. It does not send the patch to a console.
- The levels in the file are full (100). Rodeo does not write scenes or cue levels.
