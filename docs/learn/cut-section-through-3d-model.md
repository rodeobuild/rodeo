---
title: Cut a section through a 3D model onto a sheet
summary: Draw a section line through a 3D model, then place the cut on a sheet as a section viewport at a scale you choose.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Create Section Viewport…
tool: Section-Elevation Line (Dims/Notes)
keywords: section viewport, section cut, 3D section, sheet section, cut a model, section drawing, section line, elevation on a sheet
related: draw-a-2d-section-through-a-model, redraw-sections-after-model-changes, put-plan-viewport-on-sheet, draw-floor-plan-cut-through-model
---

A section viewport is a cut through your 3D model, drawn on a sheet as a flat drawing of what the cut passes through. Use it when a plan cannot show how the building is built up: floor levels, wall heights, what sits above what.

## Steps

1. You need a model. This one is three rectangles on the design layer, each extruded 3000 mm high (the pictures start with them drawn). To make them, draw each with **Rectangle** from the top bar, then choose **Edit › Select All**, **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**.

2. Choose the **Section-Elevation Line** tool from the **Dims/Notes** tool set. Click the start of the line to the left of the model, click its end to the right of it, and press <kbd>Enter</kbd>. The line is drawn with a numbered bubble at each end.

3. Click **Select** in the top bar, then click the line's left end to select the line.

4. Choose **View › Create Section Viewport…**.

   ![The View menu with Create Section Viewport picked out](img/cut-section-through-3d-model-1.webp)

5. Leave **Create on Layer** on **New Sheet Layer**. Under **Look**, leave **Left of the line**. Type `50` under **Scale 1:**, and click **OK**.

   ![The Create Section Viewport dialog with Look set to Left of the line and Scale 1: set to 50](img/cut-section-through-3d-model-2.webp)

6. Rodeo makes a sheet layer and puts the section on it. Its drawing is the cut through the model along the line: the blocks the line passes through are filled in their own colours, at a fiftieth of their size. A label under it gives the viewport's name and its scale.

   ![The section on the sheet layer: two filled blocks, the cut through the model, with the label Section and Scale 1:50 below](img/cut-section-through-3d-model-3.webp)

## Tips

- Draw the line first and select it before you open the dialog. If nothing is selected, the menu asks you to select a Section-Elevation Line or a line.
- **Look** sets which side of the line the view faces. The arrows on the bubbles at each end show the side.
- A section is drawn as the model is when you make it. If you change the model, select the viewport and choose **View › Update Selected Viewports** to draw it again. Redraw sections after the model changes shows how.
- For a plan cut at one height rather than a line, see Draw a floor plan cut through a model.

## Limits

- The section is drawn as the model is then, and stays so until you update it. Nothing updates on its own before you print or export.
- A line with corners is cut straight from its first point to its last.
- There are no render modes or section styles on the viewport.
- Nothing Rodeo writes here has been opened in Vectorworks.
