---
title: Export a model for AR on a phone
summary: Save a drawing's 3D model as a .usdz file with File › Export › Export USDZ (AR)…, at a chosen scale and placed on the ground.
kind: how-to
area: import-export
level: beginner
time: 3 min
menu: File › Export › Export USDZ (AR)…
keywords: ar model, usdz, augmented reality, ar quick look, iphone ar, view model in ar, export usdz
related: export-usd-scene, export-gltf-for-web, export-collada-sketchup
---

Use this when you want to see a model in augmented reality on an iPhone or iPad, placed on a table or floor in front of you. **File › Export › Export USDZ (AR)…** saves the model as a `.usdz` file. The dialog says the file opens with AR Quick Look on an iPhone or iPad.

This tutorial stops at the saved file. It does not check the file on a phone.

The example here is a small shed of three boxes, drawn with the **Extruded Rectangle** tool and coloured.

## Steps

1. Draw each box with the **Extruded Rectangle** tool, and give each one a colour.

2. Choose **View › 3D View** to check the model.

   ![The shed in the 3D view, with its three boxes in colour](img/export-model-for-ar-1.webp)

3. Choose **File › Export › Export USDZ (AR)…**. The **Export USDZ (AR)** window lists the **Design layers** and how many triangles each has.

4. Leave **Scale (real size ÷ n)** at **1:50**. The line under the options says how big the model will be: the shed's 5 m width comes out at 100 mm. Leave **Centre on the origin and drop to the ground** ticked, so the model sits on its base.

   ![The Export USDZ (AR) window with the scale drop-down marked and the Export button marked](img/export-model-for-ar-2.webp)

5. Choose **Export**. Your browser saves a `.usdz` file.

## Tips

- Choose another **Scale** to make the model bigger or smaller in the file.
- Untick a layer under **Design layers** to leave it out of the file.

## Limits

- The guide's [USD](../guide/import-export.md#usd) section says the AR export stays for AR viewers. For the full scene, see [Export a model as USD](export-usd-scene.md).
