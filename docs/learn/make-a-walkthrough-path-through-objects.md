---
title: Make a walkthrough path along a line
summary: Draw a polyline round a building, select it, and choose Create Walkthrough Path from Selection to make the route a camera follows.
kind: how-to
area: rendering
level: intermediate
time: 5 min
menu: Model › Create Animation › Create Walkthrough Path from Selection
tool: Polyline (Basic)
keywords: walkthrough path, camera path, animation path, fly through, route, walkthrough from line, create animation
related: walk-at-eye-height-in-model, export-panorama-or-hdri, render-a-picture-of-the-model
---

A walkthrough path is the route a camera takes through a model when you play an animation or make a movie. You can make one from a line you have drawn: the line becomes the path, and the camera stands at the line's start and looks ahead along it. Use it to plan a route round a building before you play it or make a movie.

## Steps

1. Choose the **Polyline** tool. Click each corner of the route round the building, then double-click the last corner to finish the line.

2. Choose the **Select** tool, and click the line so that it is selected. (The menu command is greyed out while nothing is selected, and in a blank drawing.)

3. Choose **Model › Create Animation › Create Walkthrough Path from Selection**. The line is now a path, shown in Object Info as **Rodeo Animation Path**, and a camera wedge marks where it starts.

   ![The drawn route as a path, with its camera wedge at the start corner, and the path selected](img/make-a-walkthrough-path-through-objects-1.webp)

4. Look at the path's **Parameters** in Object Info. **Length** is the length of the route, here 31000 mm, and **Camera Height** is 1600 mm. **Play** runs the camera along the route.

   ![The Object Info palette showing the Rodeo Animation Path and its parameters](img/make-a-walkthrough-path-through-objects-2.webp)

## Tips

- The camera stands at **Camera Height** above the layer and looks ahead along the route (or, when the route runs beside the model rather than through it, at the middle of the model), as the [3D view and rendering guide](../guide/3d-view-rendering.md#create-animation) describes.
- **Play** and **Activate Camera View** in Object Info run the camera along the route. They are described in the same guide.

## Limits

- The camera rides flat at its height. It does not follow floors or stairs.
- A walkthrough path is made from a 2D line, arc, polyline or polygon.
