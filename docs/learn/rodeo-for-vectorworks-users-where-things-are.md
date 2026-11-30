---
title: Rodeo for Vectorworks users: where everything is
summary: Which Vectorworks files Rodeo opens and saves, what View › Work Like › Vectorworks changes, and where the palettes and commands you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › Vectorworks
keywords: vectorworks, vwx, work like vectorworks, vectorworks layout, palettes, resource manager, coming from vectorworks
related: work-like-an-app-you-know, bring-a-vectorworks-file-into-rodeo, find-vectorworks-design-and-sheet-layers, find-vectorworks-resource-manager-in-rodeo
---

If you know Vectorworks, you can open your drawings in Rodeo and work in a layout that looks like Vectorworks'. This page says which files Rodeo reads and writes, what the Vectorworks look changes, and where the palettes and commands you know are. The commands themselves are Rodeo's.

## Files

Rodeo opens `.vwx` files with **File › Open…**, or when you drop one on the window. A file saved by Vectorworks 2020 or later opens as it is. **Save** writes back to the same file where the browser allows it; otherwise it downloads a copy.

A file saved by Vectorworks 2018 or 2019 opens converted to Rodeo's format, and **Save** asks where to write, so the original stays as it was. Files in the 2013, 2016 and 2017 formats convert the same way, but their images, worksheets, textures and the data attached to objects are not read. Files saved by Vectorworks 2014 and 2015 have not been tested.

## The Vectorworks look

Choose **View › Work Like › Vectorworks**. Rodeo's menus stay where they are, along the menu bar at the top. The palettes and the bars round the drawing are laid out as Vectorworks has them:

- on the left, **Tools** (the Basic tools), **Tool Sets** and **Snapping**
- on the right, **Object Info** with **Navigation** and **Attributes** as its tabs, and the **Resource Manager** below it
- above the drawing, the layer and class bar

![The View menu's Work Like list, with Vectorworks picked out](img/rodeo-for-vectorworks-users-where-things-are-1.webp)

![The drawing in the Vectorworks look, with a small plan of coloured shapes](img/rodeo-for-vectorworks-users-where-things-are-2.webp)

![The Tools, Tool Sets and Snapping palettes on the left](img/rodeo-for-vectorworks-users-where-things-are-3.webp)

To go back to Rodeo's own layout, choose **View › Work Like › Rodeo**. The choice is kept for your next visit.

## Where things are

Rodeo's names are the ones on its menus and palettes.

| In Vectorworks you… | In Rodeo… |
| --- | --- |
| Open a file | **File › Open…** |
| Undo | **Edit › Undo** |
| Group objects | **Modify › Group** |
| Draw a rectangle | **Rectangle** tool (Basic) |
| Draw a wall | **Wall** tool (Building Shell) |
| Use the Object Info palette | **Window › Palettes › Object Info** |
| Use the Navigation palette | **Window › Palettes › Navigation** |
| Use Design Layers | **Window › Palettes › Design Layers** |
| Use Sheet Layers | **Window › Palettes › Sheet Layers** |
| Open the Resource Manager | **Window › Palettes › Resource Manager** |
| Open the Tool Sets palette | **Window › Palettes › Tool Sets** |
| Open the Snapping palette | **Window › Palettes › Snapping** |

## What is different or missing

- A column and a stair are plain objects in plan, grouped together. Vectorworks makes each a plug-in object with 3D, and Rodeo does not yet.
- Where two walls meet, the wall that is met keeps its face lines across the joint. Vectorworks' cleanup there is not drawn yet.
- Nothing Rodeo writes has been opened in Vectorworks. A drawing converted to `.vwx` is built on Rodeo's blank drawing, and it has not been confirmed to open in Vectorworks. Symbols that Rodeo makes have not been opened in Vectorworks either.
- A Space that Rodeo creates has its parameters, boundary and drawing, but not the other records Vectorworks keeps on one.
- Vectorworks' own plug-ins stay as they were last drawn when you run **Tools › Utilities › Reset All Plug-Ins**.
- In files from Vectorworks 2018 and 2019, wall and slab styles are not read yet. In files from 2013 to 2017, the data attached to objects is not read.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
