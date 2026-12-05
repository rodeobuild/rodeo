---
title: Rodeo for Illustrator users: where everything is
summary: How to bring Illustrator artwork into Rodeo and send it back out, what View › Work Like › Illustrator changes, and where the tools you know are.
kind: concept
area: coming-from
level: beginner
time: 5 min
menu: View › Work Like › Illustrator
keywords: illustrator, ai, pdf, work like illustrator, illustrator layout, artboards, appearance, coming from illustrator
related: work-like-an-app-you-know, use-illustrator-keys-for-tools, work-with-artboards-as-sheet-layers, switch-rodeo-to-the-illustrator-layout
---

If you know Illustrator, you can work in Rodeo in a layout that looks like Illustrator's Essentials workspace: a dark window, one column of tools down the left and the Properties palette on the right. This page says how artwork gets in and out, what the Illustrator look changes, and where the tools and palettes are. The commands are Rodeo's own, so each one has its Rodeo name.

## Files

To bring Illustrator artwork in, save it from Illustrator as a PDF, then choose **File › Import › Import PDF…** or drop the PDF on the window. The page comes in as vector objects, grouped and centred in the view, with its text as text objects. A PDF with encrypted contents is refused.

To send a drawing back, use **File › Export › Export PDF…**, **File › Export › Export SVG…** or **File › Export › Export EPSF…**. Export EPSF… writes Encapsulated PostScript for one page at the active layer's scale.

## The Illustrator look

Choose **View › Work Like › Illustrator**. The window is dark, with the menus File, Edit, Object, Type, Select, Effect, View, Window and Help across the top. The options row under them shows the current tool's settings, such as **Marquee: Rectangle**. A single column of tools runs down the left, with a small triangle at a tool's corner for the tools behind it. **Fill** and **Stroke** sit at the foot of the column.

![The View menu's Work Like list, with Illustrator picked out](img/rodeo-for-illustrator-users-where-things-are-1.webp)

![The drawing in the Illustrator look, with the artboard on a dark canvas](img/rodeo-for-illustrator-users-where-things-are-2.webp)

![The Properties palette with Layers and Libraries as tabs, and Appearance under it](img/rodeo-for-illustrator-users-where-things-are-3.webp)

On the right, **Properties** has **Layers** and **Libraries** as its tabs, and **Appearance** sits under it. The artboard is a sheet layer. The status bar at the foot shows the zoom, the view's rotation, the artboard list and the current tool.

To go back to Rodeo's own layout, click **Window** in the menu bar, choose **Work Like**, then **Rodeo**.

## Where things are

These are the names on Rodeo's menus and tools, as they show in Rodeo's own layout.

| In Illustrator you… | In Rodeo… |
| --- | --- |
| Select objects (`V`) | **Select** tool (Basic) |
| Select points (`A`) | **Reshape** tool (Basic) |
| Draw with the Pen (`P`) | **Polyline** tool (Basic), in its **Bezier** mode |
| Draw a rectangle (`M`) | **Rectangle** tool (Basic) |
| Draw an ellipse (`L`) | **Oval** tool (Basic) |
| Set type (`T`) | **Text** tool (Basic) |
| Reflect (`O`) | **Mirror** tool (Basic) |
| Group (`Ctrl+G`) | **Modify › Group** |
| Lock (`Ctrl+2`) | **Modify › Lock** |
| Open the Properties palette | **Window › Palettes › Object Info** |
| Open the Appearance panel | **Window › Palettes › Attributes** |
| Open the Artboards list | **Window › Palettes › Sheet Layers** |

## What is different or missing

- Rodeo's Eraser is its Clip tool, and Scissors and Knife are its Split tool.
- Images and drop shadows are left out of an EPSF export.
- Import PDF leaves out turned pictures, pictures in CMYK, JPEG 2000 and stencil masks, inline pictures, shadings and clipping, and says how many it left out.
- Import Metafile leaves out pictures, hatched fills and clipping, and draws dashes solid.
- Layers in the Layers tab are Rodeo's classes.

For the look in general, and the other layouts, see [Work in the layout of the app you know](work-like-an-app-you-know.md).
