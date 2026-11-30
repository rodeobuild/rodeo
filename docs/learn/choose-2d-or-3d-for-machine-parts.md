---
title: 2D symbols or 3D solids for machine parts
summary: Choose between a 2D symbol of a machine part, drawn as lines on the drawing, and its 3D solid, which shows in the 3D view and can be cut from a model.
kind: concept
area: detailing-machine
level: beginner
time: 3 min
menu: Tools › Machine Design
keywords: 2D or 3D, machine part, symbol, solid, 3D solid, gear 3D, fastener 3D, machine components
related: draw-a-spur-gear, holes-in-drawings-and-in-solids, cut-a-bolt-hole-through-a-solid
---

Most machine parts in Rodeo come in two forms: a 2D symbol, drawn as lines on the drawing, and a 3D solid, sized the same way. Pick the one that matches what the drawing needs to show.

Both come from the **Machine Components** tool set, as the menu shows.

![The Machine Components menu, with Spur Gear and Spur Gear - 3D marked](img/choose-2d-or-3d-for-machine-parts-1.webp)

## The 2D symbol

The plain tool, such as **Spur Gear** or **Pulley**, draws the part as lines in the plan, front or side view you choose in the mode bar. It is part of the drawing sheet, like any other line. It has no height, so it does not appear in the 3D view. A drawing with only 2D symbols shows nothing in 3D.

## The 3D solid

The tool with **- 3D** after its name, such as **Spur Gear - 3D**, draws a solid with the same sizes. It is placed with its top view for plan, so it reads on a plan beside the 2D drawing. Solids show in the 3D view, and a spur gear or sprocket has real teeth. A solid can also be cut from a model with **Model › Subtract Solids**, which is how a drilled hole goes through a plate.

## Which to use

- Use the 2D symbol for a drawing sheet, a detail or a section that is printed flat.
- Use the 3D solid when the part needs to be seen in 3D, rendered, or cut from a model.
- The two are separate objects. Placing one does not place the other, and each tool keeps its own preferences.

## Tips

- Machine Design's **Create 3D Object From 2D** (in **Tools › Machine Design**) makes the 3D version of selected 2D parts.
- For how the 2D symbols are made up of plain grouped objects, see the [Detailing, machine parts and fasteners](../guide/detailing-machine.md) guide.

## Limits

- The 3D solids leave out some detail: bevel gears have no teeth, and keyways and spokes are not modelled.
