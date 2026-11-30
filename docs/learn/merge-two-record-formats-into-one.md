---
title: Merge two record formats into one
summary: Put one data record format's fields onto the end of another's, so each object keeps its values in a single record.
kind: mini
area: data-reports
level: intermediate
time: 2 min
menu: Tools › Records › Merge Record Formats…
keywords: merge record formats, combine data formats, join record fields, one record per object
related: add-rename-or-move-record-fields, split-fields-into-a-new-record-format, attach-a-data-record-to-many-objects
---

Merging moves one format's fields onto the end of another's. Each object's values for those fields go with them, so the object is left with one record.

## Steps

1. Choose **Tools › Records › Merge Record Formats…**.

   ![The Merge Record Formats dialog with Merge Record Format set to Install and Into set to Asset Data](img/merge-two-record-formats-into-one-1.webp)

2. Under **Merge Record Format**, choose **Install**. Under **Into**, choose **Asset Data**.

3. Click **Merge**. The **Install** format is deleted, and its fields are now at the end of **Asset Data**.

   ![The Data tab for one object showing Record: Asset Data with Asset Tag and Install Year](img/merge-two-record-formats-into-one-2.webp)

The first format is deleted by the merge, so check that nothing else in the drawing uses it.
