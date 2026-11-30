---
title: Render a dark stage with the lights on
summary: Turn on Dark Stage to light the 3D view and a render as a stage at night, so the lights and their beams show, then render the picture.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting › Dark Stage
keywords: dark stage, night stage, lighting render, beams in 3D, stage lights render, theatre render, lights at night, haze
related: render-a-picture-of-the-model, show-light-beams-in-the-3d-view, set-up-a-lit-stage-for-rendering
---

A stage lit for a show is dark until the lights come up, and in daylight a light in a model hardly shows. **Dark Stage** lights the 3D view and the renders as a stage at night, so the lights and their beams are what you see.

The steps use the lights from [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md), hung on a lighting pipe and given a colour each.

## Steps

1. Choose **Stage › Lighting › Dark Stage**. Its row is ticked when it is on. The sun goes off, the sky goes to a blue-black, and the haze that makes beams visible is turned up.

   ![The Lighting submenu with Dark Stage picked out](img/render-a-dark-stage-with-lights-1.webp)

2. Choose **Stage › Lighting › Show Beams in 3D**. Each focused light draws its beam in the 3D view, in its colour.

3. Choose **View › 3D View**, and orbit until the rig is in view. The lights show as dark bodies on the pipe, and their beams are lit in their colours.

   ![The 3D view of a lighting pipe with its lights and their beams in blue](img/render-a-dark-stage-with-lights-2.webp)

4. Choose **View › Render Studio**. Under **Output**, choose **Custom**, type a **Width** of 900 and a **Height** of 600, and choose **Fast**. Click **Render**.

5. When the picture opens in the viewer, it is lit the same way. Click **Save** to keep it as a file.

   ![The render of the dark stage, with the beams in blue against a black background](img/render-a-dark-stage-with-lights-3.webp)

## Tips

- Dark Stage changes the 3D view and the renders together. Turn it off, with the same menu row, and the sun, sky and exposure you had before come back.
- **Fast** is quick and good for checking the beams. **Photoreal** takes longer.
- Dark Stage sets the exposure about five stops up. A light object in a daylight drawing hardly shows, so turn Dark Stage on before you judge the lights.

## Limits

- The lights' own bodies stay dark in the render. What shows is the light they throw, so set the beams' colours and focus rather than the bodies' look.
