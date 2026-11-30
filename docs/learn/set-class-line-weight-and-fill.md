---
title: Set a class's line weight and fill colour
summary: Set a class's line weight and fill in its attributes, then tick From class on the objects so they draw with them.
kind: how-to
area: layers-classes
level: intermediate
time: 3 min
menu: Tools › Organization…
tool: Select
keywords: class style, class attributes, line weight, fill colour, from class, class colour, edit class, layer style
related: merge-duplicate-classes-and-layers, make-a-class-from-an-objects-look
---

A class can hold the line weight and fill that its objects draw with, so you set them once for every wall, door or label in that class. Each object then has to be told to use the class's style, because an object keeps its own attributes unless you tick **From class**.

## Steps

1. Choose **Tools › Organization…** and click the class, such as **Walls**. Click **Edit…** (or double-click the class) to open **Edit Class: Walls**.

2. Under **Line weight**, choose **0.70 mm**. Under **Fill style**, choose **Solid**. Click the **Fill colour** box and click an orange swatch.

   ![The Edit Class dialog with a 0.70 mm line weight, a Solid fill and an orange fill colour](img/set-class-line-weight-and-fill-1.webp)

3. Click **OK** in **Edit Class**, then **OK** in **Organization**. The changes apply when you click **OK** there.

4. Select the objects in the class. In the **Attributes** palette, under **From class**, tick **Weight** and **Fill**.

   ![The Attributes palette with Weight and Fill ticked under From class](img/set-class-line-weight-and-fill-2.webp)

   The selected objects now draw with the class's weight and fill: the outline is heavier and the shapes are orange.

   ![Two rectangles in the class, drawn with the class's fill and weight](img/set-class-line-weight-and-fill-3.webp)

## Tips

- The **From class** ticks are per object. Untick **Fill** to keep one object's own fill while the others follow the class.
- Ticking **Line style**, **Pen colour** or **Opacity** works the same way for those attributes.
- The class's own line weight and fill are used only by the objects that tick them. Any other object is unchanged.
