---
title: Bring a real site in from OpenStreetMap
summary: Find a place, draw a box over it and import its roads, buildings, trees and ground from OpenStreetMap at true scale.
kind: how-to
area: site
level: intermediate
time: 3 min
menu: File › Import › Import Site Context…
keywords: OpenStreetMap, real place, site context, map import, terrain, buildings, roads, GIS
related: import-a-real-place-as-site-context, existing-and-proposed-ground-in-one-model
---

Import Site Context brings a real place into a drawing at true scale, from OpenStreetMap and free terrain tiles. Use it when you want a site's roads, buildings and ground to design against. This how-to brings in a small area of Trafalgar Square, London: about 126 m square.

## Steps

1. Choose **File › Import › Import Site Context…**. The dialog opens with a map.
2. Under **Find a place**, type `Trafalgar Square, London`. Click the first result in the list below the box. The map moves to the square.
3. Click **Draw Area**, then drag a box over the square on the map. Under **Area** the box's size appears, here **Area: 126 m × 126 m**. Keep the box to a few hundred metres a side.

   ![The Import Site Context dialog with a box drawn over Trafalgar Square and its area shown as 126 m by 126 m](img/import-site-context-openstreetmap-1.webp)

4. Under **Include**, leave **Terrain**, **Buildings** and **Roads** ticked, or untick what you do not want.
5. Click **Import**. The dialog lists its steps while it fetches the data, and closes when it has finished. It took under a minute here.
6. The drawing now has a **Site Context** layer with the roads, paths, water, green spaces and trees in plan.

   ![The imported area in plan, with roads, the fountains as water, trees as green circles and buildings as outlines](img/import-site-context-openstreetmap-2.webp)

7. Click **3D** in the top bar. The ground is a surface, the buildings stand on it as solid shapes, and the roads and water lie on the ground.

   ![The imported area in 3D, with buildings standing on the ground](img/import-site-context-openstreetmap-3.webp)

## Tips

- The import is one undo step. Press <kbd>⌘Z</kbd> to take all of it back.
- Each kind of context has a class, such as **Context-Buildings**, so you can show or hide one kind at a time.
- A building takes its height from OpenStreetMap when that has one. Otherwise it is 3.2 m a storey, or 6 m when it has no storey count either. When the import finishes, a message says how many buildings have no height and stand at 6 m.
- The map data is © OpenStreetMap contributors (ODbL), fetched through Overpass, and the terrain is from AWS terrain tiles. Credit OpenStreetMap wherever you publish the drawing.

## Limits

- Building parts and roof shapes are not drawn.
- Signed out, a box can be up to 2 km on a side. Signed in, it can be up to 10 km.
- The public OpenStreetMap server is sometimes busy. If an import stops, try again in a minute.
