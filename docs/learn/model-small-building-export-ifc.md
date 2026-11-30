---
title: Model a small building and export it as IFC
summary: Draw the walls of a small building with a door and a window, check a wall's height in Object Info, look at it in 3D, and export it as an IFC file.
kind: how-to
area: architecture
level: intermediate
time: 10 min
menu: File › Export › Export IFC…
tool: Wall (Building Shell)
keywords: export IFC, IFC4, BIM export, building model IFC, ArchiCAD IFC, Revit IFC, export building to BIM
related: model-a-small-house-to-its-roof, walls-are-objects-not-lines
---

IFC is a file format for building models. You draw a small building in Rodeo, put a door and a window in its walls, check a wall, look at the building in 3D, and export it as an IFC file.

## What you need

A blank drawing, from the start screen or **File › New**. The building is 8000 mm by 5000 mm, and its walls are 2700 mm high, the height Rodeo gives a new wall.

## Steps

1. Click the tool sets button in the top bar, and choose **Building Shell › Wall**. Click the bottom-left corner of the building, then the bottom-right, top-right and top-left corners, and click the bottom-left corner again to close the four walls. Press <kbd>Esc</kbd>. Then choose the **Door** tool and click the middle of the bottom wall, and the **Window** tool and click the right wall, and press <kbd>Esc</kbd>.

   ![The plan of four walls drawn as a rectangle, 8000 mm by 5000 mm](img/model-small-building-export-ifc-1.webp)

2. Click **Select** in the top bar, then click the bottom wall of the plan. **Object Info** on the right shows **Wall**, with **Height** 2700 mm and **Length** 8000 mm.

   ![Object Info for a wall, with Height 2700 mm and Length 8000 mm](img/model-small-building-export-ifc-2.webp)

3. Choose **View › 3D View**. Wait a moment for the walls to be drawn. You see the four walls as a box.

   ![The four walls seen in the 3D view](img/model-small-building-export-ifc-3.webp)

4. Choose **View › Standard Views › Top/Plan** to go back to the plan. Then choose **File › Export › Export IFC…**.

   ![The File menu open at Export IFC, under Export](img/model-small-building-export-ifc-4.webp)

5. Your browser saves an IFC file of the building. It holds four walls, one door and one window. It was not opened in another program for this tutorial.

## What the file holds

- Each design layer becomes a storey, placed at the layer's elevation. This drawing has one, **Design Layer-1**, at 0 mm.
- Each wall is written as an IFC wall, with its triangles in millimetres, in its storey.
- The door is written as an IFC door and the window as an IFC window, each with its width and height, in the storey of its wall. Each also has an opening in the wall that it fills.
- Each object's records are written as IFC property sets.

## Limits

- A door or window is written with its faces in place and only its insertion point as its placement, and its opening has no shape of its own, because the wall's faces already have the hole in them.
- Materials are not carried over, so the walls carry none.
- The export writes IFC4 only.
