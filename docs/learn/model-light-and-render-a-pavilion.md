---
title: Model, light and render a small pavilion
summary: Model a small pavilion from a slab, four posts and a roof on its own design layer, light it with the Golden hour preset, and render it to a picture.
kind: tutorial
area: rendering
level: intermediate
time: 30 min
menu: View › Render Studio
keywords: pavilion, render a building, golden hour, sun, lighting, render studio, design layer, roof on a layer, small building render
related: light-and-render-a-small-room, render-a-picture-of-the-model, render-layers-of-a-picture
---

This tutorial makes a small open pavilion: a slab on the ground, four posts, and a roof a little above them. You will put the roof on its own design layer at a height, light the scene with the **Golden hour** preset, and render it. It is a good first project for the Render Studio, because every step is a single command or a single field.

![The finished pavilion rendered in Fast, with a low sun and long shadows](img/model-light-and-render-a-pavilion-5.webp)

## What you need

- An empty drawing. Work in millimetres at 1:100, as the drawing opens.
- About half an hour. Rendering in **Fast** takes seconds.

## Stages

### 1. Model the slab and the posts

1. Choose the **Rectangle** tool. Drag from the origin to a point 8000 mm across and 6000 mm up the drawing. Choose **Model › Extrude…**, type `200` in **Extrusion**, and click **Extrude**.

2. Choose the **Rectangle** tool again and drag four small squares, each 300 mm across, near the corners of the slab. After each one, choose **Model › Extrude…**, type `2700`, and click **Extrude**. The posts stand on the slab.

### 2. Put the roof on its own layer at a height

3. In the **Navigation** palette, choose the **Layers** tab, and click **+ Design layer**. A new layer is named **Design Layer-2**. Press <kbd>Enter</kbd> to keep the name.

4. Under the layers list, the **Elevation** field shows `0` mm for the selected layer. Type `2700` in it and press <kbd>Enter</kbd>. Everything you draw on this layer now starts 2700 mm above the ground.

   ![The Layers list with Design Layer-2 selected and its Elevation set to 2700 mm](img/model-light-and-render-a-pavilion-1.webp)

5. Choose the **Rectangle** tool and drag a rectangle over the whole slab. Choose **Model › Extrude…**, type `150` and click **Extrude**. The roof is now a thin slab on top of the posts.

6. Choose **View › 3D View** to see the pavilion.

   ![The pavilion in the 3D view: the slab, four posts and the roof above them](img/model-light-and-render-a-pavilion-2.webp)

### 3. Light it with a preset

7. Choose **View › Render Studio**. The palette on the right opens at **Scene**, with a set of presets: **Clear day**, **Morning**, **Golden hour**, **Overcast**, **Dusk**, **Night**, **Studio** and **Foggy**.

8. Click **Golden hour**. The sky, the sun and the fog change together, with a low sun and long shadows. Give the picture a moment to update.

   ![The Scene presets, with Golden hour chosen](img/model-light-and-render-a-pavilion-3.webp)

### 4. Render the picture

9. Click **Output** at the top of the palette. Under **Size**, click **HD**, then under **Engine**, keep **Fast**. Under **Engine** you can choose **Photoreal** for a slower, truer light.

   ![The Output tab with HD chosen and Fast as the engine](img/model-light-and-render-a-pavilion-4.webp)

10. Click **Render**. The picture opens in the viewer when it is finished. Click the close button to return to Render Studio.

    ![The rendered pavilion in the viewer: the roof, the posts and part of the slab, at 1920 × 1080 with the Fast engine](img/model-light-and-render-a-pavilion-5.webp)

## Tips

- Change the preset to see the same pavilion at **Dusk** or **Overcast**, then render again. Only the sky, sun and fog change.
- The picture shows what is inside the frame Render Studio draws over the 3D view, so orbit or zoom out first if you want the whole building in it.
- Use **File › Export › Render Image…** to open Render Studio at the **Output** tab straight away.

## Limits

- The Golden hour preset sets the sun for you. To set the sun for a place and a date, you need a light object in the drawing, which this tutorial does not add.
- Render makes the picture of the 3D view only. It does not render a plan.
