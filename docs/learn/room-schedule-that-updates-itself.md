---
title: Make a room schedule that updates itself
summary: Make a room schedule from the rooms you draw, place it on a sheet beside the plan, and see it follow when you rename a room.
kind: tutorial
area: data-reports
level: intermediate
time: 15 min
menu: Tools › Reports › Create Schedule…
tool: Space (Space Planning)
keywords: room schedule, room list, room name schedule, room schedule updates, space schedule, schedule on a sheet, rename room, room numbers
related: worksheets-and-schedules-that-update, make-room-from-walls-round-it, blank-page-to-printed-a3-sheet
---

A room schedule is a table of the rooms in a drawing, with each room's number, name and area. Rodeo makes it from the rooms themselves, so when you rename a room the schedule shows the new name. In this tutorial you draw three rooms, make a schedule of them on a sheet beside their plan, and rename the middle room to see the schedule follow.

The picture at the top is the sheet at the end: the schedule above the plan, with the middle room now called **Dining**.

![The sheet with the Room Schedule above a plan of three rooms, the middle room named Dining](img/room-schedule-that-updates-itself-1.webp)

## What you need

A new drawing. The plan is three rooms of 3 m by 3 m, drawn with walls and made into rooms with the **Space** tool, as in [Make a room from the walls round it](make-room-from-walls-round-it.md). You do not need a building or a file.

## Steps

1. Draw three rooms side by side with the **Wall** tool, from **Building Shell › Wall** in the tool sets button. Draw an outer rectangle 9 m wide and 3 m high, then one wall across it 3 m from the left end and one 6 m from the left end. Press <kbd>Esc</kbd> after each run of walls, and click **Select** in the top bar.

2. Click the tool sets button and choose **Space Planning › Space**. In the mode bar, click **Inner Boundary**.

3. Click inside the left room. Its room is made from the walls and selected. Click inside the middle room, then inside the right room.

4. Name each room. With the room selected, type `Name` in the **Filter by name** box in **Object Info**. Under **Parameters: Space** the box shows a second **Name**: type `Study` in that one, not the **Name** at the top, which is the object's own name. Do the same for the middle room, `Kitchen`, and the right room, `Hall`.

   The rooms are numbered 1, 2 and 3 in the schedule, and each keeps its number when it is renamed.

5. Press <kbd>Esc</kbd>, then click **Select**. Choose **View › Create Viewport…**, type `50` under **Scale 1:** and click **OK**. Rodeo makes **Sheet-1** and puts the plan on it at a fiftieth of its size. [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md) explains this step.

6. Click **Select**, then choose **Tools › Reports › Create Schedule…**. Under **Schedule**, choose **Room Schedule**. The name fills in as **Room Schedule**. Under **Place on**, choose **Sheet-1**.

   ![The Create Schedule dialog with Room Schedule chosen and Sheet-1 under Place on](img/room-schedule-that-updates-itself-2.webp)

7. Click **Create**. The worksheet opens in its editor. It has a title, a row of headings, and one line for each room with its number and name.

   ![The worksheet editor with Number and Name columns showing Study, Kitchen and Hall](img/room-schedule-that-updates-itself-3.webp)

8. Click **Done**. The schedule is placed at the top left of the sheet, above the plan. The plan is the rooms at 1:50.

   ![The sheet with the schedule at its top left and the plan of three rooms, the middle one named Kitchen](img/room-schedule-that-updates-itself-4.webp)

9. Rename a room. Choose **Window › Palettes › Sheet Layers**, click **Layers** in the Navigation section, and click **Design Layer-1**. The plan's rooms are on that layer, so they can be picked again. Click the middle room. Its **Parameters: Space** are in **Object Info**.

10. Type `Name` in **Filter by name**. In the **Name** under **Parameters: Space**, which shows Kitchen, type `Dining`.

    ![Object Info for the middle room with Name Dining under Parameters: Space](img/room-schedule-that-updates-itself-5.webp)

11. Press <kbd>Esc</kbd>, then click **Select**. Choose **Window › Palettes › Sheet Layers** again. Its **Sheets** list opens, and you click **Sheet-1**. The schedule now reads Dining for the middle room, as in the picture at the top.

## Tips

- To open the schedule again, choose **Tools › Reports › Edit Worksheet…**.
- The schedule's columns are the rooms' own: **Number**, **Name**, **Type**, **Department**, **Area**, **Perimeter** and **Clear Height**. A room that has no department leaves its cell empty.
- The **Area** column matches **Object Info**: the middle room shows 8.41 m² in the schedule and 8.410 m² under **Area** in its **Object Info**.

## Limits

- The schedule lists the rooms made with the **Space** tool, or Vectorworks' own Space objects. Rooms kept as groups with a Space Data record get a room schedule of number, name, department, area and height.
- The guide's [Sheets, viewports and worksheets](../guide/sheets.md) page has the full list of what **Create Schedule…** reads.
