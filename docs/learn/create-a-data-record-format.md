---
title: Make a data record format with fields
summary: Make a data record format with named fields, attach it to an object, and fill in its values in Object Info.
kind: how-to
area: data-reports
level: beginner
time: 4 min
menu: Tools › Records › New Record Format…
tool: Rectangle (Basic)
keywords: data record, record format, fields, custom data, object data, attach record, object info data tab, asset tag
related: records-attach-data-to-objects, attach-a-data-record-to-many-objects, colour-objects-by-a-record-value
---

A data record format is a set of named fields that you attach to objects. Each object that holds a record keeps its own values for the fields, so a set of doors, rooms or pieces of equipment can each carry an asset tag, a year or a size. This example makes a format called **Asset Data** with two fields, and attaches it to a rectangle.

## Steps

1. Choose **Tools › Records › New Record Format…**. In **Name**, type `Asset Data`.

2. The first row is called **Field 1**. In its **Field name** box, type `Asset Tag`. Leave its **Type** as **Text**.

3. Click **Add Field**. In the new row, type `Install Year` in **Field name**, choose **Integer** in **Type**, and type `2026` in **Default**.

   ![The New Record Format dialog with the fields Asset Tag, Text, and Install Year, Integer, default 2026](img/create-a-data-record-format-1.webp)

4. Click **OK**. Draw a rectangle with the **Rectangle** tool, then choose the **Select** tool and select it.

5. Choose **Tools › Records › Attach Record…**, pick **Asset Data** in **Record format**, and click **Attach**.

6. In **Object Info**, click the **Data** tab, then the **Record: Asset Data** heading to open it. Asset Tag is empty and Install Year holds the default, 2026. Type a tag into Asset Tag, and the value is kept with the rectangle.

   ![Object Info's Data tab with Record: Asset Data open: Asset Tag blank and Install Year 2026](img/create-a-data-record-format-2.webp)

## Tips

- Each new record starts with the format's defaults, so set the defaults for the values most objects share.
- **Detach** under the record takes it off the object.
- To add or rename fields later, open the format from **Tools › Records › Edit Record Format**.
