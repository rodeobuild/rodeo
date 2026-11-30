---
title: Make a window schedule
summary: Make a schedule of every window in a drawing, with each window's width and height, from the windows themselves.
kind: mini
area: data-reports
level: beginner
time: 2 min
menu: Tools › Reports › Create Schedule…
tool: Window (Building Shell)
keywords: window schedule, window list, window sizes, window table, schedule of windows
related: make-a-door-schedule, put-a-window-in-a-wall, room-schedule-that-updates-itself
---

A window schedule is a table of the windows in a drawing, with each one's width and height. It is made the same way as a [door schedule](make-a-door-schedule.md), and it reads each window's size from the window itself.

## Steps

1. Put two windows in the walls of a room, as in [Put a window in a wall](put-a-window-in-a-wall.md). A new window is 1200 mm wide and 1200 mm high. Set the second one to 900 mm wide in **Object Info**.

2. Choose **Tools › Reports › Create Schedule…**. Under **Schedule**, choose **Window Schedule**, and leave **Place on** as **Don't place**.

   ![The Create Schedule dialog with Window Schedule chosen](img/make-a-window-schedule-1.webp)

3. Click **Create**, then **Done**. The worksheet has a row for each window, with its width and height.

   ![The worksheet editor with rows 1200 and 900 wide, both 1200 high](img/make-a-window-schedule-2.webp)

## Tips

- Each new window takes the next number as its **Mark** (1, 2, 3...). Change it in **Object Info**, under **Mark**.
- Choose a design layer under **Place on** to draw the schedule on the drawing, as described in [Make a door schedule](make-a-door-schedule.md).
