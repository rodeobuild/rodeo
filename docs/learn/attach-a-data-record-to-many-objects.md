---
title: Attach a data record to many objects
summary: Select several objects at once and attach one record to all of them, then fill in each object's own values.
kind: how-to
area: data-reports
level: intermediate
time: 4 min
menu: Tools › Records › Attach Record…
keywords: attach record, data record, record format, many objects, bulk data, object data, asset tag, select all, object info data
related: create-a-data-record-format, records-attach-data-to-objects, colour-objects-by-a-record-value, list-every-object-in-a-worksheet
---

A record holds the data you keep about an object, such as its asset tag or its install year. Rather than attaching a record to each object one at a time, you can select them all and attach one record to every object in the selection. Each object then has its own copy to fill in.

## Steps

1. You need objects to attach to. This one is three rectangles on the design layer, each extruded 3000 mm high (the pictures start with them drawn). To make them, draw each with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**.

2. You need a record format. Choose **Tools › Records › New Record Format…**, type `Asset Data` under **Name**, and name the first field `Asset Tag`. Click **OK**. (This tutorial's pictures make the format this way; the format is described in Make a data record format with fields.)

3. Select the objects to attach to. Here, choose **Edit › Select All**.

4. Choose **Tools › Records › Attach Record…**. Under **Record format**, leave **Asset Data**. The dialog says how many objects are selected.

   ![The Attach Record dialog with Asset Data chosen and a note that it attaches to the 3 selected objects](img/attach-a-data-record-to-many-objects-1.webp)

5. Click **Attach**. Every selected object now holds an Asset Data record, with the format's default values.

6. To fill in one object's values, click the object to select only it. In **Object Info**, click **Data** in the palette on the right, then click **Record: Asset Data**. Type the object's own value in **Asset Tag**. Repeat for each object.

   ![The Data tab of Object Info showing Record: Asset Data with its Asset Tag field and a Detach button](img/attach-a-data-record-to-many-objects-2.webp)

## Tips

- Attach the record first, then fill in the values object by object. A format's **Default** values are what each new record starts with.
- To take a record off the objects, select them and choose **Tools › Records › Detach Record…**, or click **Detach** under the record in the Data tab for one object.
- Once the objects hold a record, you can colour them by a value in it with **Tools › Records › Modify by Record…**, or list them in a worksheet.

## Limits

- Only the objects in the selection are attached to. A new object you draw later does not get the record unless you attach it.
- Nothing Rodeo writes here has been opened in Vectorworks.
