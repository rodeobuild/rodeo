---
title: Join two walls at a corner
summary: Join two walls that meet at a corner so each runs to the other and the corner is mitred, with Modify › Join or the Wall Join tool.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Modify › Join › Join
tool: Wall Join (Building Shell)
keywords: join walls, wall corner, mitre corner, extend wall, L join, walls meet at a corner
related: draw-connected-walls-round-a-room, put-a-door-in-a-wall, join-two-lines-without-trimming
---

Two walls that meet at a corner may stop short of each other, or run past it. Joining them makes each one run to where the two wall lines cross, and draws the corner as one mitre. The steps use two walls drawn with the **Wall** tool, so you can see the gap close.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Wall**.
2. Click the start of a horizontal wall, then click its end a little short of the corner. Press <kbd>Esc</kbd>. In the pictures the end is 200 mm short of the corner.
3. Click a point beside the first wall's end, not on it, then a point further up the page to draw the second wall. Press <kbd>Esc</kbd>. The two walls now have a gap at the corner.

   ![Two walls with a gap at their corner, the end of the first and the start of the second marked](img/join-two-walls-at-a-corner-1.webp)

4. Click **Select** in the top bar. Click the first wall, then hold <kbd>Shift</kbd> and click the second. Both are selected.
5. Choose **Modify › Join**, then **Join** at the top of its submenu. The same command is on <kbd>⌘J</kbd>.

   ![The Modify menu open at Join, with its submenu showing Join and Join (No Trim)](img/join-two-walls-at-a-corner-2.webp)

6. Each wall runs to the corner, and the two meet in one mitred corner. Click an empty part of the drawing to clear the selection.

   ![The two walls joined in an L, with a mitred corner](img/join-two-walls-at-a-corner-3.webp)

## Tips

- The **Wall Join** tool (**Building Shell**) does the same with two clicks. Click the wall to keep, then the other wall. Its **L Join** mode, key <kbd>2</kbd>, is this join. **T Join** and **X Join** are for a wall that runs into the side of another, and for walls that cross.
- **Modify › Join › Join (No Trim)**, <kbd>⇧⌘J</kbd>, only extends. A wall that runs past the corner stays whole, and the other wall runs into its side.
- Each join is one undo step, so <kbd>⌘Z</kbd> takes it back.
- Walls that never meet are refused, and a message says why.

## Limits

- Joined walls have not been opened in Vectorworks, and Rodeo writes no Vectorworks join records for them.
- A join is refused when a wall would have to run through a door or window in it. Move that opening first.
