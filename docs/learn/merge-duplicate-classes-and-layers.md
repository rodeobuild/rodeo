---
title: Merge two classes into one
summary: Merge a duplicate class into the one you keep, so every object in it moves across and the duplicate goes, in one step.
kind: how-to
area: layers-classes
level: intermediate
time: 3 min
menu: Tools › Class and Layer Mapping…
keywords: merge classes, duplicate class, combine classes, rename class, class mapping, clean up classes, layer mapping
related: set-class-line-weight-and-fill, hide-objects-that-meet-criteria
---

Drawings from different sources often end up with two classes for the same thing, such as **Wall** and **Walls**. Merge them with the Class and Layer Mapping dialog, so the objects in the duplicate move into the class you keep.

## Steps

1. Choose **Tools › Class and Layer Mapping…**. Each class in the drawing is a row, with its name under **Existing Class** and a box under **Proposed Name**.

2. In the **Wall** row, click the **Proposed Name** box and type **Walls**, the name of the class to keep. A name that is already used merges the two classes.

   ![The Class and Layer Mapping dialog with Wall proposed to become Walls](img/merge-duplicate-classes-and-layers-1.webp)

3. Click **OK**. The objects of **Wall** are now in **Walls**, and **Wall** is gone.

   ![The Classes tab of the Navigation palette, with Walls holding two objects and no Wall](img/merge-duplicate-classes-and-layers-2.webp)

## Tips

- A new name renames a class, and a blank name deletes it with the objects on it. Check each row before you click **OK**: a blank in a row you did not mean to change removes its objects.
- Tick **Delete empty classes and layers in the proposed drawing** to remove any class that holds nothing after the merge.
- **Save…** keeps the mapping as a file, and **Load…** applies one to another drawing. **Reset All** puts every row back as it was.
- To see every class and its object count before you start, open the **Classes** tab of the Navigation palette, or read [Layers and classes](../guide/layers-classes.md).
