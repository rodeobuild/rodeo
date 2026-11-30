---
title: Draw a cross-section through the ground
summary: Draw a line across a site model and make a section of its ground, with the profile, stations and elevations, on the drawing.
kind: how-to
area: site
level: intermediate
time: 5 min
menu: AEC › Terrain › Site Model Section…
tool: Line
keywords: cross section, site section, ground section, profile, existing ground, proposed ground, stations, elevations
related: draw-a-ground-section-across-a-site, make-a-ground-model-from-survey-points, existing-and-proposed-ground-in-one-model
---

A cross-section through the ground shows the surface as a profile: how high the ground is at each point along a line. Rodeo draws it from a site model and the line you draw across it, with stations along the line and the elevation at each one. This how-to makes a site model from a grid of survey points, then draws a section across its hump.

## Steps

1. Make the ground as in [Make a ground model from survey points](make-a-ground-model-from-survey-points.md), steps 1 to 5. The site model shows its contours in plan.

2. Click **Line** in the top bar. Click the drawing where the section starts, then click where it ends. Keep both ends inside the site model's contours, not on its edge. Press <kbd>Esc</kbd> to stop.

3. Choose the **Select** tool and click the line to select it. The grips at its ends show it is selected.

   ![The line selected across the contours of the site model, with a grip at each end](img/draw-a-cross-section-through-the-ground-1.webp)

   The line is a plain line. It is what the section is drawn along.

4. Choose **AEC › Terrain › Site Model Section…**.

5. In **Create Site Model Section**, leave **Create section on layer** on the layer the line is on. Set **Interval** to `2000` for a station every 2 m along the line. Leave **Vertical Magnification Factor** at `1`, so the heights are drawn to scale, and click **OK**.

   ![The Create Site Model Section dialog with Interval and Vertical Magnification Factor marked](img/draw-a-cross-section-through-the-ground-2.webp)

6. The section is drawn in the drawing, away from the site. It shows the ground as a profile in green, with a grid behind it, a station at each point along the line, and the elevation of each station written above and below the profile.

   ![The section of the ground: a profile rising to a peak and falling away, with its stations and elevations](img/draw-a-cross-section-through-the-ground-3.webp)

## Tips

- **Draw Existing Site Profile** and **Draw Proposed Site Profile** choose which ground the section shows. The existing ground is drawn in brown and the proposed in green. A site model with no edits shows the same ground in both, so the two profiles sit on top of each other.
- **Display Scale Factor** sets the scale the section is drawn at. It is 100 by default, so the section is 1:100 like the rest of the drawing.
- Change **Interval** to put stations closer together or further apart along the line.
