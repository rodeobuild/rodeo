---
title: Change several objects at once in Object Info
summary: Select three doors together, change a shared value in Object Info once, and undo it in one step.
kind: mini
area: editing
level: beginner
time: 2 min
tool: Select
keywords: multiple selection, change several objects, shared parameters, bulk edit, select several doors, object info multiple
related: give-a-door-or-window-its-mark, put-a-door-in-a-wall
---

When you select several objects of the same kind, **Object Info** shows the values they share. Change one of them and every selected object changes with it. This is quicker than changing each one in turn.

## Steps

1. Put three doors in the walls of a room, as in [Put a door in a wall](put-a-door-in-a-wall.md).
2. Choose **Select** in the top bar and click the first door. Hold <kbd>⇧</kbd> and click the other two. **Object Info** reads **3 objects** and lists the parameters they share.
   ![Object Info for the three doors, with Width reading 900 mm](img/change-several-objects-at-once-in-object-info-1.webp)

3. Find **Width**, which reads 900 mm. Type `1000` in **Width** and press <kbd>Enter</kbd>.

   ![The three doors in the room, each drawn 1000 mm wide](img/change-several-objects-at-once-in-object-info-2.webp)

4. Press <kbd>⌘Z</kbd>. All three doors go back to 900 mm, because the change was one undo step.

## Tips

- A value that differs between the selected objects reads **Mixed**. In this room **Mark** does, because each door has its own number.
- Hold <kbd>⇧</kbd> and click to add an object to a selection.
