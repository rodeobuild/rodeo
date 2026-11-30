---
title: Set up classes and layers for a project
summary: Name the classes and design layers for a small project in the Organization dialog, then draw walls and furniture into them.
kind: tutorial
area: layers-classes
level: intermediate
time: 10 min
menu: Tools › Organization…
keywords: project setup, classes, layers, design layers, organization, template, floors, walls class, office standards
related: add-rename-or-hide-class-or-layer, layers-and-classes-what-goes-where, stories-and-layer-elevations, merge-duplicate-classes-and-layers
---

Before you draw a project, decide what your classes and layers are called and what each is for. A set-up like this one keeps the walls, the furniture and each floor apart, so that you can show or hide any of them later. You will make it in one dialog, then draw a small room into it.

![The Navigation palette with the layers Ground floor and Upper floor, and a room drawn on the ground floor](img/set-up-classes-and-layers-project-1.webp)

## What you will make

A ground floor, 1:100, with its walls in the class **Walls** and a bed in the class **Furniture**, and an upper floor 3000 mm above the ground. A new drawing starts with one layer, **Design Layer-1**, and one class, **None**. You will rename the layer, add the rest, and then draw.

## Steps

### Add the classes

1. Choose **Tools › Organization…** (<kbd>⇧⌘O</kbd>). The dialog opens on the **Classes** tab.

2. Click **New**. A class called **Class-1** is added. Select its name, type **Walls** and press <kbd>Tab</kbd>.

3. Click **New** again, select the new name, type **Furniture** and press <kbd>Tab</kbd>.

   ![The Organization dialog's Classes tab with Walls and Furniture added](img/set-up-classes-and-layers-project-2.webp)

### Name the floors

4. Click the **Design Layers** tab. Select the name **Design Layer-1**, type **Ground floor** and press <kbd>Tab</kbd>. Its scale stays at 100, which is 1:100.

5. Click **New**. Select the new name, type **Upper floor** and press <kbd>Tab</kbd>.

6. In the **Elevation (mm)** column of **Upper floor**, select the 0, type **3000** and press <kbd>Tab</kbd>. The layer's objects are now drawn 3000 mm above the ground.

   ![The Design Layers tab with Ground floor at 0 mm and Upper floor at 3000 mm](img/set-up-classes-and-layers-project-3.webp)

7. Click **OK**. Nothing changes until you click it, and then the whole set-up is one undo step.

### Draw the walls

8. In the Navigation palette, open the **Classes** tab. Click the round button beside **Walls**. New objects now go in the Walls class.

9. Click the **Tool sets** button in the top bar, choose **Building Shell**, then **Wall**.

10. Click the four corners of a room 5000 mm wide and 4000 mm deep, in this order: 0, 0; 5000, 0; 5000, 4000; 0, 4000. Then click 0, 0 again and press <kbd>Esc</kbd>. The readout at the bottom left of the window shows the position under the pointer in millimetres.

### Draw the furniture

11. Click the round button beside **Furniture** in the Classes tab.

12. Choose the **Rectangle** tool from the top bar. Drag from 800, 800 to 2400, 2600 (millimetres, as the readout shows them) to draw a bed, then choose the **Select** tool.

    ![The room with its walls and the bed drawn on the ground floor](img/set-up-classes-and-layers-project-5.webp)

13. Click the **Classes** tab again. Each class counts the objects in it, and the round button shows the active class, now Furniture.

    ![The Classes tab with Furniture active and Walls and None listed beneath](img/set-up-classes-and-layers-project-4.webp)

14. Click the **Layers** tab. **Ground floor** is marked as the active layer, and both floors are listed with their scales.

## Tips

- To draw on the upper floor, click its name in the Layers tab, then draw as before. Its objects are placed 3000 mm up, with the class you chose.
- To see only the walls, choose **View › Class Options › Active Only** with **Walls** active. Everything else is hidden until you turn the option off.
- The class's line and fill colours are set with **Edit…** in the Organization dialog, and apply to objects set to use the class style. This tutorial leaves them as they are.

## Limits

This tutorial does not set the class colours or the stories. The stories are on the Stories tab of the same dialog.
