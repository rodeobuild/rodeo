---
title: Export a site plan to Google Earth or as a shapefile
summary: Export a site model as a KML file for Google Earth, placed at a latitude and longitude, and know what a shapefile export takes.
kind: how-to
area: site
level: intermediate
time: 5 min
menu: File › Export › Export KML…
keywords: export kml, google earth, site plan, shapefile, gis, site model, export site, kml export
related: survey-to-site-plan, make-a-ground-model-from-survey-points, import-site-context-openstreetmap
---

Google Earth shows a KML file over the real ground, so a site model exported as KML can be seen where the site really is. This how-to makes a site model from a grid of survey points, then exports it. The file is a set of flat polygons, one for each triangle of the 3D view, placed at the latitude and longitude you give.

## Steps

1. Make the ground as in [Make a ground model from survey points](make-a-ground-model-from-survey-points.md), steps 1 to 5. The site model is in the drawing and in the 3D view.

2. Choose **File › Export › Export KML…**. The **KML Export Options** dialog opens.

3. Type the place in **Latitude** and **Longitude**. This how-to uses `52.2` and `0.12`, which is near Cambridge. Degrees can be typed as `39.18` or as `39d 12m 34s N`.

   ![The KML Export Options dialog with Latitude 52.2 and Longitude 0.12 typed in, and the Export button](img/export-site-to-google-earth-gis-1.webp)

   **Reference Point X** and **Reference Point Y** are the drawing point that goes to that place. **Page North** turns the drawing. **Z Height Offset** lifts everything off the ground, and **Layer(s) to export from** chooses the active layer or all visible layers.

4. Click **Export**. The browser saves the file as `site-model.kml`. Open it in Google Earth, or drop it on the map.

   ![The site model in the 3D view, the surface the file is made from](img/export-site-to-google-earth-gis-2.webp)

## Tips

- A georeferenced drawing exports at its own place. Set it in **File › Document Settings › Georeferencing…**, as in [From a survey to a site plan](survey-to-site-plan.md).
- The file is made from the 3D view, so what the 3D view shows is what Google Earth gets.
- The file holds plain polygons with no textures.

## Shapefile

**File › Export › Export Shapefile…** writes the selection, the active layer or the visible design layers as a zip of polygon, line and point shapefiles, with Layer and Class columns. Plug-in objects, such as a site model, are left out and counted, and no `.prj` is written.
