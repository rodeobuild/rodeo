---
title: Rodeo for Rhino users: where everything is
summary: Which Rhino files Rodeo imports and exports, what View › Work Like › Rhino changes, and where the commands, panels and keys you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › Rhino
keywords: rhino, 3dm, work like rhino, rhino layout, command line, osnap, viewports, coming from rhino
related: work-like-an-app-you-know, bring-a-rhino-3dm-model-into-rodeo, lock-and-hide-objects-the-rhino-way, type-rhino-commands-at-the-command-line
---

If you know Rhino, you can bring your 3DM models into Rodeo and work in a layout that looks like Rhino's, with a command line, four viewports and the Properties and Layers panels. This page says which files Rodeo reads and writes, what the Rhino look changes, and where the commands and panels are. The commands are Rodeo's own, so each one has its Rodeo name.

## Files

Rodeo reads a Rhino file with **File › Import › Import Rhino 3DM…**, or by dropping a `.3dm` file on the window. Meshes come in as they are, and polysurfaces and extrusions come in through the render meshes Rhino saves with them. Blocks are expanded where they are placed. Curves, text and points come in as 2D objects in plan. Everything is grouped by Rhino layer, and each group is named after its layer path.

Rodeo writes a Rhino file with **File › Export › Export Rhino 3DM**. It writes in millimetres, with a Rhino layer for each design layer and a sublayer for each class. A drawing more than 100 m from its origin, such as an imported site, is written in metres instead. Each symbol becomes a block.

## The Rhino look

Choose **View › Work Like › Rhino**. The menu bar takes Rhino's menus, File to Help. Under it is the command line, with its **Command:** prompt. Below that are the toolbars, with tabs such as **Standard**, **Curve Tools** and **Solid Tools**, and a sidebar of tools down the left. The **OSnap** list sits under the sidebar, one check box for each snap.

![The View menu's Work Like list, with Rhino picked out](img/rodeo-for-rhino-users-where-things-are-1.webp)

![The Rhino look with four viewports and a small plan in the Top view](img/rodeo-for-rhino-users-where-things-are-2.webp)

The drawing area is four viewports. **Top** and **Perspective** sit above **Front** and **Right**, as Rhino's 4View lays them out, and a row of tabs under the views (**Perspective**, **Top**, **Front**, **Right**) makes one active. On the right, **Properties** has **Layers**, **Lights** and **Libraries** as its tabs. The status bar shows the CPlane coordinates, the units and the current layer, then **Grid Snap**, **Ortho** and **Osnap**. Planar, SmartTrack, Gumball, Record History and Filter are greyed out, because Rodeo has none of them.

Type a command at the **Command:** prompt and press Enter, as you would in Rhino: `L` for a line, `M` to move. To go back to Rodeo's own layout, click **View** in the menu bar, choose **Work Like**, then **Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In Rhino you… | In Rodeo… |
| --- | --- |
| Type `L` to draw a line | **Line** tool (Basic) |
| Draw a rectangle | **Rectangle** tool (Basic) |
| Type `M` to move | **Move by Points** tool (Basic) |
| Rotate | **Rotate** tool (Basic) |
| Trim | **Trim** tool (Basic) |
| Join curves | **Modify › Join › Join** |
| Boolean Union | **Model › Add Solids** |
| Boolean Difference | **Model › Subtract Solids** |
| Lock (`Ctrl+L`) | **Modify › Lock** |
| Hide (`Ctrl+H`) | **View › Hide Selected Objects** |
| Open the Properties panel | **Window › Palettes › Object Info** |
| Open the Layers table | **Window › Palettes › Navigation**, on its **Classes** tab |

## What is different or missing

- Rhino layers come in as groups named after their layer path, not as classes.
- A file saved with Save Small has no render meshes, so its surfaces are left out and counted. SubDs and bare surfaces are left out too.
- When Rodeo writes a file, an upright piece goes out as a closed extrusion and a flat piece as a trimmed flat surface. Other pieces are written as meshes.
- Planar, SmartTrack, Gumball, Record History and Filter are greyed out, as Rodeo has none of them.
- Rodeo's OSnap points are Rodeo's own snaps, so the list has the names Rhino uses but works the way Rodeo does.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
