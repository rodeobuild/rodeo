---
title: Redraw studies after the model changes
summary: After you add or change a building in the 3D model, choose Studies › Update Studies so a Shadow Plan draws the shadows of the new model.
kind: mini
area: studies
level: intermediate
time: 2 min
menu: Studies › Update Studies
keywords: update studies, redraw study, shadow plan update, study out of date, refresh study, model change shadows
related: cast-shadows-on-a-plan, map-hours-of-sun-on-the-ground, what-a-study-is
---

A study that reads the 3D model, such as a **Shadow Plan**, is drawn from the model as it is when the study is placed. When you add or change a building, choose **Studies › Update Studies** to draw every study again.

## Steps

1. Place a **Shadow Plan** of two blocks, as in [Cast a building's shadows on a plan](cast-shadows-on-a-plan.md). The shadows are drawn for the blocks as they are now.

   ![The Shadow Plan with the shadows of the two blocks drawn across the plan](img/redraw-studies-after-the-model-changes-1.webp)

2. Draw a third rectangle to the right of the blocks, and extrude it to `12000`, so it is 12 metres high.
3. Choose the **Select** tool in the top bar, then **Studies › Update Studies**. Rodeo draws the Shadow Plan again, with the shadows of the new block in it.

   ![The Shadow Plan after Update Studies, with the shadows of the third block added](img/redraw-studies-after-the-model-changes-2.webp)

## Tips

- **Update Studies** draws every study in the drawing, so one choice updates them all.
- To change a study's own settings rather than the model, select it and change its settings in **Object Info**. A change there draws the study again at once.
