---
title: Stories and layer elevations
summary: What a story is, how a design layer belongs to one, and what its elevation and the number beside it in the Stories list mean.
kind: concept
area: layers-classes
level: intermediate
time: 3 min
menu: Window › Palettes › Stories
keywords: stories, storey, floor level, levels, elevation, layer elevation, storey height, multi-storey, building floors
related: draw-a-building-mass-with-a-roof, cast-shadows-on-a-plan
---

A building has floors, and Rodeo calls each one a story. A story has a name, a suffix and an elevation, the height of its floor. A design layer can be put on a story, so a drawing of the first floor sits at the first floor's height. You need stories when a drawing has more than one floor. A one-storey plan can stay with no story at all.

## What the Stories list shows

The **Stories** tab of the Navigation palette lists the stories, the top one first. Under each story is its suffix and elevation, then the design layers on it. The **Layers** and **Classes** tabs sit beside it.

![The Stories list with First at 3000 mm above Ground at 0 mm, and Design Layer-1 on First](img/stories-and-layer-elevations-2.webp)

The number beside a layer in that list is its elevation **relative to its story**. In the picture, **Design Layer-1** shows **-3000 mm**: its own elevation is 0, and the story **First** is at 3000 mm, so the layer is 3000 mm below that story.

## Putting a layer on a story

Stories and their layers are changed in the Organization dialog. Open it with **Tools › Organization…**, choose the **Design Layers** tab, and pick a story from the **Story** column for each layer.

![The Organization dialog with Design Layer-1 set to the story First](img/stories-and-layer-elevations-1.webp)

Click **OK** to make the change. Nothing changes until you click **OK**, and it is one undo step.

## Layer elevation and story elevation

Two numbers set the height of what you draw:

- A **story's elevation** is the height of its floor. Changing it moves the story's design layers with it.
- A **layer's elevation** is its own height, shown in the **Elevation (mm)** column. What you draw on a layer goes at its height above the layer plus that layer's elevation.

## Tips

- Put each floor on its own design layer, and each layer on its own story, so one floor can be seen or greyed without the others.
- Use the Organization dialog to read every layer's story and elevation together; the Stories list is easier to scan when you have many floors.
- To split a story into levels, such as a finished floor and a slab top, use **Edit…** on the story. The levels are kept with the story.

