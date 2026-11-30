---
title: Set which points snap and how far
summary: Turn off one kind of snap in the Snapping palette, then set the snap radius and a fixed grid spacing in Snap Settings.
kind: how-to
area: workspace
level: beginner
time: 3 min
menu: Window › Palettes › Snapping
keywords: snap points, snap radius, snap settings, grid spacing, midpoints, snapping palette
related: snap-to-points-on-objects, snap-to-the-grid, how-snapping-works
---

Snapping pulls the cursor onto points of the drawing as you draw: ends, midpoints, centres, intersections and the grid. The **Snapping** palette turns each kind on or off, and its **Snap Settings…** button sets how close the cursor must be to a point before it snaps, and how far apart the grid's points are when the grid does not follow the zoom.

## Steps

1. Choose **Window › Palettes › Snapping**. The **Snapping** palette opens at the foot of the right-hand sidebar. Each button is one kind of snap, and a button that is lit is on.

2. Click **Midpoints** to turn it off. Its button goes dark, and the cursor no longer snaps to the middle of an edge.

   ![The Snapping palette with Midpoints turned off, and the Snap Settings button marked](img/set-which-points-snap-and-how-far-1.webp)

3. Click **Snap Settings…**, the button at the foot of the palette. Type **12** in **Snap radius**, which is how close in pixels the cursor must be to a point to snap to it.

4. Tick **Fixed grid spacing**, type **500** in **Grid spacing**, and click **OK**. The grid now keeps its spacing of 500 mm whatever the zoom.

   ![The Snap Settings dialog with a snap radius of 12 px and a fixed grid spacing of 500 mm](img/set-which-points-snap-and-how-far-2.webp)

5. Zoom in or out. With **Fixed grid spacing** ticked, the grid lines stay 500 mm apart on the drawing.

   ![The drawing with its grid at 500 mm spacing](img/set-which-points-snap-and-how-far-3.webp)

## Tips

- Without a fixed spacing, the grid follows the zoom, so its lines grow closer or further apart as you zoom. The dialog says so under the settings.
- Hold <kbd>Shift</kbd> while drawing to constrain a line's angle to 15°, whatever is snapped.
- The grid button in the **Snapping** palette, when lit, makes the cursor snap to the grid's points as well as to objects.

## Limits

The snap radius is in screen pixels, so it reaches a longer distance on the drawing when you are zoomed out, and a shorter one when you are zoomed in.
