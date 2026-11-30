---
title: Records: data attached to objects
summary: Attach a record of your own fields to an object, set its values in Object Info's Data tab, and have reports and schedules read them.
kind: concept
area: data-reports
level: intermediate
time: 5 min
menu: Tools › Records › New Record Format…
keywords: record, data record, record format, object data, custom fields, attributes, object info data tab, properties
related: worksheets-and-schedules-that-update, room-schedule-that-updates-itself, change-an-objects-details-in-object-info
---

A record is a set of named values attached to an object, such as a wall, a room or a shape. It holds what the object is and what it is made of, for example its finish or its supplier. You define the fields once as a **record format**, then attach a record of that format to any objects that need it. Reports and schedules read the values back.

## The idea in plain words

A record format is a template: a name, and a list of fields. Each field has a type, which is **Text** by default, and a default value. Attaching the format gives the object a record that starts with those defaults. The object keeps its own values from then on, so one object can say **Oak** and another **Tile** while both use the same format.

Rodeo's own objects keep records too. A door keeps its parameters in one, and a room made with the **Space** tool keeps its name and number in one. Those are the records a room schedule reads.

## An example in the editor

1. Draw a rectangle, and select it.
2. Choose **Tools › Records › New Record Format…**. Type `Finish` in **Name**, change **Field 1** to `Floor`, and type `Oak` under **Default**. Click **OK**.

   ![The New Record Format dialog with the name Finish, a Text field called Floor and the default Oak](img/records-attach-data-to-objects-1.webp)

3. In **Object Info**, click the **Data** tab. Under **Attach**, open **Attach a record...** and choose **Finish**. The record appears as **Record: Finish**, with its fields.
4. Click **Record: Finish** to open it. **Floor** shows **Oak**, the default.

   ![The Data tab with Record: Finish open and Floor set to Oak](img/records-attach-data-to-objects-2.webp)

5. Change **Floor** to `Tile`. The value is kept on this rectangle only. Another rectangle with the same record can keep its own value.

   ![The record with Floor changed to Tile](img/records-attach-data-to-objects-3.webp)

Each record can be taken off the object with **Detach** in the same tab. Detaching a record removes its values from that object.

## When to use records

- Use a record when several objects need the same kind of information, such as a finish, a supplier or a fire rating.
- Use a worksheet or a report when you want to count, total or list those values. Records are what they read. See [Worksheets and schedules that update themselves](worksheets-and-schedules-that-update.md).

## Tips

- Set the defaults in the record format to the value most objects will have. Then you only change the ones that differ.
- **Tools › Records** also edits a format's fields later, from the format's own tile in the Resources panel. The objects keep their values in the fields that stay.
- A field can be a number, a dimension or a checkbox as well as text. Choose its **Type** in the format dialog.

## Limits

- The record commands are described in the user guide's [Symbols and plug-in objects](../guide/symbols-plugins.md) page. Nothing Rodeo writes has been opened in Vectorworks yet.
