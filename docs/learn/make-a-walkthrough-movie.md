---
title: Make a walkthrough movie of a building
summary: Draw a route past a building, turn it into a camera path, check the camera's view along it, and set up a movie of the walk.
kind: tutorial
area: rendering
level: intermediate
time: 15 min
menu: Model › Create Animation › Create Walkthrough Path from Selection
tool: Polyline (Basic)
keywords: walkthrough movie, fly through, camera path, walkthrough video, animation path, building walkthrough, create movie
related: make-a-walkthrough-path-through-objects, walk-at-eye-height-in-model, render-a-picture-of-the-model, export-panorama-or-hdri
---

A walkthrough movie is a film of a camera moving through your model along a route you draw. You draw the route as a line on the plan, Rodeo turns it into a camera path, you check what the camera sees, and then you record the walk as a movie file.

This tutorial uses a small building: a slab 8 m by 6 m, with two blocks 3 m high on it. The camera follows a route 5 m outside it.

![The camera view a third of the way along the route, with the two blocks and the slab](img/make-a-walkthrough-movie-3.webp)

## What you need

- A model to walk through. Any shapes will do; this one is made with **Model › Extrude…**, a slab of 200 mm and two blocks of 3000 mm.
- A plan with room around the model for the route. The route should be some way out from the walls. Close in, the walls fill the frames.

## Steps

### Make the route

1. Choose the **Polyline** tool. Click the corners of the route: first at the bottom left, then at the bottom right, then the top right. Double-click the top left to finish the line.
2. Choose the **Select** tool and click the route, so that it is selected.
3. Choose **Model › Create Animation › Create Walkthrough Path from Selection**. The route becomes a path, with a camera wedge at its start.

   ![The route in plan, now a camera path with its wedge at the bottom left corner](img/make-a-walkthrough-movie-1.webp)

4. Look at **Object Info**, under **Parameters: Rodeo Animation Path**. **Length** is the length of the route, here 52000 mm. **Camera Height** is how high the camera stands above the layer, 1600 mm here. **Duration (seconds)** is how long the walk lasts, 37 seconds here.

   ![Object Info for the path, with Duration and Camera Height marked](img/make-a-walkthrough-movie-2.webp)

### Check the view

5. Under **Preview** in **Object Info**, click **Activate Camera View**. The 3D view looks through the camera from the start of the route.
6. Type `35` in **Time (0%–100%)** and press <kbd>Enter</kbd>. The camera moves a third of the way along the route.
7. Type `70` in **Time** and press <kbd>Enter</kbd>. The camera is now nearer the end.

   ![The camera view at 70 per cent of the way along the route](img/make-a-walkthrough-movie-4.webp)

### Record the movie

8. Under **Animation** in **Object Info**, click **Create Movie…**. The **Create Movie** dialog opens with **Duration (in seconds)** set to 37, **Frames per second** 30, **Rendering** Shaded, **Quality** High, and **Time Range** set to **Full Duration**. **Frame Size** is 1280 × 720 (HD).

   ![The Create Movie dialog with its settings](img/make-a-walkthrough-movie-5.webp)

9. Click **OK**. Rodeo renders every frame and saves the movie as an .mp4 file, or a .webm where the browser cannot make an .mp4. Making it takes time, so the walk is best checked first with **Activate Camera View**.

## Tips

- **Play** in **Object Info** runs the camera along the route in the 3D view. **Skip Backward** and **Skip Forward** go to either end.
- The camera looks ahead along the route. When the route runs beside the model, as here, it looks at the middle of the model instead, so the frames show it.
- You can also choose **Create Movie…** from the path's right-click menu.
- Set **Time Range** to **Limited Duration** and give a **Start Time** and **End Time** in seconds to record only part of the walk.
- For a still picture of the same view, see [Render a picture of the model](render-a-picture-of-the-model.md).

## Limits

- The camera rides flat at its height. It does not follow floors, stairs or ramps.
- A walkthrough path is made from a 2D line, arc, polyline or polygon.
- There is no 360° video, and no Realistic or Path Traced movies.

The full description of the path and the movie is in the [3D view and rendering guide](../guide/3d-view-rendering.md#create-animation).
