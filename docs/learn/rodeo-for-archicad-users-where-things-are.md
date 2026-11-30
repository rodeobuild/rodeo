---
title: Rodeo for Archicad users: where everything is
summary: Which Archicad project files Rodeo opens and writes, what View › Work Like › Archicad changes, and where the Toolbox, Navigator and commands you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › Archicad
keywords: archicad, pln, work like archicad, archicad layout, toolbox, navigator, info box, coming from archicad
related: work-like-an-app-you-know, bring-an-archicad-project-into-rodeo, find-archicad-project-map-in-rodeo, pick-up-attributes-the-archicad-way
---

If you know Archicad, you can open your project in Rodeo and work in a layout that looks like Archicad's, with its Toolbox down the left, its Info Box under the menus and its Navigator on the right. This page says which files Rodeo reads and writes, what the Archicad look changes, and where the tools and palettes are. The commands are Rodeo's own, so each one has its Rodeo name.

## Files

Rodeo opens an Archicad project with **File › Open…**, or when you drop the file on the window. It reads a `.pln` project, a `.pla` archive or a `.tpl` template saved by Archicad 25 to 29. The project opens as a new drawing, named after the project. Each story becomes a story with its own design layer at the story's level, and each Archicad layer becomes a class, hidden when the layer is hidden. You do not need to export IFC from Archicad first.

Rodeo writes IFC4 with **File › Export › Export IFC**, for other BIM tools. It does not write an Archicad project.

## The Archicad look

Choose **View › Work Like › Archicad**. The menus run File, Edit, View, Design, Document, Options, Teamwork, Window and Help. The **Toolbox** is down the left, starting with **Arrow** and **Marquee**, then the **Design** and **Document** bands, which you can fold away with a click. Under the menus is the **Info Box**, which shows the current tool's settings in captioned panels, such as **Main:** and **Marquee:**. The **Navigator** sits at the top right, with **Properties** under it. Along the foot of the drawing are the zoom and scale, and the status bar says what to do next.

![The View menu's Work Like list, with Archicad picked out](img/rodeo-for-archicad-users-where-things-are-1.webp)

![The drawing in the Archicad look, with the Toolbox at the left and the Info Box above](img/rodeo-for-archicad-users-where-things-are-2.webp)

![The Navigator, listing Stories, Sections, Elevations and Schedules](img/rodeo-for-archicad-users-where-things-are-3.webp)

The look uses Archicad's words: classes are **Layers**, design layers are **Stories**, and the palette **Navigation** is the **Navigator**. The drawing has no grid. To go back to Rodeo's own layout, click **View** in the menu bar, choose **Work Like**, then **Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In Archicad you… | In Rodeo… |
| --- | --- |
| Place a wall | **Wall** tool (Building Shell) |
| Place a door | **Door** tool (Building Shell) |
| Place a window | **Window** tool (Building Shell) |
| Place a slab | **Slab** tool (Building Shell) |
| Place a stair | **Stair** tool (Building Shell) |
| Place an object | **Symbol Insertion** tool (Insertion) |
| Pick up attributes | **Eyedropper** tool (Basic) |
| Fillet two lines | **Fillet** tool (Basic) |
| Group elements | **Modify › Group** |
| Open the Navigator | **Window › Palettes › Navigation** |
| Open the story list | **Window › Palettes › Stories** |
| Open the Library | **Window › Palettes › Resource Manager** |

## What is different or missing

- Archicad keeps the shape of an object as a GDL script, which Rodeo does not run yet. Such an object comes in as what it draws.
- Shells, the 3D of stairs and railings, and cameras are not brought in. The import says how many were left out.
- The section and elevation cuts Archicad makes from the model are not brought in.
- Export IFC does not carry over materials or openings.
- The icons on the buttons are drawn for Rodeo, not copied from Archicad.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
