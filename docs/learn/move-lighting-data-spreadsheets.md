---
title: Move lighting instrument data to and from spreadsheets
summary: Export every lighting instrument's fields as a text file for a spreadsheet, then import an edited file back onto the instruments it names.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: File › Export › Export Lighting Device Data…
keywords: lighting spreadsheet, instrument list, Lightwright, import instruments, export instruments, unique ID, tab delimited
related: export-lighting-devices-to-a-spreadsheet, place-a-lighting-instrument-and-aim-it
---

Lighting designers often keep the instrument list in a spreadsheet. Export the instruments' fields to a text file, edit the file, and import it again to set the instruments' fields from it. Each instrument is matched by its UID, so the file goes back to the right instruments.

## Steps

1. Place the lighting devices in the drawing, as in [Place a lighting instrument and aim it](place-a-lighting-instrument-and-aim-it.md).

2. Choose **File › Export › Export Lighting Device Data…**.

   ![The File menu's Export submenu with Export Lighting Device Data… picked out](img/move-lighting-data-spreadsheets-1.webp)

3. Click **All** to tick every field, and keep **Export field names as first record** ticked. Click **Export**. Your browser saves a tab-delimited text file.

   ![The Export Lighting Device Data dialog with All and Export picked out](img/move-lighting-data-spreadsheets-2.webp)

4. Open the file in your spreadsheet, edit the fields, and save it as text or as a spreadsheet file.

5. Choose **File › Import › Import Lighting Device Data…** and open the file. In the dialog, **Unique ID Field** is the column that holds each instrument's UID, and **matches** is UID.

6. Click **AutoLink** to link each column to the field it names. Columns you do not link are not imported.

   ![The Import Lighting Device Data dialog with AutoLink picked out](img/move-lighting-data-spreadsheets-3.webp)

7. Click **Import**. The instruments whose UID matches a row are updated in one undo step.

   ![Three new instruments placed below the drawing, from rows that matched no instrument](img/move-lighting-data-spreadsheets-4.webp)

## Tips

- If the file has no field names in its first row, tick **Import First Record (the first row holds data, not field names)**.
- Rows that match no instrument come in as new instruments, placed in a row below the drawing. The picture shows this: its file came from a different drawing, so none of its rows matched. A file from this drawing updates the instruments it names.
- **Settings** keeps a set of links, so the same spreadsheet layout links the same way next time.

## Limits

The UID is always exported first. The **matches** list can match rows by another field instead, but the UID is what the export is built around, so keep it in the file.
