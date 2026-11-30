---
title: Draw a 2D section through a 3D model
summary: Cut a 3D model along a line you draw in plan, and get the cut faces as flat 2D shapes on a new Section layer.
kind: how-to
area: 3d-modelling
level: intermediate
time: 3 min
menu: Model › Cut 2D Section
keywords: 2D section, section cut, section drawing, cut model, section line, elevation, slice model
related: make-a-2d-drawing-from-3d, cut-away-part-of-a-model, extrude-a-shape-to-a-height
---

A 2D section shows the cut faces of a model where a flat plane slices through it, as flat shapes with the heights running up the page. Rodeo draws it on a new layer called **Section**, and the model itself is not changed.

You need 3D objects first. The model in the picture is two extruded rectangles, a large block and a smaller one inside it, both extruded to 3000 mm (see [Extrude a shape to a height](extrude-a-shape-to-a-height.md)).

## Steps

1. Choose **Edit › Select All** (<kbd>⌘A</kbd>) to select the solids. **Cut 2D Section** works on the selected 3D objects, and stays greyed out until one is selected.

2. Choose **Model › Cut 2D Section**. The menu closes and the editor asks for the section line.

   ![The Model menu with Cut 2D Section picked out](img/draw-a-2d-section-through-a-model-1.webp)

3. Click the start of the section line in the plan, then click its end. The line crosses the model where you want the cut. Hold <kbd>Shift</kbd> while you click to keep the line at 15° steps.

   ![The plan with a section line drawn across both solids, and the prompt to click the side to keep](img/draw-a-2d-section-through-a-model-2.webp)

4. Click the side of the line to keep. The mode bar says **Click the side of the line to keep**. The model is cut along the line, and the cut faces are drawn as flat shapes on the **Section** layer. Each cut face keeps the fill colour of the part it came from: the large block is blue and the smaller one is orange.

   ![The cut faces on the Section layer, with the heights running up the page](img/draw-a-2d-section-through-a-model-3.webp)

To give up before step 4, press <kbd>Esc</kbd>.

## Tips

- The section keeps the heights of the model as they are. A solid 3000 mm tall is drawn 3000 mm tall in the section.
- Draw the line where you want the cut. The side you click is the part of the model that is kept.
- To cut a section through several solids at once, select them all in step 1.

## Limits

- Only the cut itself is drawn. Rodeo does not draw the rest of the model beyond the cut.
- The model stays where it was, and the whole cut is one undo step, so <kbd>⌘Z</kbd> takes the section away.
