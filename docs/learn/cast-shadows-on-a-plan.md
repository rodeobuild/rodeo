---
title: Cast a building's shadows on a plan
summary: Extrude a few buildings, then place a Shadow Plan to see the shadows they cast on the ground through the day.
kind: how-to
area: studies
level: intermediate
time: 6 min
menu: Studies › Sun › Shadow Plan…
keywords: shadow plan, shadow study, shadows, building shadows, sun shadow, 3D model, overshadowing, extrude
related: map-hours-of-sun-on-the-ground, show-shadow-at-each-time-of-day, redraw-studies-after-the-model-changes
---

A shadow plan shows where a building's shadow falls on the ground, at the times of day you choose. Use one to see whether a new building will overshadow its neighbours or a garden.

The shadow plan reads the 3D model in the drawing. So first make some buildings: draw a few rectangles and extrude each to a height.

## Make the buildings

1. Choose the **Rectangle** tool from the top bar. Drag on the drawing to draw a rectangle about 6 metres by 4 metres.

2. Choose **Model › Extrude…**. In the dialog, type `3000` in **Extrusion**, which is in millimetres, then click **Extrude**. The rectangle is now a block 3 metres high.

3. Draw a second rectangle about 4 metres by 6 metres, to the right of the first. Extrude it to `9000`, so it is 9 metres high.

4. Draw a third rectangle below the first, about 5 metres by 4 metres. Extrude it to `6000`.

5. Choose the **Select** tool from the top bar.

## Place the shadow plan

6. Choose **Studies › Study Gallery…**.

   ![The Studies menu with Study Gallery… picked out](img/cast-shadows-on-a-plan-1.webp)

7. Click **Shadow Plan** in the **Sun** group. Its settings are on the right. Keep **Show** as **The shadow at each time**, and keep the **From** and **To** times, so the shadows are drawn at 09:00, 11:00, 13:00 and 15:00 on the date shown.

8. Look at **Date**, **From**, **To** and **Every (h)**. Change them if you need to test another day or other times.

   ![The Shadow Plan settings with the Show setting, the times and Place marked](img/cast-shadows-on-a-plan-2.webp)

9. Click **Place**. The shadow plan is placed on the drawing straight away. You do not click the drawing, because it lies on the model wherever it is.

   ![The shadows of three buildings laid over one another in a colour for each time, from morning to afternoon](img/cast-shadows-on-a-plan-3.webp)

## Tips

- Each shadow is drawn in a colour for its time, from morning to afternoon. The shadows overlap, so the picture shows where the ground is in shadow at any time of the day.
- When you change the model, choose **Studies › Update Studies**. Every study in the drawing is drawn again.
- **Ground level (m above the layer)** is the height of the ground the shadows fall on. It is 0 by default.
- To see how much sun the ground gets rather than where the shadows are, use the **Hours of sun on the ground** setting, which is in [Map hours of sun on the ground](map-hours-of-sun-on-the-ground.md).

## Limits

The shadows fall on one flat level. Ground that rises and falls is not followed. The sun lower than 4 degrees above the horizon is left out.
