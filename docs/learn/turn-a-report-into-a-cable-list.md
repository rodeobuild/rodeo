---
title: Turn a report into a cable list
summary: Freeze a ConnectCAD circuit report as a cable list, then type cable numbers into it. The list stays as it is when the drawing changes.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Convert Report to List…
tool: Connect (ConnectCAD Schematics)
keywords: cable list, circuit list, convert report, frozen list, cable schedule, cable numbers, connectcad
related: make-a-circuit-report-for-a-layer, number-the-cables-by-signal-or-sequence, make-a-cable-pull-list
---

A report follows the drawing only until you run it again. A cable list is a report you freeze, so you can add to it, such as cable numbers, and keep it as the cable list for the job. This example turns the circuit report of two circuits into a list, and numbers the cables.

## Steps

1. Draw the circuits as in [Make a circuit report for a layer](make-a-circuit-report-for-a-layer.md), with Camera 1's OUT1 and OUT2 joined to the Vision Mixer's IN1 and IN2. Choose **Stage › ConnectCAD › Current Layer Circuit Report**, and click **Done**.

2. Choose **Stage › ConnectCAD › Convert Report to List…**. In **Worksheet**, the circuit report is picked. Click **OK**.

   ![The Convert Report to List dialog with Current Layer Circuit Report chosen](img/turn-a-report-into-a-cable-list-2.webp)

3. The list opens in the worksheet editor, named **Current Layer Circuit Report List**, with the same rows. Click the **Cable** cell in row 2, type `C-01` and press **Tab**. Click the **Cable** cell in row 3, type `C-02` and press **Tab**.

   ![The cable list in the worksheet editor with C-01 and C-02 typed in the Cable column, marked 1 and 2](img/turn-a-report-into-a-cable-list-1.webp)

4. Click **Done**. The list is kept in the drawing as a worksheet, and changing the circuits afterwards does not change it.

## Tips

- To number the cables by signal or sequence, use **Stage › ConnectCAD › Number Cables…** before you make the report, so the **Number** column is filled. See [Number the cables by signal or sequence](number-the-cables-by-signal-or-sequence.md).
- If the circuits change, make a new report and convert it again: the list is not updated.

## Limits

- A list is a worksheet in the drawing. Export it from **File › Export › Export Worksheet…** to give it to someone as a spreadsheet.
