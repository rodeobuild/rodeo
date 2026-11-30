---
title: Worksheets and schedules that update themselves
summary: Understand how a worksheet holds formulas and database rows, and why a schedule on a sheet follows the drawing after each change.
kind: concept
area: data-reports
level: intermediate
time: 5 min
menu: Tools › Reports › Create Schedule…
keywords: worksheet, schedule, database row, formula, live schedule, room schedule, spreadsheet in drawing, schedule updates, recalculate worksheets
related: room-schedule-that-updates-itself, records-attach-data-to-objects, put-plan-viewport-on-sheet
---

A worksheet is a grid of cells inside the drawing, much like a spreadsheet. Its cells hold text, numbers and formulas. A **schedule** is a worksheet that lists the drawing's objects for you, and it can be placed on a sheet, where it is drawn as a table. The useful part is that the list is worked out again from the drawing, so the schedule follows the drawing when you change it.

## Cells, formulas and database rows

A cell takes a number, some text, or a formula. A formula starts with `=`. A schedule's grid has two kinds of line:

- **Ordinary lines** hold the title, the headings and any text you type.
- A **database row** holds one line for each object that meets its criteria. Its own line in the grid shows the formula for each column, and the lines under it are the results, one per object.

A room schedule made by **Tools › Reports › Create Schedule…** has a database row like this. Its first column is `='Space'.'Number'`, which reads the number of each room. Its second column reads the room's name. The grid below shows one line for each room.

![The worksheet grid with the Number and Name columns, row 3 holding the formulas, and a line for each of the three rooms](img/worksheets-and-schedules-that-update-1.webp)

## What updates, and when

When you change the drawing, Rodeo works out the formulas and database rows again as part of that same change. One undo takes back both the change and the schedule's new lines. A room renamed in **Object Info** shows its new name in the schedule at once.

The room named Kitchen was renamed to Dining in its **Object Info**. The schedule's line for it now reads Dining, and no other step was needed.

![The worksheet after Kitchen was renamed, with the line for room 2 reading Dining](img/worksheets-and-schedules-that-update-2.webp)

Schedules placed on a sheet are redrawn with the values they hold, and they resize to their new lines. [Put a plan of the drawing on a sheet](put-plan-viewport-on-sheet.md) shows how to put a plan on a sheet beside one.

## When to use which

- Use a **schedule** when you want a list of objects that stays correct as the drawing changes, such as rooms or doors.
- Use **Tools › Reports › Create Report…** for a list you make once. It holds the values as they are at that moment and does not follow the drawing.
- Use a **worksheet** you build yourself when you want your own totals or a formula that combines columns.

## Tips

- Double-click a database row, or pick an empty row and choose **Database Row…**, to change what it lists and its columns.
- **Tools › Reports › Recalculate Worksheets** works out every worksheet again at once. It is there for a big drawing where the update waits for a pause in editing.
- **Tools › Reports › Edit Worksheet…** opens a worksheet to read or change its cells.

## Limits

- A formula Rodeo can't save in Vectorworks' own form is saved as the value it comes to, so Vectorworks shows the value and not the formula. The editor says so when you pick the cell.
- A database row can only use criteria and columns that Vectorworks can save. Its columns can't be sorted in descending order.
- The functions that measure an object, such as AREA, LENGTH and VOLUME, are not worked out in a column. They keep the values the file holds.
- The user guide has the full list in [Sheets, viewports and worksheets](../guide/sheets.md).
