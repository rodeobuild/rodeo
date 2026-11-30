---
title: Export a model as USD
summary: Save a drawing's 3D model as a USD scene, as text (.usda) or a .usdz package, in metres with its colours.
kind: how-to
area: import-export
level: intermediate
time: 3 min
menu: File › Export › Export USD…
keywords: usd, usda, usdz, universal scene description, export usd, pixar usd, 3d scene export
related: export-model-for-ar, import-usd-scene, export-gltf-for-web
---

Use this when a 3D scene needs to go to a program that reads Universal Scene Description (USD). **File › Export › Export USD…** writes the 3D model of the design layers the 3D view shows, in metres with y up. Each object keeps its name, type, class and layer, and its colours go in as materials.

The example here is a small shed of three boxes, drawn with the **Extruded Rectangle** tool and coloured.

## Steps

1. Draw each box with the **Extruded Rectangle** tool, and give each one a colour.

2. Choose **View › 3D View** to check the model.

   ![The shed in the 3D view, with its three boxes in colour](img/export-usd-scene-1.webp)

3. Choose **File › Export › Export USD…**. In the **Export USD** window, choose **USD text (.usda)** under **File Format**. It is plain text.

4. Leave **Scene Graph Organization** as **By layer**, so each layer is a group in the scene. Leave **Combine objects** and **Include record data** unticked, then choose **Export**.

   ![The Export USD window with USD text (.usda) chosen and the Export button marked](img/export-usd-scene-2.webp)

5. Your browser saves the file.

## Tips

- **USDZ package (.usdz)** writes one packaged file.
- **USD (.usd, as text)** writes the same text as `.usda`, under the `.usd` name.
- Tick **Include record data** to add the values of each object's records.

## Limits

- The guide says there is no binary `.usdc` file and no IFC data in the export.
- The guide's [USD](../guide/import-export.md#usd) section lists what each organisation and option writes.
