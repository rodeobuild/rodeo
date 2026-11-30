---
title: Summarise a schedule into one line per type
summary: Turn a schedule that lists every door into one line for each type of door, with a count and the sizes that go with it.
kind: how-to
area: data-reports
level: beginner
time: 4 min
menu: Tools › Reports › Create Schedule…
tool: Door (Building Shell)
keywords: summarise schedule, schedule by type, one line per type, door types count, group schedule, summarize schedule
related: make-a-door-schedule, make-a-window-schedule, worksheets-and-schedules-that-update
---

A door schedule lists each door on its own line. To get one line per type of door, with the same width and height on it, sort the rows and turn on **Summarize** for the type column.

The room in the pictures has two doors. One is an opening with no door leaf, the other is a swing door. Both are 900 mm wide and 2100 mm high.

## Steps

1. Put two doors in the walls of a room, as in [Put a door in a wall](put-a-door-in-a-wall.md). Make one of them an opening: choose **Select** in the top bar, click the door, and in **Object Info** choose **Opening** under **Configuration**.

2. Choose **Tools › Reports › Create Schedule…**. Under **Schedule**, choose **Door Schedule**, then click **Create**. The worksheet opens with one row for each door.

3. Double-click the cell with `='Door'.'DoorWidth'` in the row marked 3. The **Database Row** dialog opens, with one column for each field.

4. In the column for **Config** (column E), turn on **Summarize**. In column A (**IDLabel**), set the sort to **Ascending 1st**.

   ![The Database Row dialog with Summarize on for Config](img/summarise-a-schedule-by-type-1.webp)

5. Click **Apply**. The worksheet now has one line for each type: **Opening** and **Swing Simple**, each with its width, height and thickness.

   ![The worksheet with one line for Opening and one for Swing Simple](img/summarise-a-schedule-by-type-2.webp)

6. Click **Done**. The schedule in the drawing shows one line for each type.

## Tips

- If you change a door's type later, choose **Tools › Reports › Recalculate Worksheets** to see the lines update.
- Turn **Summarize** off again to see every door on its own line.

## Limits

- The summary groups the rows by the columns you choose to summarise. A column that is not summarised can differ between doors in the same type, and its value is taken from one of them.
