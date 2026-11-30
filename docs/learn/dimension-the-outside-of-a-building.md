---
title: Dimension the outside of a building
summary: Dimension all four sides of a building's walls in one step, with its overall size, the chains set out from the building.
kind: how-to
area: architecture
level: beginner
time: 3 min
menu: AEC › Dimension Exterior Walls…
tool: Wall (Building Shell)
keywords: dimension walls, exterior dimensions, building dimensions, overall size, outside dimensions, dimension chain, plan dimensions
related: draw-connected-walls-round-a-room, find-a-rooms-area-and-perimeter, draw-a-wall-in-a-plan
---

**AEC › Dimension Exterior Walls…** puts dimensions round the outside of a building in one step, on all four sides, so you do not dimension each wall by hand. The pictures use a building of walls 6000 mm by 4000 mm, drawn as in [Draw connected walls round a room](draw-connected-walls-round-a-room.md).

## Steps

1. Draw the walls of the building. The walls must be on the layer you will dimension, and they must close the building.

2. Choose **AEC › Dimension Exterior Walls…**. The dialog opens with the layer the walls are on as its **Source Layer**.

   ![The Dimension Exterior Walls dialog, with Dimension to and the Walls offset marked](img/dimension-the-outside-of-a-building-1.webp)

3. Under **Dimension to**, choose **Outer Sides** to measure to the outside faces of the walls, or **Centrelines** to measure to their middles.

4. Set the offsets under **Offsets from Building**: how far from the building each chain is drawn. **Openings** is the nearest chain, then **Walls**, then **Overall**. The defaults are 1000 mm, 2000 mm and 3000 mm.

5. Click **OK**. Dimensions are drawn on all four sides in one undo step.

   ![The building dimensioned on all four sides, 6100 mm across and 4100 mm high, with the chains set out from its walls](img/dimension-the-outside-of-a-building-2.webp)

   The building in the picture is 6000 mm by 4000 mm between the walls' centre lines, so the outside faces, 100 mm thick walls, measure 6100 mm by 4100 mm.

## Tips

- A span shorter than **Smaller than** (20 mm by default) is drawn in red, so a wall that is slightly out of line stands out. **Small ones** sets this; the default is **Draw in red**.
- Each floor's walls are on their own layer, so dimension each floor on its own, with its layer as the **Source Layer**.

## Limits

- The command takes the walls on the **Source Layer** only. A building whose walls are on several layers is dimensioned once for each layer.
