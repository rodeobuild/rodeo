---
title: Type exact coordinates for each corner
summary: Step through a polygon's corners in Object Info and type the X and Y of any one of them, to the millimetre.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Window › Palettes › Object Info
keywords: vertex coordinates, corner coordinates, edit vertex, exact point, type coordinates, move a corner, polygon points
related: reshape-by-dragging-vertices, move-by-a-typed-distance
---

Use the vertex fields in **Object Info** when a corner of a polygon or polyline has to sit at an exact position, such as 2500 mm across from the origin. Dragging a corner by eye is hard to get to the millimetre, and typing it is exact.

## Steps

1. Click the polygon so that it is selected. The polygon here is an L-shape of six corners.

2. Click the **Object Info** tab in the right-hand dock. Object Info opens at the **Shape** tab, which shows **Geometry** for the selected object.

3. Under **Geometry**, click the **▶** button beside **Vertex 1 of 6** three times, until the panel reads **Vertex 4 of 6**. The corner you have stepped to is filled on the drawing. Its position is 2000 mm across (X) and 1000 mm up (Y).

   ![Object Info with Vertex 4 of 6 shown, the next-vertex button and the X field marked](img/type-exact-vertex-coordinates-1.webp)

4. Click in the **X** field, select the number, and type **2500**. Press <kbd>Tab</kbd>. The corner moves to 2500 mm across at once, and the two walls either side of it follow it.

   ![The L-shape with its inner corner moved across to 2500 mm, the walls leaning to meet it](img/type-exact-vertex-coordinates-2.webp)

## Tips

- The fields show the drawing's units. Type a number in those units.
- **◀** and **▶** step through the corners one at a time. A right-click on a corner on the drawing offers **Select Vertex in Object Info Palette**, which opens Object Info at that corner.
- A polyline's corners also have a **Type** (corner, bezier or arc) and, for an arc, a **Radius**. **Add** puts a new corner half way to the next, and **Delete** removes the one shown.
