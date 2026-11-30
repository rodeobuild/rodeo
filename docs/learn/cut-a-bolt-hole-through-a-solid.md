---
title: Cut a bolt hole through a solid
summary: Cut a 20 mm bolt hole through a solid plate by placing a 3D drilled hole and subtracting it with Model › Subtract Solids.
kind: how-to
area: detailing-machine
level: intermediate
time: 4 min
menu: Model › Subtract Solids
tool: Hole - Drilled - 3D (Detailing)
keywords: bolt hole, drilled hole 3D, hole through solid, subtract solids, plate hole, 3D hole, cut hole in plate
related: holes-in-drawings-and-in-solids, cut-a-hole-in-a-solid, draw-a-drilled-hole-plain-or-countersunk
---

A bolt hole in a steel plate is a hole cut through a solid, not a symbol on a drawing. You make the plate as a solid, place a 3D drilled hole in it, and subtract the hole from the plate.

## Steps

1. Choose the **Rectangle** tool and drag a rectangle about 200 mm by 120 mm, starting from the drawing's origin.
2. Choose **Model › Extrude…**, type `30` in **Extrusion**, and click **Extrude**. The plate is now a 30 mm solid.
3. Choose **Edit › Select All** (<kbd>⌘A</kbd>), then **Modify › Move 3D…**. Type `-30` in **Z offset** and click **Move**. The plate now sits below the drawing's level, with its top face at that level.

   The hole in step 6 is drilled down from the drawing's level, so the plate has to start there, not sit on it.

4. Click the tool sets button in the top bar, choose **Detailing**, and pick **Hole - Drilled - 3D**.
5. Click **Tool preferences** in the mode bar, type `20` in **Hole diameter**, and click **OK**. Leave **Hole type** on **Through**.
6. Click the middle of the plate. The hole is placed there, running down through it.
7. Press <kbd>Esc</kbd> and choose the **Select** tool. Choose **Edit › Select All**, then **Model › Subtract Solids**.

   ![The Model menu with Subtract Solids picked out](img/cut-a-bolt-hole-through-a-solid-1.webp)
8. Choose **View › 3D View**, then **View › Fit to Objects** (<kbd>⌘6</kbd>) to fill the view with the plate. The hole is a round recess in its top face.

   ![The plate in 3D, filling the view, with a round hole in its top face](img/cut-a-bolt-hole-through-a-solid-2.webp)

## Tips

- If the plate still stands on the drawing's level, the hole cuts nothing. Lower the plate with **Move 3D** first, as in step 3.
- For a hole in a drawing rather than a solid, use **Hole - Drilled** (see [Draw a drilled hole, plain or countersunk](draw-a-drilled-hole-plain-or-countersunk.md)).
