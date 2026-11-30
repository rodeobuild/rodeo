---
title: Make a single sloping roof face
summary: Turn a closed shape into one sloping roof plane at an angle you set, rising to the side you click.
kind: how-to
area: architecture
level: intermediate
time: 4 min
menu: AEC › Roof Face…
keywords: roof face, sloping roof, pitched roof, lean-to roof, monopitch, roof angle, skillion roof
related: cut-a-hole-in-a-sloping-roof, frame-a-roof-with-rafters, make-a-hipped-roof-over-walls
---

A single roof face is one plane sloping from a low edge to a high edge, such as a lean-to or a skillion roof. **AEC › Roof Face** turns a closed shape into that plane, at the slope you set.

## Steps

1. Draw the shape the roof covers with the **Rectangle** tool. This example drags from 0, 0 to 6000, 4000 mm.

2. Choose the **Select** tool, click the shape, then choose **AEC › Roof Face…**. In the dialog, **Slope by** is **Angle**, and the **Angle** is 30°. **Axis Z** is the underside's height at the axis, 2700 mm here. Leave the rest as it is.

   ![The Create Roof Face dialog with Angle and Axis Z marked](img/make-a-single-sloping-roof-face-1.webp)

3. Click **OK**. Click the start of the roof's axis, then its end. This example clicks 0, 2000 and then 6000, 2000 mm, across the shape.

4. Click the side the roof should rise to. This example clicks 3000, 3500 mm, the top edge. An arrow shows which side rises.

5. Click the roof's edge to select it. **Object Info** shows it as a Rodeo Roof Face, with its **Angle** of 30 and the **Rise** that angle makes over the run.

   ![Object Info for the roof face, with its Angle marked](img/make-a-single-sloping-roof-face-2.webp)

6. Choose the **3D** view to see the roof face as a plane.

   ![The roof face in 3D](img/make-a-single-sloping-roof-face-3.webp)

## Tips

- **Slope by** can also be **Rise over Run**, or **2nd Click Height**, where you click the height the roof reaches.
- Change the angle, rise and run, levels and cuts later in **Object Info**. The area is shown there too.
- To cut an opening in the roof, see [Cut a hole in a sloping roof](cut-a-hole-in-a-sloping-roof.md).

## Limits

- The eave is cut along each edge facing down the slope. The other edges are cut vertically.
- A roof face has no roof styles, components, dormers or skylights.
- Roof faces can't be joined to each other.
- Vectorworks sees a roof face as a plug-in drawn in plan and 3D, not as its own roof face object.
