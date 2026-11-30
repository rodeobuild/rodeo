---
title: How snapping works while you draw
summary: See which points the cursor snaps to, how smart points, Ortho and the data bar place a line exactly, and where each one is switched on or off.
kind: concept
area: drawing
level: beginner
time: 4 min
menu: View › Snap to Objects
keywords: snap, snapping, object snap, endpoint, midpoint, ortho, smart points, data bar
related: snap-to-points-on-objects, snap-a-line-to-a-corner, draw-lines-at-right-angles-with-ortho, type-exact-sizes-with-data-bar
---

Snapping is how Rodeo finds an exact point while you draw. When a tool is about to place a point, the cursor jumps to a nearby point of an object or of the grid, and a label at the cursor says what it found. Snapping means you rarely have to type a coordinate, and lines meet where they should.

## Points the cursor snaps to

- **Endpoints and vertices**: the ends and corners of lines, arcs and shapes.
- **Midpoints**, **Centres** and **Intersections**: the middle of a line, the centre of a circle or arc, and where two objects cross.
- **Points on edges**: any point along an edge.
- **Tangents and perpendiculars**: while a line is drawn from a point, the points where it would touch a circle or arc, or meet an edge square.
- **The grid**, when **Snap to Grid** is on.

![A line starting at the top right corner of a rectangle, labelled Endpoint](img/how-snapping-works-2.webp)

## The Snapping palette

The palette opens from its icon on the right rail, or from the ⋯ button at the foot of the drawing. Its toggles are, in order:

![The Snapping palette with its toggles numbered](img/how-snapping-works-1.webp)

1. **Snap to Objects** is the main switch for the object snaps. The kinds after it need it on.
2. **Endpoints and vertices**, and the other object kinds, turn on and off one by one.
3. **Smart points** lines the cursor up with a point you have paused on (see below).
4. **Snap to Grid** turns grid snapping on or off. **Show Grid** is beside it, and **Snap Settings…** sets the snap radius and a fixed grid spacing.

## Smart points

Rest the cursor on a point for a moment and it is acquired. Away from objects, the cursor then lines up with it horizontally or vertically, along a dashed guide. It also runs on along the extension of a slanted edge that ends at that point.

## Ortho

**View › Ortho** keeps the next point of a line level or upright from the last one, at 0, 90, 180 or 270 degrees. An object snap still wins, so a corner is taken even when it is not level. Hold <kbd>Shift</kbd> to let go of Ortho for that moment.

![A line from a corner, level because Ortho is on, with the data bar showing its length as 2500 mm at 0°](img/how-snapping-works-3.webp)

## The data bar

While a tool waits for a point, the data bar shows its values live. For a line these are the length (**L**) and the angle (**A**). Press <kbd>Tab</kbd> to move into a field and type the exact figure, then press <kbd>Enter</kbd> to finish. The picture shows 2500 typed, with Ortho holding the angle at 0°.

**Window › Data Bar Options** has settings for when the bar appears, such as only once <kbd>Tab</kbd> is pressed.

## Which to use

- For a corner, midpoint or centre, keep the object snaps on and hover until the label appears.
- For a point level with one you can already see, pause on it, then move away along the guide.
- For a line at a right angle to the last, turn on Ortho.
- For a length you know, press <kbd>Tab</kbd> and type it.

## Tips

- If a point will not snap, check its toggle in the Snapping palette first.
- The **Snap Loupe** (press <kbd>Z</kbd> over the drawing) magnifies a crowded spot, so that two close snap points can be told apart.
- Ortho is kept between visits. The full list of snapping settings is in [Snapping, grid and rulers](../guide/workspace.md#snapping-grid-and-rulers).
