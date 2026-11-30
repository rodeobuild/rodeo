---
title: Map hours of sun on the ground
summary: Map how many hours of direct sun each part of the open ground gets between two times, in bands, from a model of buildings.
kind: how-to
area: studies
level: intermediate
time: 6 min
menu: Studies › Sun › Shadow Plan…
keywords: hours of sun, sun hours, sun map, sunlight, shade, overshadowing, shadow study, open space
related: cast-shadows-on-a-plan, show-shadow-at-each-time-of-day, redraw-studies-after-the-model-changes
---

An hours-of-sun map shows how long each part of the ground is in direct sun between two times of day. The darker the band, the less sun it gets. Use one to see which parts of a garden, yard or square will be shaded.

The map reads the 3D model in the drawing, so first make some buildings.

## Make the buildings

1. Choose the **Rectangle** tool from the top bar. Drag on the drawing to draw a rectangle about 6 metres by 4 metres.

2. Choose **Model › Extrude…**. In the dialog, type `3000` in **Extrusion**, which is in millimetres, then click **Extrude**.

3. Draw a second rectangle about 4 metres by 6 metres, to the right of the first. Extrude it to `9000`.

4. Draw a third rectangle below the first, about 5 metres by 4 metres. Extrude it to `6000`.

5. Choose the **Select** tool from the top bar.

## Map the hours of sun

6. Choose **Studies › Study Gallery…**.

   ![The Studies menu with Study Gallery… picked out](img/map-hours-of-sun-on-the-ground-1.webp)

7. Click **Shadow Plan** in the **Sun** group.

8. Click the **Show** drop-down, and choose **Hours of sun on the ground**. The settings now give the sun hours between **From** and **To**, not the shadows at each time.

9. Check **From** and **To**. They are 09:00 and 15:00 by default, which is the six hours of the day the map counts. Change them if you need a different part of the day.

   ![The Shadow Plan settings with Show set to Hours of sun on the ground, and Place marked](img/map-hours-of-sun-on-the-ground-2.webp)

10. Click **Place**. The map is placed on the drawing straight away, over the ground around the buildings.

    ![The ground around three buildings in bands of colour, with the buildings left white](img/map-hours-of-sun-on-the-ground-3.webp)

## Read the map

- The palest band is the sunniest ground. The darkest band is the least sun, and it is the ground in the shadow of a building.
- The bands are named in the study's legend, at the top right of the map. The first band is under 1 hour, and the last is the most hours the open ground gets.
- The line of text under the map gives the share of the open ground that gets 2 hours of sun or more.

## Tips

- The map covers only the open ground. The buildings are left white, as holes in the map.
- Choose **Studies › Update Studies** after you change the model, to draw the map again.
- **Ground level (m above the layer)** sets the height of the ground the sun falls on. It is 0 by default.

## Limits

The ground is taken as one flat level. Ground that rises and falls is not followed. Shadow edges are worked out on a fine grid, so they are true to within about a thousandth of the study's extent. The sun lower than 4 degrees above the horizon is left out.
