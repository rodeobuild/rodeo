---
title: Split fields into a new record format
summary: Move some fields of a data record format into a new format of their own, keeping the values each object already holds.
kind: mini
area: data-reports
level: intermediate
time: 2 min
menu: Tools › Records › Split Record Format…
keywords: split record format, separate fields, new data format, split data record, divide record fields
related: merge-two-record-formats-into-one, add-rename-or-move-record-fields, attach-a-data-record-to-many-objects
---

Splitting moves the fields you tick out of one data record format into a new format. Every object that has the old record gains a record of the new format, with the values of those fields.

## Steps

1. Choose **Tools › Records › Split Record Format…**. The format must have two fields or more.

2. Under **Source Record Format**, choose the format to split. Its fields are listed under **Fields to split**.

3. Tick the fields to move, such as **Install Year** and **Supplier**. At least one field must stay in the source format.

4. Type a name in **New Record Format name**, such as `Purchase Data`.

   ![The Split Record Format dialog with Install Year and Supplier ticked and the new format named Purchase Data](img/split-fields-into-a-new-record-format-1.webp)

5. Click **Split**. The ticked fields leave **Asset Data** and appear in **Purchase Data** on each object.

   ![The Data tab of one object showing Record: Asset Data and Record: Purchase Data, with Install Year and Supplier under Purchase Data](img/split-fields-into-a-new-record-format-2.webp)

## Tips

- To put the fields back, use **Tools › Records › Merge Record Formats…**, merging the new format into the old one.
