---
title: Export lighting devices to a spreadsheet
summary: Write every lighting device's fields to a tab-delimited text file that a spreadsheet or Lightwright can open, choosing which fields go in.
kind: how-to
area: stage
level: intermediate
time: 3 min
menu: File › Export › Export Lighting Device Data…
tool: Lighting Device (Rigging)
keywords: export lighting devices, lighting schedule spreadsheet, Lightwright export, instrument schedule, lighting data csv, tab-delimited
related: move-lighting-data-spreadsheets, set-dmx-addresses-for-a-rig, make-an-instrument-schedule-from-your-lights
---

Lighting designers keep their instruments in a spreadsheet or in Lightwright. **Export Lighting Device Data…** writes every lighting device in the drawing to one text file, one row each, so the list can be sorted, totalled or handed on.

## Steps

1. Choose **File › Export › Export Lighting Device Data…**.

   ![The File menu with Export Lighting Device Data picked out under Export](img/export-lighting-devices-to-a-spreadsheet-1.webp)

2. In the dialog, tick the fields to write under **Lighting Device Fields**. The fields start with the usual set: type, unit number, channel, dimmer, colour and so on.

3. Click **All** under **Select** to tick every field, or **None** to clear them and tick your own. **User** ticks the fields you last exported with.

   ![The Export Lighting Device Data dialog with All, Export field names as first record and Export picked out](img/export-lighting-devices-to-a-spreadsheet-2.webp)

4. Leave **Export field names as first record** ticked, so the file's first row names each column.

5. Click **Export**. The browser saves a text file, and a message reports how many instruments and fields it wrote.

## Tips

- The first column is the **UID**, the instrument's unique ID. It is always written first, and it is what **Import Lighting Device Data…** matches rows by when you bring changes back.
- The file is tab-delimited text, so a spreadsheet opens it as separate columns when it is read as tab-separated.
- To keep a set of fields, type a name in the box beside **Save** and click **Save**. The set is kept in this browser and appears under **Settings** the next time you export.
- The file is named after the drawing, as in **Untitled lighting devices.txt**. Rename the drawing first if you want the file named for the show.
- Only the instruments in the drawing are written. Export after you have numbered and patched them, so their channels and addresses are in the file.

## Limits

- The file holds a snapshot. Later changes to the lighting devices are not in it until you export again.
- Rodeo writes text, not an Excel workbook. Open the file in a spreadsheet and save it as a workbook there.
