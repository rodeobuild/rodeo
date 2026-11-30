---
title: Export a worksheet to a text file for a spreadsheet
summary: Make a worksheet from the objects in a drawing, then export it as a tab-delimited file that opens in a spreadsheet.
kind: how-to
area: data-reports
level: intermediate
time: 5 min
menu: File › Export › Export Worksheet…
keywords: export worksheet, export to excel, export schedule, spreadsheet, tab delimited, csv, export report, schedule to excel
related: create-a-data-record-format, list-every-object-in-a-worksheet, worksheets-and-schedules-that-update, total-a-worksheet-column-with-sum
---

A worksheet in Rodeo is a grid of values that the drawing works out, such as a list of the objects on a layer. You can export it to a file that a spreadsheet opens, so the list can be sent, sorted or printed outside Rodeo. Use it to hand a schedule or a list of objects to someone who does not use Rodeo.

## Steps

1. You need a model. This one is three rectangles on the design layer, each extruded 3000 mm high (the pictures start with them drawn). To make them, draw each with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**.

2. Choose **Tools › Reports › Create Report…**. Type `Blocks` under **Name**. Under **Columns**, leave **Type**, **Class** and **Layer** ticked and untick **Area**, then click **Create**.

   ![The Create Report dialog with the name Blocks, and the columns Type, Class and Layer ticked](img/export-worksheet-or-records-1.webp)

3. The worksheet opens in the worksheet editor, with a row for each object on the layer. Click **Done**.

   ![The Edit Worksheet window for Blocks, with a heading row of Type, Class and Layer and one row for each block](img/export-worksheet-or-records-2.webp)

4. Choose **File › Export › Export Worksheet…**.

   ![The File menu with Export Worksheet picked out under Export](img/export-worksheet-or-records-3.webp)

5. Under **Worksheet**, choose **Blocks**. Leave **Format** on **Tab-delimited (.txt)**, and click **Export**. Rodeo works the values out again from the drawing and saves the file.

   ![The Export Worksheet dialog with Worksheet set to Blocks and Format set to Tab-delimited](img/export-worksheet-or-records-4.webp)

## Tips

- The file's first row holds the column headings. A tab-delimited file opens in a spreadsheet app.
- The worksheet is worked out again from the drawing when you export, so the file has the values as they are then.
- A worksheet with a database row writes one row for each object that meets its criteria, as it does on a sheet.

## Limits

- The Export Worksheet dialog saves worksheets only. To save the records of one record format, one row per object, use **File › Export › Export Database…** instead.
- A worksheet made by **Create Report…** holds its values as they are then. A list that follows the drawing needs a database row in the worksheet editor.
- Nothing Rodeo writes here has been opened in Vectorworks.
