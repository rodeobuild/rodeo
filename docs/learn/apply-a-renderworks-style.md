---
title: Apply a Renderworks style
summary: Set the 3D view to one of Rodeo's Renderworks styles by name, such as Realistic Exterior Fast, in one step from the View menu.
kind: how-to
area: rendering
level: beginner
time: 2 min
menu: View › Renderworks Style
keywords: renderworks, renderworks style, render style, realistic exterior, preview exterior, render look, 3D view style
related: show-model-in-realistic-materials, render-modes-which-to-use-when, render-a-picture-of-the-model
---

A Renderworks style sets the 3D view's look in one step: the render mode, the sky and sun, the light and the exposure, all at once. Use one when you want the view to look like a rendered exterior or interior without setting each part by hand.

## Steps

1. Open the 3D view with **View › 3D View**. The model in the example is two extruded blocks on a slab.

2. Choose **View › Renderworks Style**, then the style you want, such as **Realistic Exterior Fast**.

   ![The View menu with Renderworks Style open and Realistic Exterior Fast picked out](img/apply-a-renderworks-style-1.webp)

3. Wait a few seconds while the view draws. The model is lit with the sun and the sky, with shadows on the ground.

   ![The model in the Realistic Exterior Fast style, lit, with shadows on the ground](img/apply-a-renderworks-style-2.webp)

4. Open **View › Renderworks Style** again to check. The style you chose has a tick beside it.

   ![The Renderworks Style list with a tick beside Realistic Exterior Fast](img/apply-a-renderworks-style-3.webp)

## Variations

- **Realistic Exterior Final**, and the other **Final** styles, use the path tracer, which is slower to draw.
- **Realistic Exterior Night Fast** and **Realistic Exterior Night Final** show the model at night.
- **Render Style White Model** draws the model in plain white, to check its form.

## Limits

- Vectorworks does not publish its own styles' settings, so each style is Rodeo's reading of its name. Rodeo does not read a style saved in the file.
- The style stays ticked until you change one of the settings it sets, such as the sky or the render mode. Then the tick goes.
