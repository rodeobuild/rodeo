---
title: Make a door schedule
summary: Make a schedule of every door in a drawing, with each door's width, height and type, and see it follow when a door's width changes.
kind: how-to
area: data-reports
level: beginner
time: 4 min
menu: Tools › Reports › Create Schedule…
tool: Door (Building Shell)
keywords: door schedule, door list, door sizes, door table, schedule of doors, door width height, door marks
related: make-a-window-schedule, put-a-door-in-a-wall, room-schedule-that-updates-itself
---

A door schedule is a table of the doors in a drawing, with each door's width, height and type. Rodeo reads the table from the doors themselves, so when you change a door's width the schedule shows the new width.

The room in the pictures has two doors. The one in the bottom wall is set to 1200 mm wide; the one in the top wall is the default 900 mm.

## Steps

1. Put two doors in the walls of a room, as in [Put a door in a wall](put-a-door-in-a-wall.md). Click the wall once for each door.

2. Choose **Select** in the top bar, then click the door in the bottom wall. **Object Info** lists its parameters. Type `Width` in **Filter by name**, type `1200` in **Width** and press <kbd>Enter</kbd>. The door is now 1200 mm wide.

   ![Object Info for the bottom door, filtered to Width, showing 1200 mm](img/make-a-door-schedule-3.webp)

3. Choose **Tools › Reports › Create Schedule…**. Under **Schedule**, choose **Door Schedule**. The **Name** fills in as **Door Schedule**. Leave **Place on** as **Don't place**.

   ![The Create Schedule dialog with Door Schedule chosen](img/make-a-door-schedule-1.webp)

4. Click **Create**. The worksheet opens in its editor. There is one row for each door, with its width, height, thickness and type.

   ![The worksheet editor with a row for each door: 1200 and 900 wide, both 2100 high](img/make-a-door-schedule-2.webp)

5. Click **Done**. The worksheet stays in the drawing.

6. To see the schedule follow a change, click the door in the top wall, type `Width` in **Filter by name**, type `1000` in **Width** and press <kbd>Enter</kbd>.

7. Choose **Tools › Reports › Edit Worksheet…**. The second row now reads 1000.

   ![The worksheet editor with the rows 1200 and 1000](img/make-a-door-schedule-4.webp)

## Tips

- To put the schedule on the drawing, choose a design layer under **Place on** instead of **Don't place**. Rodeo draws it at the layer's scale, beside the plan, 20 mm of paper to the right of the drawing's right edge.
- **Tools › Reports › Recalculate Worksheets** works the schedule out again at once.
- A window schedule is made the same way: see [Make a window schedule](make-a-window-schedule.md).

## Limits

- Each new door takes the next number as its **Mark** (1, 2, 3...). Change it in **Object Info**, under **Mark**; doors already in a drawing keep their marks.
