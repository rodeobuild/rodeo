---
title: Walls are objects, not lines
summary: Why a wall drawn with the Wall tool keeps its thickness and height, and how a line differs from a wall.
kind: concept
area: architecture
level: beginner
time: 3 min
tool: Wall (Building Shell)
keywords: wall object, wall or line, wall thickness, wall height, plan walls, building shell
related: draw-a-wall-in-a-plan, put-a-door-in-a-wall, draw-connected-walls-round-a-room
---

A line in Rodeo is a stroke in the plan. It has a start, an end and a colour, and nothing more. A wall drawn with the **Wall** tool is an object of a building: it has a thickness, a height, a style and a length, and Rodeo keeps those in step with the plan and the 3D model.

## What it looks like

The picture shows a line and a wall drawn the same length. In plan they look alike, but the wall is a band 100 mm thick, and the line has no width.

![A line above a wall of the same length: the wall is a band and the line is a single stroke](img/walls-are-objects-not-lines-1.webp)

## What it knows

Select the wall, and **Object Info** lists what it is made of: its **Style**, its **Thickness**, its **Height** and its **Length**. A line has none of these.

![Object Info for the selected wall, with Thickness 100 mm, Height 2700 mm and Length 4000 mm](img/walls-are-objects-not-lines-2.webp)

Change the **Length** of a wall and it stretches between its start and its new end. It keeps its thickness and its height, and any doors and windows in it keep their place from the end that stays put.

![The wall longer after its Length was set to 5500 mm](img/walls-are-objects-not-lines-3.webp)

## When to use which

- Use the **Wall** tool for the walls of a building. A wall can have a door or a window cut into it, be joined to other walls, be framed, be dimensioned as an exterior wall and be shown in 3D.
- Use a **Line** for a guide, a sketch, or anything that is not part of the building's structure. A line will not cut a door or window opening.
- A room made from walls follows them. Move a wall and the room reshapes. A room drawn by its corners does not.

## Limits

- Plain walls, the ones Rodeo makes in a blank drawing, are not yet opened in Vectorworks.
- A wall's style and thickness are read only in Object Info. The Wall tool's preferences choose the style of the walls it draws.
