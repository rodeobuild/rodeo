---
title: Make a plant schedule
summary: Count the plants in a drawing into a plant schedule, with each plant's ID, spread and quantity, from Tools › Reports.
kind: how-to
area: site
level: beginner
time: 3 min
menu: Tools › Reports › Plant Schedule
tool: Plant (Site Planning)
keywords: plant schedule, plant list, plant count, planting schedule, plant quantities, plant ID, landscape schedule
related: plan-a-garden-with-a-plant-schedule, place-tree-or-shrub-on-plan, draw-an-outline-round-a-massed-planting
---

A plant schedule counts the plants in a drawing: one row for each kind, with its ID, its spread and how many there are. Rodeo makes it from the plants on the drawing, as a worksheet you can read or print.

## Steps

1. Place a few plants with the **Plant** tool, as in [Place a tree or shrub on a plan](place-tree-or-shrub-on-plan.md). The pictures use three shrubs with a spread of 1200 mm and one tree with a spread of 4000 mm. Set the spread in the **Tool preferences** button at the end of the mode bar.

2. Choose **Select** in the top bar. Drag a box round the tree, starting on empty drawing, so the box takes in its whole canopy.

3. **Object Info** now shows **Parameters: Rodeo Plant**, in three groups: **Plant**, **Size** and **Display**. Click **Plant ID** in the first, type `T1` and press <kbd>Enter</kbd>.

   ![Object Info for the tree with Plant ID T1](img/make-a-plant-schedule-1.webp)

4. Choose **Tools › Reports › Plant Schedule**. The worksheet opens with a row for each kind: the three shrubs at 1200 mm, counted as 3, and the tree as **T1**, counted as 1.

   ![The plant schedule with a row of three plants at 1200 mm and a row for T1 at 4000 mm](img/make-a-plant-schedule-2.webp)

5. Click **Done**.

## Tips

- Plants with the same **Plant ID** or **Latin Name** are counted in one row. Plants with neither are counted together when they share a common name, spread and height.
- In a blank drawing **Tools › Reports › Plant Schedule** is greyed out. Place a plant first.

## Limits

- The schedule is a worksheet made at that moment. It does not follow later changes to the plants: choose **Tools › Reports › Plant Schedule** again to make a new one.
- The **Size** column is empty for plants the Plant tool placed. Plants from a Vectorworks Landmark file fill it from their scheduled size, and Laubwerk plants are counted by botanical name, as the guide's [Site and landscape](../guide/site.md) page says.
