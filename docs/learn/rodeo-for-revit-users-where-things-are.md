---
title: Rodeo for Revit users: where everything is
summary: Which Revit files Rodeo opens and writes, what View › Work Like › Revit changes, and where the ribbon tools, palettes and shortcuts you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › Revit
keywords: revit, rvt, work like revit, revit layout, project browser, properties, ribbon, coming from revit
related: work-like-an-app-you-know, open-a-revit-project-in-rodeo, find-revit-project-browser-in-rodeo, switch-rodeo-to-the-revit-layout
---

If you know Revit, you can open a Revit project in Rodeo and work in a layout that looks like Revit's, with the ribbon across the top. This page says which files Rodeo reads and writes, what the Revit look changes, and where the tools you know are. The commands are Rodeo's own, so each has its Rodeo name.

## Files

Rodeo opens a Revit project, a `.rvt` file, with **File › Open…** or when you drop it on the window. It opens as a new drawing of the project's model, named for the project and in its units. Each level becomes a story with its own design layer at the level's height, and each Revit category becomes a class.

Rodeo does not write a Revit project. To take a model to other BIM tools, choose **File › Export › Export IFC**. It writes the model as IFC4.

A family or template (`.rfa`, `.rte` or `.rft`) does not open as a drawing. Rodeo shows what the file says about itself, such as its category, parameters and types.

## The Revit look

Choose **View › Work Like › Revit**. The ribbon runs across the top, with the tabs **File**, **Architecture**, **Structure** and so on, and the **Architecture** tab open at first. The Options Bar under it shows the tool's settings, such as **Marquee: Rectangle**. At the left are the **Properties** palette and the **Project Browser**, and the status bar at the foot says what to do next.

![The View menu's Work Like list, with Revit picked out](img/rodeo-for-revit-users-where-things-are-1.webp)

![The drawing in the Revit look, with the ribbon above and the Project Browser at the left](img/rodeo-for-revit-users-where-things-are-2.webp)

![The Architecture tab of the ribbon](img/rodeo-for-revit-users-where-things-are-3.webp)

The look uses Revit's words: Object Info is **Properties**, Navigation is the **Project Browser**. Its two-letter shortcuts are Revit's, so **WA** places a wall and **PN** pins an object. To go back to Rodeo's own layout, click the **File** tab, choose **Work Like**, then **Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In Revit you… | In Rodeo… |
| --- | --- |
| Place a wall (`WA`) | **Wall** tool (Building Shell) |
| Place a door (`DR`) | **Door** tool (Building Shell) |
| Place a window (`WN`) | **Window** tool (Building Shell) |
| Place a room (`RM`) | **Space** tool (Space Planning) |
| Place a component (`CM`) | **Symbol Insertion** tool (Insertion) |
| Show the Properties palette (`PP`) | **Window › Palettes › Object Info** |
| Show the Project Browser | **Window › Palettes › Navigation** |
| Hide an element (`HH`) | **View › Hide Selected Objects** |
| Isolate an element (`HI`) | **View › Show Selected Objects Only** |
| Pin an element (`PN`) | **Modify › Lock** |
| Set Visibility/Graphics (`VV`) | **View › Object Visibility…** |
| Create a schedule | **Tools › Reports › Create Schedule…** |

## What is different or missing

- Walls come in without their layers.
- Doors and windows from a Revit project are not Rodeo door and window objects. Their openings are cut into the wall's own geometry, so stretching the wall stretches them with it.
- An element whose geometry Rodeo cannot read yet comes in as its bounding box, drawn see-through, and a note says how many. A door or window of that kind in a wall is drawn as a plain panel the size of its opening.
- Export IFC does not carry over materials or openings.
- **Modify › Lock** keeps objects locked while the drawing is open, but not in the saved file.
- A very large model can run out of browser memory. See [Importing, exporting and printing](../guide/import-export.md).

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
