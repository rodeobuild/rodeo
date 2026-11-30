---
title: Give a door or window its mark
summary: Read and change the Mark of a door or window in Object Info, and see the door schedule's Mark column follow.
kind: mini
area: architecture
level: beginner
time: 2 min
menu: Tools › Reports › Create Schedule…
tool: Door (Building Shell)
keywords: door mark, door number, window mark, door tag, door id, mark column schedule
related: put-a-door-in-a-wall, make-a-door-schedule
---

A door's or window's **Mark** is the number that tags it on a schedule. Rodeo gives each one the next number as you place it, and you can change it in **Object Info**.

## Steps

1. Put two doors in a room, as in [Put a door in a wall](put-a-door-in-a-wall.md). The first is Mark 1, the second Mark 2.
2. Choose **Select** in the top bar and click the door in the bottom wall. In **Object Info**, type `Mark` in **Filter by name**. **Mark** shows 1.

   ![Object Info for the door in the bottom wall, with Mark showing 1](img/give-a-door-or-window-its-mark-1.webp)

3. Choose **Tools › Reports › Create Schedule…**, pick **Door Schedule** and click **Create**, then **Done**.
4. Click the door in the top wall, type `Mark` in **Filter by name**, type `5` in **Mark** and press <kbd>Enter</kbd>.
5. Choose **Tools › Reports › Edit Worksheet…**. The **Mark** column now reads 1 and 5.

   ![The Edit Worksheet of the door schedule, with the Mark column reading 1 and 5](img/give-a-door-or-window-its-mark-2.webp)

## Tips

- A window has a **Mark** too. Select it and look under **Parameters: Window**.
- A new door takes the next number, so a third door is Mark 3.
