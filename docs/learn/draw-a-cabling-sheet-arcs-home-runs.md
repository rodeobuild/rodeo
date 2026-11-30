---
title: Draw a cabling sheet with arcs or home runs
summary: Draw a sheet of the cable network that shows each cable between two places as an arc or a home run, from the cable paths and circuits in your drawing.
kind: how-to
area: connectcad
level: intermediate
time: 5 min
menu: Stage › ConnectCAD › Create Cabling Sheet…
keywords: cabling sheet, cable network sheet, arcs, home runs, cable annotation, cable paths, sheet layer, connectcad
related: check-every-circuit-has-cable-route, draw-cable-paths-at-set-heights, draw-a-riser-sheet-of-cable-network
---

A cabling sheet is a plan on a sheet layer that shows which places are joined by cables. Each cable between two places is drawn as an arc, or as a home run from each end. It is made from the cable paths and circuits in your drawing, so the drawing needs a cable network first.

This example has Camera 1 and Vision Mixer joined by a circuit, and a cable path from drop point A to drop point B, as in [Check that every circuit has a cable route](check-every-circuit-has-cable-route.md).

## Steps

1. Choose **Stage › ConnectCAD › Create Cabling Sheet…**. Rodeo first works out the cable routes, so each cable path's count is current.

2. Check the dialog:
   - **Design Layer (Source)** is the layer with the devices and cable paths.
   - **Sheet Layer** is **New Sheet Layer**, unless you want the sheet on an existing one.
   - **Viewport Name** names the viewport, such as `Cabling-1`.
   - **Cable Annotation Style** sets how many cables are drawn as arcs: the nearest first, and the rest as home runs. Leave it at **50** %.

   ![The Create Cabling Sheet dialog with the Design Layer, Sheet Layer, Viewport Name and Cable Annotation Style](img/draw-a-cabling-sheet-arcs-home-runs-1.webp)

3. Click **OK**. The sheet layer opens with a viewport of the design layer. The cable between Camera 1 and Vision Mixer is drawn as an arc labelled with its count and signal, **1 × SDI**.

   ![The cabling sheet with one arc from A to B labelled 1 × SDI, above the cable path and the two devices](img/draw-a-cabling-sheet-arcs-home-runs-2.webp)

## Tips

- With more cables, the sheet draws the nearest pairs as arcs and the rest as home runs. Lower the **Cable Annotation Style** percentage to draw more of them as home runs.
- The viewport is a plan of the design layer. Move it on the sheet, or change its scale in Object Info, as for any viewport.
- Create Cabling Sheet needs cable paths in the drawing. Without them it stops with a message that the drawing has no cable paths.
