---
title: Rodeo for AutoCAD users: where everything is
summary: Which AutoCAD files Rodeo opens and writes, what View › Work Like › AutoCAD changes, and where the commands and palettes you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › AutoCAD
keywords: autocad, dwg, dxf, work like autocad, autocad layout, ribbon, command line, coming from autocad
related: work-like-an-app-you-know, bring-a-dwg-drawing-into-rodeo, find-autocad-properties-palette-in-rodeo, type-autocad-commands-at-the-command-line
---

If you know AutoCAD, you can open your DWG drawings in Rodeo and work in a layout that looks like AutoCAD's. This page says which files Rodeo reads and writes, what the AutoCAD look changes, and where the commands and palettes you know are. The commands are Rodeo's own, so each one has its Rodeo name.

## Files

Rodeo opens a DWG file with **File › Open…**, or when you drop it on the start screen. It reads every release from R13 to the 2018 format that AutoCAD still saves, so you do not need to save it as DXF first. A DWG opens as a new drawing. To bring one into the drawing you already have open, choose **File › Import › Import DWG…**, or drop the file on the window.

Rodeo also reads DXF with **File › Import › Import DXF…**. Each layer in the file becomes a class.

Rodeo does not write DWG. To take a drawing back to AutoCAD, choose **File › Export › Export DXF**. It writes R12 DXF in the drawing's own units, and AutoCAD opens that.

## The AutoCAD look

Choose **View › Work Like › AutoCAD**. The window takes on AutoCAD's dark look, with the **Home** tab of the ribbon across the top. Its panels are **Draw**, **Modify**, **Annotation**, **Layers**, **Block**, **Properties**, **Groups** and **Utilities**. The command line sits along the foot of the window, above the status bar, and it says **Type a command** when nothing runs.

![The View menu's Work Like list, with AutoCAD picked out](img/rodeo-for-autocad-users-where-things-are-1.webp)

![The drawing in the AutoCAD look, with the ribbon above and the command line below](img/rodeo-for-autocad-users-where-things-are-2.webp)

![The Home tab of the ribbon, with its Draw, Modify and Annotation panels](img/rodeo-for-autocad-users-where-things-are-3.webp)

Typing over the drawing goes to the command line. Type `L` and press Enter for a line, as you would in AutoCAD. Symbols are blocks in this look. The Model tab and a tab for each sheet layer sit beside the status bar.

To go back to Rodeo's own layout, click the red application button at the top left, choose **Work Like**, then **Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In AutoCAD you… | In Rodeo… |
| --- | --- |
| Type `L` to draw a line | **Line** tool (Basic) |
| Type `C` to draw a circle | **Circle** tool (Basic) |
| Type `REC` to draw a rectangle | **Rectangle** tool (Basic) |
| Type `M` to move | **Move by Points** tool (Basic) |
| Type `TR` to trim | **Trim** tool (Basic) |
| Type `O` to offset | **Offset** tool (Basic) |
| Type `AR` to make an array | **Edit › Duplicate Array…** |
| Type `E` to erase | **Edit › Delete** |
| Open Layer Properties (`LA`) | **Window › Palettes › Navigation**, on its **Classes** tab |
| Open the Properties palette | **Window › Palettes › Object Info** |
| Use Match Properties (`MA`) | **Eyedropper** tool (Basic) |
| Insert a block (`I`) | **Symbol Insertion** tool (Insertion) |

## What is different or missing

- Rodeo does not write DWG. Use DXF to take a drawing back to AutoCAD.
- Polar Tracking, Isometric Drafting and Object Snap Tracking are greyed out in the status bar, as Rodeo has none of them.
- A DWG's images, underlays and wipeouts are left out, and the import says how many. Objects of AutoCAD's vertical applications are left out too.
- A clip cuts lines, arcs, outlines and fills, but not 3D faces, meshes or solids. A block's text is not clipped letter by letter.
- Line types draw solid, as DWG and DXF line types do in Rodeo.
- A drawing of more than 500,000 objects, counting every copy of a block, is not read.
- DWG xrefs come in from their own files. Drop the files with the drawing, or the import asks for them, and you can leave them out with **Import Without Them**.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
