---
title: Groups, symbols and classes: which to use
summary: What a group, a symbol and a class each do, with an example of each in the editor, and how to choose between them.
kind: concept
area: editing
level: intermediate
time: 4 min
menu: Modify › Group
keywords: group or symbol, symbol vs group, what is a class, class or group, when to use symbol, reuse objects, group objects
related: find-and-change-many-objects-at-once, select-every-object-that-matches
---

Three things in Rodeo can hold several objects, and each does a different job. A **group** keeps objects together as one. A **symbol** is one drawing you place again and again. A **class** is a label you give objects so that you can show, hide or style them together.

## Group

A group is a set of objects that you move, copy and select as one. Its contents keep their own places and attributes.

In the picture, the teal and orange circles were selected, and **Modify › Group** joined them. Click either circle now and both are selected, with one set of handles round them. Double-click the group to reach the circles inside.

![The two circles selected as one group, with one set of handles round both](img/groups-symbols-and-classes-1.webp)

## Symbol

A symbol is a drawing kept in **Resources**, which you can place many times. Each copy on the drawing is an instance. Change the symbol once and every instance changes with it.

The picture shows the three shapes turned into a symbol called **Table**, with **Modify › Create Symbol…**. The original shapes are now one instance of it, and **Table** is listed in Resources. Its tile is the picture you place.

![The Resources palette with the Table symbol, and the symbol's details in Object Info above it](img/groups-symbols-and-classes-2.webp)

## Class

A class is a name you put on objects, such as walls, dimensions or furniture. Every object is in one class, which is **None** until you change it. Hiding a class hides everything in it, and a class can set the colour and line weight its objects draw with.

The picture shows a new class called **Furniture**, made under **Navigation › Classes** with **+ Class**. The number beside each class is how many objects it holds. **None** holds the table, which has not been moved into a class yet.

![The Classes list with Furniture and None, and their counts](img/groups-symbols-and-classes-3.webp)

## Which to use

- Use a **group** when some objects belong together and should move together, such as the parts of a piece of furniture you will place once.
- Use a **symbol** when the same thing appears many times, such as a chair, a door or a sign, and you may want to change every copy later.
- Use a **class** when you want to show, hide or colour a kind of thing across the whole drawing, whether or not the objects are next to each other.

A group and a symbol can both hold the same things. A group stays as it is, while a symbol's copies all follow its one definition.
