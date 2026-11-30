---
title: Import a real place as site context
summary: Import a small piece of Trafalgar Square as site context, with one layer for each kind of thing, then check it in plan and 3D.
kind: tutorial
area: site
level: intermediate
time: 10 min
menu: File › Import › Import Site Context…
keywords: site context, real place, OpenStreetMap, layers, terrain, buildings, trees, 3D, georeferenced
related: import-site-context-openstreetmap, make-a-ground-model-from-survey-points, existing-and-proposed-ground-in-one-model
---

![The imported Trafalgar Square area in 3D, with buildings standing on green ground, paths and trees](img/import-a-real-place-as-site-context-5.webp)

This is the finished result: a piece of Trafalgar Square, London, brought in at true scale as site context. Its ground, paths, water, trees and buildings are real map data, and each kind sits on its own layer, so you can show or hide them one at a time.

In this tutorial you will import the square, set the import to one layer for each kind, check the new layers in plan and then look at the site in 3D. The area is about 126 m square.

## Steps

1. Choose **File › Import › Import Site Context…**. The dialog opens with a map.
2. Under **Find a place**, type `Trafalgar Square, London`. Click the first result in the list. The map moves to the square. Do not press Enter in the box: in this dialog Enter can switch **Draw Area** on.
3. Click **Draw Area**, then drag a box over the square on the map. Keep it to a few hundred metres a side.
4. Scroll down the left side of the dialog. Leave the kinds you want ticked, here **Paths and cycleways**, **Railways**, **Water**, **Green spaces**, **Trees** and **Public facilities**.
5. Under **Layers**, choose **A layer for each kind**. Each kind of map data then goes on its own layer, not all on one.
6. Under **Place the area's centre**, leave **Drawing origin (0, 0)** selected. This fixes where the area sits in the drawing, so a later import lines up with this one.

   ![The Import Site Context dialog with the box over Trafalgar Square, A layer for each kind chosen, and Drawing origin (0, 0) selected](img/import-a-real-place-as-site-context-1.webp)

7. Click **Import**. The import takes a minute or two. The dialog closes when it has finished.
8. In the **Navigation** panel, the new layers are listed under the drawing. Each one is named **Site Context** and then its kind, such as **Site Context Terrain**, **Site Context Water**, **Site Context Paths** and **Site Context Buildings**. Each row shows a count of its objects.

   ![The Navigation panel with the Site Context layers listed, Site Context Buildings at the bottom](img/import-a-real-place-as-site-context-2.webp)

9. Click the **Site Context Buildings** layer. Its footprints show as outlines in the plan. Zoom in to the square to see them. The building outlines are drawn as closed shapes on this layer.

   ![The plan zoomed in on one building footprint, drawn as a closed outline](img/import-a-real-place-as-site-context-3.webp)

10. Click one building outline. **Object Info** shows its Layer and its Geometry: **X**, **Y**, **Width**, **Depth**, **Bottom** and **Height**.

    ![Object Info for one building, showing Bottom 9030.97 mm and Height 6000 mm](img/import-a-real-place-as-site-context-4.webp)

11. Click **3D** in the top bar. The ground is a surface, the buildings stand on it as solid shapes, and the paths and water lie on the ground. The trees stand as green shapes along the road.

    ![The imported area in 3D](img/import-a-real-place-as-site-context-5.webp)

## Tips

- Use the layer list to show or hide a kind. Hide **Site Context Paths** to see the buildings and ground clearly, and show it again later.
- Keep each kind on its own layer when you design against the site. You can then move, copy or delete one kind without touching the others.
- The **Label heights** option puts a height label on each building in the plan. Turn it on when you want to read the heights without opening Object Info.
- The map data is © OpenStreetMap contributors (ODbL), fetched through Overpass, and the terrain is from AWS terrain tiles. Credit OpenStreetMap wherever you publish the drawing.

## Limits

- A building's height is shown in **Object Info**, but for an imported building the **Height** field cannot be typed over. The height comes from OpenStreetMap when it has one, and otherwise from the default rule for storeys. To use a different height, draw the building yourself as a solid.
- Building parts and roof shapes are not drawn.
- The public OpenStreetMap server is sometimes busy. If an import stops, wait a minute and try again.
