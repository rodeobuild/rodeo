---
title: Place a drawing on the Earth
summary: Give a drawing its latitude and longitude in Document Georeferencing, so the compass ring on the view control shows true north.
kind: how-to
area: site
level: intermediate
time: 2 min
menu: File › Document Settings › Georeferencing…
keywords: georeference, georeferencing, geolocation, latitude, longitude, true north, UTM, coordinates, site location
related: move-a-drawing-to-its-real-position, import-a-real-place-as-site-context
---

Georeferencing tells Rodeo where your drawing is on the Earth: the latitude and longitude of its origin, and which way is true north. Set it once for a site, and the drawing can then be placed at its real position with the other geographic tools.

## Steps

1. Choose **File › Document Settings › Georeferencing…**. The **Document Georeferencing** dialog opens, with **Georeference this drawing** ticked.

2. Leave **Coordinate System** as **Local Transverse Mercator**. The dialog says it runs along the location's own meridian; **UTM** takes the location's zone instead.

3. Type the place's latitude in **Internal Origin's Latitude**, and its longitude in **Internal Origin's Longitude**. Use decimal degrees, such as `52.2053` and `0.1218`. A minus sign is west or south.

   ![The Document Georeferencing dialog with the latitude 52.2053 and the longitude 0.1218 typed in](img/georeference-a-drawing-1.webp)

4. Leave **Angle to True North** at `0` if the drawing's Y axis points to north. Otherwise type the angle, measured clockwise from the drawing's Y axis to true north.

5. Click **OK**. The view control in the bottom left gets a compass ring, with **N**, **E**, **S** and **W** round the view cube.

   ![The view control in the bottom left of the window with a compass ring round its cube, N at the top](img/georeference-a-drawing-2.webp)

## Tips

- Use the latitude and longitude of the origin, the point (0, 0) on your drawing, not of the whole site.
- The settings stay with the file's name in this browser. Another browser does not have them, so type them again there.

## Limits

- Background maps are not shown.
