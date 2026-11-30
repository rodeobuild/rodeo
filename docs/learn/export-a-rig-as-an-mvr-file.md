---
title: Export a rig as an MVR file
summary: Save the lighting instruments in your drawing as an MVR file, the rig exchange format that other lighting software reads.
kind: how-to
area: stage
level: intermediate
time: 2 min
menu: Stage › Lighting Paperwork › Export MVR…
keywords: MVR, my virtual rig, rig exchange, lighting export, WYSIWYG, lighting software
related: export-the-patch-for-a-lighting-console, export-lighting-devices-to-a-spreadsheet
---

An MVR file holds a rig: its lighting instruments, where they hang and how they are set, in a form that lighting planning and previsualisation software can open. Use it to pass your rig to someone who works in other software.

## Steps

1. Place the lighting instruments in the drawing, as in [Place a lighting instrument and aim it](place-a-lighting-instrument-and-aim-it.md). Rodeo can only export a drawing that has instruments in it.

2. Choose **Stage › Lighting Paperwork › Export MVR…**.

   ![The Lighting Paperwork submenu with Export MVR… picked out](img/export-a-rig-as-an-mvr-file-1.webp)

3. Rodeo does not show a dialog. Your browser saves an `.mvr` file of the rig.

4. The drawing is unchanged. The picture shows three instruments, numbered 1 to 3, in the drawing the file is made from.

   ![Three lighting instruments in a drawing, numbered 1 to 3](img/export-a-rig-as-an-mvr-file-2.webp)

## Tips

- Import an MVR file from another program with **Stage › Lighting Paperwork › Import MVR…**.
- The file is made from the instruments in the drawing when you choose the command. Export again after you move or change an instrument.
- For a lighting console, use [Export the patch for a lighting console](export-the-patch-for-a-lighting-console.md) instead. That file holds the patch, not the rig.

## Limits

Rodeo writes the instruments as its own generic ones. Their symbols and accessories may not come across as they are drawn here.
