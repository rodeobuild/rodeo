---
title: How detailing and machine parts are drawn in Rodeo
summary: Learn why a detailing part is a plain group of lines you can select and edit, while a machine part keeps the settings it was drawn with.
kind: concept
area: detailing-machine
level: beginner
time: 3 min
menu: Modify › Group
tool: Bolt (Detailing)
keywords: detailing part, machine part, group, plain objects, plug-in object, Rodeo Machine Part, edit group
related: draw-a-hex-bolt-from-the-side, choose-2d-or-3d-for-machine-parts, place-a-key-or-woodruff-key
---

Vectorworks draws many detailing and machine parts as plug-in objects, which keep their settings and redraw when you change them. Rodeo draws them differently, and knowing which kind you have tells you what you can do with it.

## Detailing parts are plain groups

The parts of the **Detailing** tool set, such as **Bolt**, **Break Line** and **Hole - Drilled**, are plain lines and arcs. A part is drawn as a group when you place it, so it is one object to select and move.

![A hex bolt drawn from the side and selected as one group, with a handle at each corner of its bounding box](img/why-detailing-parts-are-plain-groups-1.webp)

Click the part once to select the whole group, as with the bolt above. The status bar says **Double-click to edit the group**, and holding <kbd>⌘</kbd> while you click selects one piece inside it. **Modify › Ungroup** (<kbd>⌘U</kbd>) turns the group into its separate lines.

## Machine parts keep their settings

Machine parts, such as the spur gear and the pulley, are drawn from their **Tool preferences**. Each keeps a record of the settings it was drawn with. The **Create 3D Object From 2D** command (**Tools › Machine Design**) reads that record to make the part's 3D version.

## What this means

- To move a detailing part, select it with **Select** and drag.
- Use **Tools › Machine Design › Create 3D Object From 2D** when you want the 3D solid of a machine part you already drew.
- See [2D symbols or 3D solids for machine parts](choose-2d-or-3d-for-machine-parts.md) for when to use each.
