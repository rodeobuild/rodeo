---
title: Extrude a profile along a path
summary: Sweep a rectangle along a polyline to make a beam that follows the path and turns its corners with mitred joins.
kind: how-to
area: 3d-modelling
level: intermediate
time: 4 min
menu: Model › Extrude Along Path…
keywords: extrude along path, sweep along path, profile along path, beam along path, pipe, moulding, rail profile, mitred corner
related: extrude-a-shape-to-a-height, cut-away-part-of-a-model, draw-a-polyline-through-points
---

Use Extrude Along Path to run a shape along a line or polyline, such as a beam round the walls of a room, a pipe or a moulding. The shape you draw is the profile, and the line is the path.

## Steps

1. Draw a polyline through three points in plan, with a right angle at the middle point: for example, across 6000 mm, then up 4000 mm. This is the path.

2. Draw a rectangle 400 mm wide and 200 mm high, with its centre on the path's first point. This is the profile. The profile is swept centred on the path, so its centre stays on the path all the way round.

3. Select both the path and the profile. Click one, then Shift-click the other.

4. Choose **Model › Extrude Along Path…**. The dialog's **Path object** shows **Polyline**, which is the path, and the rectangle is the profile.

5. Leave **Scale** on **None** and keep **Lock Profile Plane** ticked. The profile then stays upright, so its 200 mm side stands up.

   ![The Extrude Along Path dialog with Path object and Lock Profile Plane marked](img/extrude-a-profile-along-a-path-1.webp)

6. Click **OK**. Choose **View › 3D View** and then **View › Fit to Window**. The beam follows the path, and each corner is mitred.

   ![The beam along the polyline in the 3D view](img/extrude-a-profile-along-a-path-2.webp)

## Tips

- Untick **Lock Profile Plane** to let the profile turn with the path, so it may twist on a path that bends in more than one direction.
- **Uniform Scale** grows the profile evenly to the **Scale Factor** at the path's end, which tapers a beam or a pipe.

## Limits

- The result is a mesh, not an editable Extrude Along Path object. Vectorworks also offers Exponential Scale and Fix Profile, which Rodeo does not.
