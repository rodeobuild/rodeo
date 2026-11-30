---
title: The Render palette and Render Studio: what each does
summary: Tell the Render palette, which sets the look and the lights, from Render Studio, which frames the picture and shows it live, and when to use each.
kind: concept
area: rendering
level: beginner
time: 4 min
menu: View › Render Studio
keywords: render palette, render studio, render settings, realistic, live render, render frame, presets, render picture
related: set-sky-sun-and-fog-for-render, render-a-picture-of-the-model, change-how-the-model-is-drawn
---

Rodeo has two places for rendering, and they share their settings. The **Render palette** sits at the side of the editor and holds the look, the sky, the sun and the output. **Render Studio** takes over the 3D view, draws the picture live with a frame round the part that will be kept, and has the time of day along its foot. Use the palette to set things up, and Render Studio to check the picture before you make it.

## The Render palette

Choose **View › Render Settings** to open the palette on the right. It has the modes **Realistic** and **Path Traced** at its top, with a line that says what the live picture is doing. Below them are five tabs:

- **Scene** has the presets, such as **Clear day** and **Golden hour**, and the sections for the sky, the sun, the ground, the lights and the fog.
- **Camera** chooses the view or a Renderworks camera to render, and the lens: perspective or orthogonal, and the focal length.
- **Materials** lists the materials the view shows, so each one's finish can be set.
- **Look** sets the colour, the exposure and the effects, such as ambient occlusion and bloom.
- **Output** sets what Render makes and the quality of the live view.

![The Render palette, with the Render button and its caret at the foot](img/render-palette-and-render-studio-3.webp)

At the foot is the **Render** button. The line above it says what the picture will be, such as the size and the engine. Its caret has the other ways to render.

## Render Studio

Choose **View › Render Studio** to open the studio. The 3D view fills the drawing area. A rectangle with its size in the corner, such as "4K · 3840 × 2160 · 16:9", shows the part of the view the picture will be taken from. Anything outside the rectangle is not in the picture.

![Render Studio, with the frame and the Done button marked](img/render-palette-and-render-studio-1.webp)

- The **Realistic** and **Path Traced** buttons at the top set the mode. Realistic is quick and draws live as you move the model.
- The bar at the foot sets the time of day and the date, so you can see the sun move on the model.
- The same palette sits on the right, with the same tabs and the **Render** button.
- **Done** leaves the studio and returns to the editor. Your settings stay.

![The palette inside Render Studio, with the presets and the sun section marked](img/render-palette-and-render-studio-2.webp)

## Which to use when

- To choose the mood, the sky and the sun, open the palette and pick a preset. You can see it in Render Studio at the same time.
- To check what the picture will frame, open Render Studio and move the model until the rectangle holds what you want.
- To make the picture, press **Render** in either place. Render makes a file; see [Render a picture of the model](render-a-picture-of-the-model.md).

## Tips

- Press **Render** for the picture to keep. The live view is for checking, and Output sets its quality.
- Opened from **View › Render Settings** alone, the palette sits in the right-hand dock with the other palettes, and may need scrolling to reach the **Scene** presets.
