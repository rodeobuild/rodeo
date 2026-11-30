---
title: Symbols and plug-in objects: how they differ
summary: A symbol is one drawing placed many times, and a plug-in object is a parametric object whose settings you change in Object Info.
kind: concept
area: symbols-resources
level: intermediate
time: 4 min
menu: Modify › Create Symbol…
tool: Symbol Insertion (Insertion)
keywords: symbol, plug-in object, block, component, parametric object, resources, definition, instance, door, window
related: make-a-symbol-from-drawn-objects, edit-symbol-and-every-copy, place-a-symbol-from-resources, place-plug-in-object-from-drawing
---

Both a symbol and a plug-in object let you place the same thing more than once, but they work differently. A **symbol** is a drawing you keep once, in the Resources palette, and place as many copies as you need. A **plug-in object** is a ready-made object, such as a door, a window or a column, with settings you change in Object Info.

## Symbols: one drawing, many copies

A symbol has one **definition**, which holds the drawing, and each copy on the drawing is an **instance** that points to it. Move, rotate or mirror a copy and only that copy changes. Change the definition, and every copy changes with it.

To make a symbol, select some objects and use **Modify › Create Symbol…**. The objects become the definition, and one copy of it takes their place on the drawing. The copies are listed in the Resources palette, as a tile with its name.

![The desk and chair made into a symbol, with the Resources tile beside them](img/symbols-and-plug-in-objects-1.webp)

Select a copy and Object Info shows **Symbol**, with its **Definition** and a **Replace with** list. Choose another symbol there to swap the copy for it.

![Object Info for a copy of the symbol, showing its definition and Replace with](img/symbols-and-plug-in-objects-2.webp)

## Plug-in objects: one object, settings you change

A plug-in object is drawn by a small program, a plug-in, which keeps the object's settings as parameters. The parameters are listed in Object Info, along with any data records attached to the object. A change to a parameter redraws the object.

Plug-in objects are placed from a drawing that already holds them: the **Plug-in Insertion** tool places a copy of an object of any kind the drawing has on its design layers, and the copy keeps that object's class and settings. A blank drawing has no plug-in objects to copy, so you cannot start one there.

## Which to use

- Use a **symbol** for a drawing you repeat, such as a chair, a tree or a title block with a fixed picture, and want to change everywhere at once.
- Use a **plug-in object** for something with settings, such as a door with a width and a swing, that you adjust one copy at a time.

## Tips

- Edit the definition with **Modify › Edit Symbol** to change every copy at once. See Edit a symbol and every copy of it.
- Resources also holds hatches, textures and text styles. They are listed in the same palette.

## Limits

A plug-in object copied with the Plug-in Insertion tool keeps the drawing of the object it was copied from, because Rodeo cannot redraw a plug-in from its parameters.
