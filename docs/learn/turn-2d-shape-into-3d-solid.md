---
title: Turn a 2D shape into a 3D solid
summary: Turn a selected 2D machine part into its 3D solid with Tools › Machine Design › Create 3D Object From 2D, using the settings the part was drawn with.
kind: how-to
area: detailing-machine
level: intermediate
time: 3 min
menu: Tools › Machine Design › Create 3D Object From 2D
tool: Spur Gear (Machine Components)
keywords: 2D to 3D, 3D from 2D, machine part solid, convert gear to 3D, extrude machine part, 3D gear from drawing
related: choose-2d-or-3d-for-machine-parts, draw-a-spur-gear, why-detailing-parts-are-plain-groups
---

A machine part drawn in 2D can be turned into its 3D solid without drawing it again. **Create 3D Object From 2D** reads the settings the part was drawn with, so the solid has the same sizes.

## Steps

1. Click the tool sets button in the top bar, choose **Machine Components**, and pick **Spur Gear**.
2. In the mode bar, choose **Front View** and click the drawing to place the gear.
3. Press <kbd>Esc</kbd> and choose the **Select** tool. Click the gear to select it, or choose **Edit › Select All** (<kbd>⌘A</kbd>).
4. Choose **Tools › Machine Design › Create 3D Object From 2D**. The status bar reports **1 3D object made**.

   ![The Machine Design submenu with Create 3D Object From 2D picked out](img/turn-2d-shape-into-3d-solid-1.webp)

5. Choose **View › 3D View**, then **View › Fit to Objects** (<kbd>⌘6</kbd>) to fill the view with the solid. The 2D gear stays where it was.

   ![The gear's 3D solid, with its teeth and hub, filling the 3D view](img/turn-2d-shape-into-3d-solid-2.webp)

## Tips

- With the gear selected, **Object Info** lists a **Rodeo Machine Part** record: the settings the solid is made from.
- The 3D solid is a new object. Delete the 2D part if you want only the solid.

## Limits

- Keyways and spokes are not modelled in 3D.
- Bevel gears have no teeth in 3D.
