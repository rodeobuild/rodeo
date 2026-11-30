---
title: Turn on sun shadows in the 3D view
summary: Tick Casts shadows in the Visualization palette so the sun throws shadows from the model in the Realistic 3D view.
kind: how-to
area: rendering
level: beginner
time: 3 min
menu: Window › Palettes › Visualization
tool: Visualization palette
keywords: sun shadows, shadows, cast shadows, sun, lighting, visualization palette, realistic shadows, 3D shadows
related: set-sky-sun-and-fog-for-render, change-how-the-model-is-drawn, render-palette-and-render-studio
---

Shadows make a model look solid. The Visualization palette has a box that turns on sun shadows for the 3D view, so the model casts its shadow on the ground and on the slab beneath it. The sun is the view's light, so the shadows follow the way you look at the model.

## Steps

1. Open a 3D view of your model with **View › 3D View** or the **3D** button in the top bar. This tutorial uses two blocks on a slab.

2. Choose **Window › Palettes › Visualization**. The palette opens on the right, with **Lights** and **Cameras** at the top.

3. Under **Lighting**, click **Lights** if it is not already open. Tick **Casts shadows**.

   ![The Visualization palette with Casts shadows marked](img/turn-on-sun-shadows-and-ambient-1.webp)

4. Choose **View › Rendering › Realistic**. Shadows are drawn in the Realistic view. Wait a moment for the picture to settle.

   ![The model in the Realistic view, with its shadow on the slab and the ground](img/turn-on-sun-shadows-and-ambient-2.webp)

## Tips

- The **Sun** list in the same section says **Follows the view**, so the light comes from the way you look at the model. A Heliodon, or a sun for a place and date, is set up with its own tool and is not needed for shadows.
- Untick **Casts shadows** to turn the shadows off again.
- To see the shadows from a different side, orbit the 3D view; the **Sun** list says **Follows the view**.

## Next

- [Set the sky, sun and fog for a render](set-sky-sun-and-fog-for-render.md) sets the sun's mood with a preset.
