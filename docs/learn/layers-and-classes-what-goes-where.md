---
title: Layers and classes: what goes where
summary: See how design layers and classes differ, and show only the active class while you draw.
kind: concept
area: layers-classes
level: beginner
time: 3 min
menu: View › Class Options › Active Only
keywords: layers, classes, design layer, class, active class, navigation palette, visibility, what is a layer
related: add-rename-or-hide-class-or-layer, set-up-classes-and-layers-project, show-only-the-active-class, show-only-the-active-layer
---

Every object in a Rodeo drawing is on one design layer and in one class. The layer says where the object is: which floor, at what scale and how high above the ground. The class says what kind of thing it is, such as a wall, a piece of furniture or a dimension, so that you can show, grey or hide all of one kind at once. An object that has no class is in **None**.

![The plan with a wall outline and two pieces of furniture, all on Design Layer-1](img/layers-and-classes-what-goes-where-1.webp)

## Layers: where an object is

A design layer has its own scale, such as 1:100, and its own elevation above the ground. A new drawing starts with one layer, **Design Layer-1**. New objects go on the active layer, which the **Layers** tab of the Navigation palette marks. Its name also shows in the bar over the drawing.

Use a layer for a separate floor, a separate level, or a part of the drawing that needs its own scale.

## Classes: what kind of thing it is

A class is a label, not a place. Objects of different classes can sit on the same layer. The **Classes** tab of the Navigation palette lists them, with the number of objects each one holds.

The class marked with the round button is the **active class**. New objects take it. To change the class of an object that is already drawn, select it and choose a class in the **Class** field of Object Info.

![The Classes tab listing Furniture, Walls and None, with the count of objects in each](img/layers-and-classes-what-goes-where-2.webp)

## Show only the active class

To look at one class by itself, choose **View › Class Options › Active Only**. Every other class is hidden, and the active class stays on screen. The **Class options** drop-down on the Classes tab holds the same choice.

![The plan with only the furniture showing, the walls hidden by Active Only](img/layers-and-classes-what-goes-where-3.webp)

Layers have the same choice under **View › Layer Options › Active Only**.

## Which to use

- Put each floor or sheet on its own layer, with its own scale.
- Put each kind of thing in its own class, such as walls, doors, furniture and dimensions. Then you can hide every dimension at once, on every floor.

## Tips

- Set the active class before you draw, with the round button beside it, so that the objects you draw are in the right class from the start.
- The class of an object and its layer are shown together in Object Info, under **Object**.
