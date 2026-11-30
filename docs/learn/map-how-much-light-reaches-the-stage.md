---
title: Map how much light reaches the stage
summary: Paint a heat map of the light from every instrument on a flat plane across the stage, with its minimum, average and maximum in lux.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting › Light Coverage Map…
keywords: light coverage, light map, lux, footcandles, heat map, stage lighting levels, uniformity, photometrics
related: read-light-levels-at-a-point, plan-even-washes-across-a-set
---

A light coverage map shows how much light lands on the stage, from every instrument at once, as colours over the drawing. Use it to find dark patches and see where the light is strongest, before you rig.

## Steps

1. Place the lighting devices in the drawing, aimed at the stage. [Place a lighting instrument and aim it](place-a-lighting-instrument-and-aim-it.md) shows how.

2. Choose **Stage › Lighting › Light Coverage Map…**.

   ![The Lighting submenu with Light Coverage Map… picked out](img/map-how-much-light-reaches-the-stage-1.webp)

3. In the dialog, set **Plane Height**, the height of the flat plane the light is measured on. Set **Area** to **Across and Up sizes** to choose the area yourself, then type **Across (centred on CL)** and **Up from PL**. Type a negative **Up from PL** for an area downstage of the plan's zero line. Tick **Label Values** to print the lux on the map.

   ![The Light Coverage Map dialog with Area set to Across and Up sizes](img/map-how-much-light-reaches-the-stage-2.webp)

4. Click **OK**. The map is drawn over the drawing, and a **Light Coverage** window shows the minimum, average and maximum, in lux and footcandles, with the uniformity of the light (minimum over average).

   ![The coverage heat map over the stage with the Light Coverage window](img/map-how-much-light-reaches-the-stage-3.webp)

5. Click **Close** in the **Light Coverage** window when you have read it.

## Tips

- A low minimum with a high maximum means uneven light. Move or re-aim the instruments that light the dark patches.

## Limits

The figures are estimates. Rodeo uses each type's typical lumens, or the instrument's own figures, and counts a gel by its brightness. It leaves out light bounced off the stage and the walls, and any loss as a lamp ages. Use the map to compare positions, not as a measured reading.
