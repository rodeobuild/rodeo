---
title: List every object in a worksheet
summary: Make a worksheet that lists the objects on a layer, with their type, name, class, layer and area, using Create Report.
kind: how-to
area: data-reports
level: beginner
time: 3 min
menu: Tools › Reports › Create Report…
keywords: list objects, object list, report, worksheet list, schedule of objects, area list, create report
related: total-a-worksheet-column-with-sum, put-a-worksheet-on-the-drawing, make-a-room-finish-schedule
---

**Create Report** makes a new worksheet with one row for each object you choose, and a column for each property you tick: its type, name, class, layer, area, perimeter or length. It is a quick list of what is in a drawing. This example lists three named rectangles on the active layer.

## Steps

1. Draw three rectangles with the **Rectangle** tool and give each a name in **Object Info**: select the rectangle, then type `Panel A` in its **Name** field. Do the same for `Panel B` and `Panel C`.

2. Choose **Tools › Reports › Create Report…**. Leave **Objects** on **The active layer**, and tick **Name** under **Columns**. **Type**, **Layer**, **Class** and **Area** are ticked already.

   ![The Create Report dialog with Name, Type, Layer, Class and Area ticked](img/list-every-object-in-a-worksheet-1.webp)

3. Click **Create**. The worksheet opens in the worksheet editor with a row for each rectangle, and the area of each, 6 m².

   ![The report worksheet: a row for each of Panel A, Panel B and Panel C, with their layer and area](img/list-every-object-in-a-worksheet-2.webp)

4. Click **Done** to close the editor.

## Tips

- **Objects** can also be **Selected objects**, **Visible design layers** or **All design layers**. Select objects first to list only those.
- Tick **Summarize** to get one row for each set of objects alike, with a count and their numbers added up.
- The report holds the values as they are when you create it. For a list that follows the drawing, use **Tools › Reports › Create Schedule…**.
