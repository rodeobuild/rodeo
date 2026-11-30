---
title: Edit a worksheet's cells and formulas
summary: Type text, numbers and formulas into a worksheet's cells, insert and delete rows, recalculate, and put the changes into the drawing with Done.
kind: how-to
area: data-reports
level: beginner
time: 4 min
menu: Tools › Reports › Edit Worksheet…
keywords: edit worksheet, worksheet cells, spreadsheet in drawing, formula, insert row, recalculate, worksheet editor
related: total-a-worksheet-column-with-sum, put-a-worksheet-on-the-drawing, make-a-device-report-with-totals
---

A worksheet is a grid of cells in the drawing. You type into a cell to change it, and a cell can hold a formula that starts with `=`. This example edits the device report from [Make a device report with totals](make-a-device-report-with-totals.md).

## Steps

1. Make the device report and click **Done**. Choose **Tools › Reports › Edit Worksheet…** to open it in the worksheet editor.

2. Click the **Description** cell in row 3, the Vision Mixer's row. Type `Video switcher` and press **Tab**. A cell takes what you type when you press **Tab** or **Enter**.

3. Click the empty row 4, and click **Insert Row**. A new empty row takes row 4, and the rows below move down.

   ![The worksheet with an empty row 4 inserted above the Summary](img/edit-worksheet-cells-and-formulas-2.webp)

4. In the new row, type `Monitor` in column A, press **Tab**, click the **Power (W)** cell in that row, type `45` and press **Tab**.

5. Click **Recalculate** to work out the formulas again. Click **Done** to put the changes in the drawing.

   ![The worksheet with a Monitor row in row 4, its name marked 1 and its power marked 2, and Video switcher in the Vision Mixer's Description](img/edit-worksheet-cells-and-formulas-1.webp)

## Tips

- The **Summary** and **Total** rows hold typed numbers, so a new row does not change them. To total a column, use a formula such as `=SUM(F2..F3)`, as in [Total a worksheet column with SUM](total-a-worksheet-column-with-sum.md).
- **Delete Row** and **Delete Column** remove the selected row or column.
