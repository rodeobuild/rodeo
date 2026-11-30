---
title: Draw a riser sheet of the cable network
summary: Draw a riser sheet of the cable paths in your drawing on a sheet layer, with each path tagged with its ID, location and cable count.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Create Riser Sheet…
keywords: riser sheet, riser diagram, cable paths, cable count, cable network, sheet layer, annotate cable paths, connectcad
related: draw-a-cabling-sheet-arcs-home-runs, check-every-circuit-has-cable-route, draw-cable-paths-at-set-heights
---

A riser sheet shows the cable network as it runs between floors or levels: the cable paths, drawn as a plan on a sheet layer, each tagged with its details. It is made from the cable paths in your drawing, so draw those first, as in [Draw cable paths at set heights](draw-cable-paths-at-set-heights.md).

This example has one cable path from drop point A to drop point B, between Camera 1 and Vision Mixer, from [Check that every circuit has a cable route](check-every-circuit-has-cable-route.md).

## Steps

1. Choose **Stage › ConnectCAD › Create Riser Sheet…**. Rodeo first works out the cable routes, so each path's count is current.

2. Check the dialog:
   - **Sheet Layer** is **New Sheet Layer**.
   - **Viewport Name** names the viewport, such as `Riser-1`.
   - **Cable Path Annotation** is **Auto-annotate**, which tags each cable path with its ID, location and cable count.

   ![The Create Riser Sheet dialog with Cable Path Annotation and Viewport Name marked](img/draw-a-riser-sheet-of-cable-network-1.webp)

3. Click **OK**. The new sheet layer opens with the riser viewport. The cable path is drawn with a tag that reads **Cable Count:** and its number, `1` here for the one cable that runs along the path. Zoom in on the tag to read it.

   ![The riser sheet with the cable path from A to B and a Cable Count tag](img/draw-a-riser-sheet-of-cable-network-2.webp)

## Tips

- **Do not annotate** leaves the cable paths untagged. **Annotate manually** opens the viewport's annotations so you can add the tags with the Text tool, and tells you when to exit Viewport Annotation.
- Riser sheets show the design layers that hold cable paths. Use a cabling sheet to draw the cables between places as arcs or home runs, as in [Draw a cabling sheet with arcs or home runs](draw-a-cabling-sheet-arcs-home-runs.md).
- Create Riser Sheet stops with a message if the drawing has no cable paths.
