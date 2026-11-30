---
title: Render layers: the picture in parts
summary: Render with Separate layers on to get the colours, shadows, occlusion, depth and lines of a picture as layers for an image editor.
kind: concept
area: rendering
level: intermediate
time: 5 min
menu: File › Export › Render Image…
keywords: render layers, render passes, PSD, layered render, shadows layer, ambient occlusion pass, image editor, Photoshop render
related: render-a-picture-of-the-model, render-modes-which-to-use-when
---

A render is one flat picture, so changing one part of it means redrawing all of it. **Separate layers** makes the render in parts as well: layers of the same size, lined up with the picture pixel for pixel, that you can adjust or stack in an image editor such as Photoshop, Affinity Photo or GIMP. Use it when you want to change a shadow or a colour without rendering again.

## What the layers are

Under **Output › Layers**, turn on **Separate layers**. Then choose which layers to make:

- **Material colours** and **Object colours**: a flat colour for each material, or for each object. The edges are hard, so the magic wand picks out a whole block at once.
- **Shadows**: the shadows of the sun and the lights, in black on white. Lay it over the picture in Multiply.
- **Ambient occlusion**: the soft shade in corners, on white. Lay it over in Multiply.
- **Base colour**: the materials' own colours and textures, with no light or shade.
- **Depth**: white nearest the camera, black at the far side, for depth of field and haze.
- **Normals**: which way each face points, as colour.
- **Lines**: the model's edges in black on a clear layer.
- **Sky mask**: white where the sky shows, black over the model and the ground.

![The Output tab with Separate layers switched on, and the Material colours and Object colours layers chosen under it](img/render-layers-of-a-picture-1.webp)

## Making the layers

1. Set the size, the engine and the other choices in **Output** as usual, then turn on **Separate layers** and choose the layers.
2. Click **Render**. The viewer opens with the picture. Its **Info** panel now shows a **Layers** line, for example `7 · PSD · 10.2 MB`.
3. Click **Save layers** to keep them. A layered PSD has the picture at the bottom, named Render, with the layers over it, hidden, and Shadows, Ambient occlusion and Lines already set to Multiply. You can also choose PNG files, a zip of numbered pictures.

![The render viewer with the picture, its Info panel showing seven layers as a PSD, and the Save layers button](img/render-layers-of-a-picture-2.webp)

## Limits

- Layers are drawn on your own computer after the picture. A cloud render, a picture from AI or from a plug-in's engine makes no layers.
- The layers are drawn the way the Fast engine draws, whichever engine made the picture. A Photoreal picture's soft light, reflections and glass are not in any layer.
- A picture over 16.8 megapixels saves its layers as PNG files, whichever you chose.
