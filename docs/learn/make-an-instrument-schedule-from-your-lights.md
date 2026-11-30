---
title: Make an instrument schedule from your lights
summary: Generate the instrument schedule worksheet from every light in the drawing, then check it in the worksheet editor.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting Paperwork › Generate Paperwork…
keywords: instrument schedule, lighting schedule, light schedule, paperwork, worksheet, lighting list, channel hookup
related: patch-lights-to-channels-and-dimmers, how-lighting-devices-hang-and-get-patched, make-a-channel-and-dimmer-hookup-list, export-lighting-devices-to-a-spreadsheet
---

The instrument schedule is the electrician's list of every light in the drawing: its position, unit number, type, wattage, purpose, colour and channel. **Generate Paperwork…** writes it as a worksheet, one row for each light. The schedule is not live: it does not change when you edit a light, so generate it again afterwards.

The steps use the four lights from [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md), with a purpose and a colour set on each.

## Steps

1. Click a light, and in Object Info type its **Purpose** and its **Color**. Type **Purpose** in **Filter by name** to show that field, then type the purpose. Do the same for **Color**. In these steps, lights 1 and 2 are **Key** in **R80** and **L201**, and lights 3 and 4 are **Back** in **R80** and **L201**.
2. Choose **Stage › Lighting Paperwork › Generate Paperwork…**. **Instrument Schedule** is ticked. Leave it ticked, and leave **Channel Hookup** as it is. Click **OK**.

   ![The Generate Paperwork dialog with Instrument Schedule ticked and marked](img/make-an-instrument-schedule-from-your-lights-1.webp)

3. Choose **Tools › Reports › Edit Worksheet…**. Pick **Instrument Schedule** in the drop-down at the top of the window.
4. Read the table. Each light is a row, with its position, unit number, instrument type, wattage, purpose, colour, gobo and channel, and more columns to the right. Click **Cancel** to close the window without changes.

   ![The Edit Worksheet window showing the Instrument Schedule with one row per light](img/make-an-instrument-schedule-from-your-lights-2.webp)

## Tips

- The worksheets are also in the **Resources** palette, as tiles named after each schedule.
- Choose which columns the schedule has, and their order, with **Setup…** beside its name in the Generate Paperwork dialog.
- Generating again replaces the worksheets made before. One undo takes the whole set away.
