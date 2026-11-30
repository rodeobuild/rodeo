---
title: Find the drawing's internal origin
summary: Bring the window back to the point 0, 0 where the drawing's coordinates start, when the drawing has gone out of view.
kind: mini
area: drawing
level: beginner
time: 1 min
menu: Tools › Origin › Locate Internal Origin
keywords: origin, 0 0, zero point, lost drawing, internal origin, find origin, coordinates
related: draw-a-rectangle, pan-and-zoom-around-a-drawing
---

Every drawing has an internal origin, the point where its coordinates are 0, 0. When a drawing has moved far from it, or you have panned away, you can bring the window back to that point in one command.

## Steps

1. Choose **Tools › Origin › Locate Internal Origin**. The menu opens on the **Origin** submenu, with the command picked out.

   ![The Tools menu open on Origin, with Locate Internal Origin marked](img/find-the-drawings-internal-origin-1.webp)

2. The window moves to the origin and zooms out until your drawing is in sight. A cross and a ring mark the origin for a few seconds.

   ![The drawing, with the origin marked by a cross and ring between the shapes](img/find-the-drawings-internal-origin-2.webp)

## Tips

- The command works on a design layer. It does nothing when a sheet layer is the active one, so make a design layer active first.
- It works in plan only. If the 3D view is showing, the command switches to the plan.
- The command does not move anything in the drawing. To move the whole drawing so its middle sits on the origin, use **Tools › Origin › Center Drawing on Internal Origin…** instead, which asks first.
