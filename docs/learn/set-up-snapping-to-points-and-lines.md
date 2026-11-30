---
title: Set up snapping to points and lines
summary: Choose which points the pointer snaps to in the Snapping palette, then set the snap radius and a fixed grid spacing in Snap Settings.
kind: how-to
area: drawing
level: beginner
time: 3 min
menu: Window › Palettes › Snapping
tool: Line (Basic)
keywords: snapping, snap settings, snap to grid, snap radius, object snap, osnap, grid spacing, midpoint, endpoint
related: snap-to-points-on-objects, snap-to-the-grid, snap-a-line-to-a-corner
---

Snapping makes the pointer jump to a point you can use, such as a corner, a midpoint or a grid point, so a line starts and ends exactly there. The Snapping palette turns each kind of snap on or off. **Snap Settings** sets how near the pointer must be to a point, and the spacing of a fixed grid.

## Steps

1. Choose **Window › Palettes › Snapping**. The palette opens in the right dock under the layers. Each kind of snap is a button there. A blue button is on.

   ![The Snapping palette in the right dock, with Snap to Objects, Midpoints, Snap to Grid and Snap Settings… marked](img/set-up-snapping-to-points-and-lines-1.webp)

2. Click **Midpoints** to turn that snap off. Click it again to turn it on.

3. Click **Snap to Grid** to turn it on. The grid then holds the points the pointer snaps to, as well as the objects.

4. Click **Snap Settings…**. Tick **Fixed grid spacing**, type **500** in **Grid spacing** and click **OK**.

   ![The Snap Settings dialog with Fixed grid spacing ticked and Grid spacing set to 500 mm](img/set-up-snapping-to-points-and-lines-2.webp)

5. Click **Line** and drag from the origin towards a point that is not on the grid, such as 1234 mm across and 2345 mm up. The end of the line lands on the nearest grid point, at 1000 mm across and 2500 mm up.

   ![A line from the origin to a grid point at 1000 mm across and 2500 mm up](img/set-up-snapping-to-points-and-lines-3.webp)

## Tips

- **Snap radius** is in pixels on the screen. It is 8 px at first. A larger radius picks a point from further away, and a smaller one needs a closer aim.
- Without **Fixed grid spacing** the grid follows the zoom, so its spacing changes as you zoom in and out.
- Hold <kbd>⇧</kbd> to keep a line to 15° steps while you draw, whatever is turned on.
- To snap to points on objects, see [Snap to points on objects](snap-to-points-on-objects.md).
