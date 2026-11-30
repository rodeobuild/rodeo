---
title: Total a worksheet column with SUM
summary: Type =SUM over a column's cells into a worksheet cell, so the total works out from the numbers above it and updates when you recalculate.
kind: mini
area: data-reports
level: beginner
time: 2 min
menu: Tools › Reports › Edit Worksheet…
keywords: sum, total, formula, worksheet, spreadsheet, add up column, recalculate
related: edit-worksheet-cells-and-formulas, recalculate-every-worksheet-now, make-a-device-report-with-totals
---

A worksheet cell can hold a formula. Start it with `=`, and `=SUM` adds up a run of cells. This example puts a power total under the device rows of a device report.

## Steps

1. Make the device report as in [Make a device report with totals](make-a-device-report-with-totals.md), then click **Done**. Choose **Tools › Reports › Edit Worksheet…** to open it again.

2. Click the empty cell in column A, row 4, type `Power total` and press **Tab**.

3. Click the empty cell in column F, row 4, type `=SUM(F2..F3)` and press **Tab**. It is the sum of Power (W) from row 2 to row 3.

4. Click **Recalculate**. The formula's result, 180, appears in italics, because it is a formula.

   ![The worksheet with Power total in row 4 and 180 in italics under the Power (W) column, marked 1](img/total-a-worksheet-column-with-sum-1.webp)

## Tips

- `..` means "to": `=SUM(F2..F3)` is the cells from F2 to F3.
- Click **Done** to put the worksheet back in the drawing.
