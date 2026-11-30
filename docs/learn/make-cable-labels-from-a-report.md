---
title: Make cable labels from a report
summary: Turn a circuit report into a sheet of cable labels, a pair for each cable with its two ends and its cable type, ready to print.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Create Labels…
keywords: cable labels, label sheet, avery labels, cable tags, label printing, connectcad labels, cable tag
related: make-a-cable-pull-list, check-every-circuit-has-cable-route, make-a-list-of-rack-contents
---

Each cable needs a label at both ends, so the installer knows where it goes. **Create Labels** makes the label sheets from a worksheet, one label for each row, on a label format such as Avery 5160.

This example uses the circuit from [Make a cable pull list for each route](make-a-cable-pull-list.md), with its cable set to **CAT6**.

## Steps

1. Choose **Stage › ConnectCAD › Current Layer Circuit Report**. A worksheet of the circuits on the layer opens. Click **Done** to keep it.

2. Choose **Stage › ConnectCAD › Create Labels…**. The **Cable Labels** dialog opens.

3. Under **Worksheet**, choose the circuit report, **Current Layer Circuit Report**.

4. Under **Use**, tick the format you want. This example uses **Avery 5160**, which is 30 cable labels to a Letter sheet, a pair for each cable. Its preview shows the label as it will print: the two ends and the cable type.

   ![The Cable Labels dialog with Avery 5160 ticked, its preview showing From Camera 1 : OUT1, To Vision Mixer : IN1 and SDI CAT6](img/make-cable-labels-from-a-report-1.webp)

5. Leave **Sheet Layer** on **New Sheet Layer**, and click **OK**. The labels are drawn on a new sheet layer, **Labels-1**, one row for each row of the worksheet. A cable gets two labels, one for each end.

   ![Two cable labels on the Labels-1 sheet, each reading From Camera 1 : OUT1, To Vision Mixer : IN1, SDI CAT6](img/make-cable-labels-from-a-report-2.webp)

## Tips

- Edit the sheet and each label in Object Info. To change what a label shows, select it and use **Edit Label**.
- Tick **Save as PDF too** in the dialog to keep a PDF of the labels as well.
- Labels are made from the rows of the worksheet, so change the report, and then make the labels again.
