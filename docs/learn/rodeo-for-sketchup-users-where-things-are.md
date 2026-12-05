---
title: Rodeo for SketchUp users: where everything is
summary: Which SketchUp files Rodeo opens and writes, what View › Work Like › SketchUp changes, and where the tools, tray panels and keys you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › SketchUp
keywords: sketchup, skp, work like sketchup, sketchup layout, default tray, entity info, push pull, coming from sketchup
related: work-like-an-app-you-know, bring-a-sketchup-model-into-rodeo, push-a-shape-into-solid-sketchup-way, switch-rodeo-to-the-sketchup-layout
---

If you know SketchUp, you can open your models in Rodeo and work in a layout that looks like SketchUp's, with one 3D view and the keys you already use. This page says which files Rodeo reads and writes, what the SketchUp look changes, and where the tools and panels are. The commands are Rodeo's own, so each one has its Rodeo name.

## Files

Rodeo opens a SketchUp model with **File › Import › Import SketchUp…**, or by dropping a `.skp` file on the window. It reads models saved by SketchUp 6 to SketchUp 2025, and brings them in as 3D meshes. You do not need to export anything from SketchUp first. Components come in as symbols, groups stay groups, and each tag becomes a class.

Rodeo writes a SketchUp file with **File › Export › Export SketchUp…**. It writes the 3D model of the visible design layers as a `.skp` file in the format SketchUp used from 2013 to 2020. Its classes become tags, and its symbols become components.

For COLLADA files (`.dae` or `.kmz`), use **File › Import › Import Collada (SketchUp)…** and **File › Export › Export Collada (SketchUp)**.

## The SketchUp look

Choose **View › Work Like › SketchUp**. The menu bar takes SketchUp's menus in SketchUp's order: File, Edit, View, Camera, Draw, Tools, Window, Extensions and Help. Under it runs the Getting Started toolbar, and down the left is the Large Tool Set. On the right, the **Default Tray** holds **Entity Info** with **Materials** under it. The rest of the tray has **Components**, **Tags**, **Shadows** and **Scenes**, each folding open and shut from its title. The status row has the **Measurements** box at its right.

![The View menu's Work Like list, with SketchUp picked out](img/rodeo-for-sketchup-users-where-things-are-1.webp)

![The SketchUp look with a few coloured blocks standing on the ground](img/rodeo-for-sketchup-users-where-things-are-2.webp)

![The Default Tray, with Entity Info and Materials](img/rodeo-for-sketchup-users-where-things-are-3.webp)

The drawing is one 3D view in perspective, with a blue sky and a grey ground. Tools draw on the ground, and the keys are SketchUp's: press <kbd>L</kbd> for Line, <kbd>R</kbd> for Rectangle, <kbd>C</kbd> for Circle, <kbd>A</kbd> for Arc, then <kbd>P</kbd> to Push/Pull a shape into a solid. <kbd>3</kbd> goes to the plan and back. To go back to Rodeo's own layout, choose **View › Work Like › Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In SketchUp you… | In Rodeo… |
| --- | --- |
| Draw a line (`L`) | **Line** tool (Basic) |
| Draw a rectangle (`R`) | **Rectangle** tool (Basic) |
| Push/Pull a face (`P`) | **Push/Pull** tool (3D Modeling) |
| Move (`M`) | **Move by Points** tool (Basic) |
| Scale | **Modify › Scale Objects…** |
| Measure with the Tape Measure (`T`) | **Tape Measure** tool (Dims/Notes) |
| Zoom Extents (`Shift+Z`) | **View › Fit to Window** |
| Open Entity Info | **Window › Palettes › Object Info** |
| Open Components | **Window › Palettes › Resource Manager** |
| Make a component | **Modify › Create Symbol…** |
| Open Tags | **Window › Palettes › Classes** |
| Open Scenes | **Window › Palettes › Saved Views** |

## What is different or missing

- This look draws no grid and no view cube.
- SketchUp's pin, which slides the tray away, is left out. Rodeo's side panels do not slide away.
- On import, hidden geometry, text, dimensions, section planes and scenes are left out, and Rodeo says what it left out. A model of up to 250,000 faces comes in at once.
- On export, lights, text, dimensions and 2D objects are left out.
- Tools draw on the ground of the active design layer. A 2D object shows in the 3D view as a line on its layer's plane.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
