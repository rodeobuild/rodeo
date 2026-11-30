---
title: Make a room finish schedule
summary: Type each room's floor, base, wall and ceiling finishes in Object Info, then make a room finish schedule that lists them room by room.
kind: how-to
area: data-reports
level: beginner
time: 5 min
menu: Tools › Reports › Create Schedule…
tool: Space (Space Planning)
keywords: room finish schedule, finish schedule, room finishes, floor finish, wall finish, ceiling finish, finishes list, finish table
related: set-a-rooms-floor-and-wall-finishes, make-a-door-schedule, room-schedule-that-updates-itself
---

A room finish schedule is a table of the finishes of each room: its floor, base, the four walls, its ceiling and any remarks. Rodeo reads the table from the finishes you type into each room, so type them first.

## Steps

1. Draw two rooms with the **Space** tool, as in [Draw a room by its corners](draw-a-room-by-its-corners.md). Click the tool sets button, choose **Space Planning › Space**, and drag a rectangle for each room. The mode bar shows **Rectangle**.

2. Choose **Select** in the top bar, then click the bottom edge of the first room. Its **Object Info** lists **Parameters: Space**.

3. Type `Name` in **Filter by name**. Type `Kitchen` in the second **Name**, the one under **Parameters: Space**, not the one at the top.

4. Type `Finish` in **Filter by name**. Under **Finishes**, type `Oak parquet` in **Floor Finish**, `Timber skirting` in **Base Finish**, `Painted plaster` in **North Wall Finish** and `Plaster` in **Ceiling Finish**, pressing <kbd>Tab</kbd> after each.

   ![Object Info for the kitchen under Finishes, with Floor Finish and North Wall Finish marked](img/make-a-room-finish-schedule-1.webp)

5. Do the same for the second room, named `Hall`, with `Carpet` in **Floor Finish** and `Plaster` in **Ceiling Finish**.

6. Choose **Tools › Reports › Create Schedule…**. Under **Schedule**, choose **Room Finish Schedule**. **Place on** stays **Don't place**.

   ![The Create Schedule dialog with Room Finish Schedule chosen](img/make-a-room-finish-schedule-2.webp)

7. Click **Create**. The worksheet opens with a row for each room: its number, its name, its floor and base.

   ![The worksheet editor with the rows Kitchen and Hall, Oak parquet and Carpet on the floor](img/make-a-room-finish-schedule-3.webp)

8. The table goes on to the right with the wall finishes, the ceiling and the remarks. Scroll it sideways to see them.

   ![The worksheet scrolled right to West Wall, Ceiling and Remarks, with Plaster in both rooms' ceilings](img/make-a-room-finish-schedule-4.webp)

9. Click **Done**.

## Tips

- Each finish has a **Key** field beside it in **Object Info**. This schedule does not read the keys: it reads the finish fields.
- A finish you leave empty is an empty cell.
- Each wall has its own finish: **North Wall Finish**, **East Wall Finish**, **South Wall Finish** and **West Wall Finish**. Type each one the same way.

## Limits

- Rooms kept as groups with a Space Data record get no finish schedule. Make them as Space objects with the **Space** tool.
