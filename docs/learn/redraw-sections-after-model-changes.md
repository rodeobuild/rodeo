---
title: Redraw sections after the model changes
summary: Change the 3D model, then draw a section viewport on the sheet again so that it shows the change.
kind: how-to
area: sheets-publishing
level: intermediate
time: 5 min
menu: View › Update Selected Viewports
keywords: update viewport, redraw section, refresh section, out of date section, update all viewports, model changed, section drawing update
related: cut-section-through-3d-model, draw-floor-plan-cut-through-model, draw-walls-of-room-as-elevations, put-plan-viewport-on-sheet
---

A section, elevation or horizontal section viewport is drawn from the model as it is when you make it. When you change the model afterwards, the viewport on the sheet still shows the old drawing until you draw it again. Use **Update Selected Viewports** to bring it up to date.

## Steps

1. Make a section viewport as in [Cut a section through a 3D model onto a sheet](cut-section-through-3d-model.md). This one has three blocks, the line runs through two of them, and the viewport is at **Scale 1:50**.

   ![The section on the sheet layer before the model changes: two blocks, yellow and red, with a gap between them](img/redraw-sections-after-model-changes-1.webp)

2. Change the model. Choose the design layer in the **Layers** list of the **Navigation** palette, then choose **Rectangle** from the top bar and drag a new rectangle in the gap between the two blocks. Choose **Model › Extrude…**, type `3000` under **Extrusion**, and click **Extrude**. The model now has a third block, but the sheet still shows the old section.

3. Click **Select** in the top bar. Choose **Window › Palettes › Sheet Layers**, and click **Sheet-1** in its list to make the sheet layer the active one.

4. Click the section's drawing on the sheet to select the viewport.

5. Choose **View › Update Selected Viewports**.

   ![The View menu with Update Selected Viewports picked out](img/redraw-sections-after-model-changes-2.webp)

6. Rodeo cuts the model again through the same line, at the same scale. The new drawing takes the old one's place, and the viewport's box grows to fit it. The third block now shows in the section.

   ![The section after the update, with the new grey block between the yellow and red blocks](img/redraw-sections-after-model-changes-3.webp)

## Tips

- **View › Update All Viewports** redraws every section, elevation and horizontal section viewport on every sheet layer at once. It is the quickest choice after a large change.

## Limits

- Plan viewports already draw live, so they do not need updating. Viewports made from Vectorworks files show the drawing saved in the file.
- Out-of-date viewports are not marked. Check them yourself after a change.
- Nothing updates on its own before you print or export.
- Nothing Rodeo writes here has been opened in Vectorworks.
