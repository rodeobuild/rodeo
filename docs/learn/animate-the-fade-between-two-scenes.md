---
title: Animate the fade between two lighting scenes
summary: Save two lighting scenes, then open Animate Scenes to see how long the fade from one to the other takes, and set the hold at each end.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Visualization › Animate Scenes…
keywords: animate scenes, lighting fade, cue fade, scene fade, movie, lighting movie, up time, down time
related: draw-a-lighting-section-through-the-stage, check-your-lights-against-a-vendor-inventory
---

A scene keeps where each lighting device is and what level each channel is at. **Animate Scenes** takes a start scene and an end scene and works out the fade between them, so you can see the look change over time and make a movie of it. The time of the fade comes from the scenes' own up and down times.

## Steps

1. Set up the first look, with the lights where you want them and their channels at the levels you want. Choose **Stage › Visualization › Manage Scenes…**, click **Save…**, type a name such as **Open** and click **OK**.
2. Set up the second look. Choose **Stage › Lighting › Looks**, and in the Looks palette on the right click **All Off**. Choose **Stage › Visualization › Manage Scenes…** again, click **Save…**, type **Dark** and click **OK**.

   ![The Manage Scenes window with two scenes, 1 Open and 2 Dark, each with up and down times of 3 s and 2 devices](img/animate-the-fade-between-two-scenes-1.webp)

3. In the Manage Scenes window click **OK**.
4. Choose **Stage › Visualization › Animate Scenes…**. Under **Start Scene**, choose the first scene in **Scene**. Under **End Scene**, choose the second.
5. Set **Hold for** under each end in seconds. This is how long the look stays still before and after the fade.

   The window says how long the fade takes. Channels that rise take the end scene's **Up Time**, and channels that fall take its **Down Time**. Here the fade from **1 Open** to **2 Dark** takes 3 s.

   ![The Animate Scenes window with 1 Open as the start scene, 2 Dark as the end scene, holds of 2 seconds, and the line saying the fade takes 3 s](img/animate-the-fade-between-two-scenes-2.webp)

6. Click **Make Movie** to write the fade out, or **Cancel** to close the window without it.

## Tips

- The window says how long the fade takes, so check it before you make the movie.
- The up and down times of each scene are listed in **Manage Scenes…**.

## Limits

- The fade length comes from the scenes' up and down times. Rodeo does not work it out from the levels.
