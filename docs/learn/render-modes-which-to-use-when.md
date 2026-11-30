---
title: Render modes: which to use and when
summary: Choose how the 3D view draws a model, from wireframe lines to a realistic picture with light and shadow, and when each one helps.
kind: concept
area: rendering
level: beginner
time: 3 min
menu: View › Rendering
keywords: render mode, shaded, realistic, wireframe, hidden line, sketch, rendering, 3D view display
related: show-model-in-realistic-materials, render-a-picture-of-the-model, light-and-render-a-small-room
---

A render mode is the way the 3D view draws your model. The model does not change: a wireframe shows only its edges, and a realistic mode shows light and shadow. Pick the mode that shows what you need to see now.

The pictures show the same model in Shaded and in Realistic. It has a flat slab, a blue block and a red block, each extruded from a shape (see [Extrude a shape to a height](extrude-a-shape-to-a-height.md)).

## The modes

Choose **View › Rendering**, or the **Render mode** pop-up in the top bar. The 3D view must be on screen: the modes are greyed out in the plan.

1. Choose **View › 3D View**, then **View › Rendering** and look at the list.

   ![The Rendering submenu, with Shaded and Realistic picked out](img/render-modes-which-to-use-when-1.webp)

2. For a quick look at the shapes and their colours, choose **Shaded**. The faces take their fill colour, and the edges are drawn as thin lines.

   ![The model in Shaded mode, with the blue and red blocks and the yellow slab in flat colour](img/render-modes-which-to-use-when-2.webp)

3. For a picture with light and shadow, choose **Realistic**. It takes a few seconds to draw. The model is lit by the sun and the sky, with soft shadows.

   ![The same model in Realistic mode, with soft shadows on the ground](img/render-modes-which-to-use-when-3.webp)

## Which to use when

- **Wireframe** shows every edge and nothing else. Use it to check that the solids sit where you put them.
- **Hidden Line** and **Dashed Hidden Line** draw the edges you can see, and hide the rest or show them dashed. Use them to check an outline before printing.
- **Sketch** draws hidden line as two pencil strokes per edge, for a drawing that looks hand made.
- **Shaded** is the fastest way to see the form in colour. Use it while you model.
- **Textured** is Shaded with textures always on.
- **Realistic** lights the model with the sun and the sky, and casts soft shadows. Use it to check light, and for a picture to show someone.
- **Path Traced** follows light as it bounces between surfaces. It is slower than Realistic, and shows more of how light reaches a room.

## Tips

- Realistic and Path Traced take longer to draw than Shaded. For a quick look while you work, go back to Shaded.
- A selected object is drawn highlighted in every mode, except Wireframe. In Realistic it shows only its edges.
- Saving the 3D view on a design layer keeps its render mode, so the layer opens in that mode.

## Limits

- The render modes change only how the 3D view draws the model. To make a picture file, use **Render** (see [Render a picture of the model](render-a-picture-of-the-model.md)).
