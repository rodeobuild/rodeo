---
title: Light and render a small room
summary: Draw a small room with walls and a table, light it with the sky and the sun, and render a picture of it.
kind: tutorial
area: rendering
level: intermediate
time: 25 min
menu: View › Render Studio
keywords: render a room, interior render, room lighting, sun light, interior picture, small room render, sky and sun
related: render-a-picture-of-the-model, show-model-in-realistic-materials, render-modes-which-to-use-when
---

You draw a small room, look at it from above in the 3D view, choose its light from the sky and the sun, and render it to a picture file. The room has no roof, so you can see inside it.

## What you will make

A room 5 m by 4 m with walls 2.7 m high, a floor and a table, lit by the sky and the sun. The picture is rendered with Fast, so it is ready in a few seconds.

![The finished render of the small room, seen from above, with the table and the sun's shadows](img/light-and-render-a-small-room-1.webp)

## What you need

- A new, empty drawing. Rodeo starts in millimetres at 1:100.
- About 25 minutes. Nothing else, and no account.

This tutorial lights the room with the sky and the sun. Rodeo's **Light** tool and **Heliodon** tool need a drawing that already holds a light or a Heliodon to copy from, so they are not used here.

## Stage 1: Draw the room

1. Choose the **Rectangle** tool, and drag four long, thin rectangles to make the walls: one along each side of a plan 5000 mm by 4000 mm, each 200 mm thick. The pictures use these sizes. To type exact sizes, see [Type exact sizes with the data bar](type-exact-sizes-with-data-bar.md).

2. Choose **Edit › Select All** (<kbd>⌘A</kbd>), then **Model › Extrude…**. Type **2700** in **Extrusion** and click **Extrude**. The four walls stand up as solids. (See [Extrude a shape to a height](extrude-a-shape-to-a-height.md).)

3. Choose the **Rectangle** tool again and drag a rectangle over the whole room, 5000 mm by 4000 mm, for the floor. Choose **Model › Extrude…**, type **100** and click **Extrude**.

4. Choose the **Rectangle** tool and drag a rectangle inside the room for the table, about 2000 mm by 1000 mm. Choose **Model › Extrude…**, type **750**, and click **Extrude**.

## Stage 2: Look at the room from above

A room with no roof is hard to see from the side: the front wall hides the inside. Look at it from above.

1. Choose **View › 3D View**, then **View › Standard Views › Top**.

   ![The room from above in the 3D view, shaded](img/light-and-render-a-small-room-2.webp)

## Stage 3: Show it in light

1. Choose **View › Rendering › Realistic**. The room is drawn with the sun and the sky, and the walls cast soft shadows on the floor and on the table.

   ![The room in Realistic mode, with the sun's shadows of the walls on the floor](img/light-and-render-a-small-room-3.webp)

## Stage 4: Choose the light

The light comes from the scene. Choose **View › Render Studio** and look at the **Scene** tab of the palette on the right. Its **Presets** set the sky, the sun and the fog together.

1. Click **Clear day**. The sky turns blue, and the sun is set to 15:00 on 21 June.

   ![The Scene tab with the Clear day preset chosen](img/light-and-render-a-small-room-4.webp)

2. Under **Sun**, the **Date** and the **Solar time** set where the sun is, and so where the shadows fall. **Softness** sets how soft the shadow edges are. Under **Sky**, **Intensity** sets how bright the sky is.

## Stage 5: Set the picture and render it

1. Choose the **Output** tab. Under **Size**, choose **Custom**, then type **900** in **Width** and **600** in **Height**. Under **Engine**, choose **Fast**.

   ![The Output tab with Custom, 900 by 600 and Fast chosen](img/light-and-render-a-small-room-5.webp)


2. Click **Render**. The picture opens in the viewer when it is finished. Click **Save** to keep it as a file.

## What to try next

- Choose another preset, such as **Overcast**, and render again to compare the light.
- Choose **Photoreal** for the engine. It traces light as it really falls, and takes longer. Its **Quality** sets how many samples it takes.
- Move the sun with the **Solar time** and the **Date**, and render again.

## Limits

- Lights you place yourself need a drawing that already has one (see above), so this room is lit by the sky and the sun only.
- The room has no roof, no windows and no doors. Sun comes in over the walls from above.
