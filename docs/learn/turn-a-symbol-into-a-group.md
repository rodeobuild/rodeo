---
title: Turn a symbol into a group of its contents
summary: Break a symbol into a plain group of the objects it holds, so each can be edited on its own without changing the symbol's other copies.
kind: how-to
area: editing
level: intermediate
time: 2 min
menu: Modify › Convert › Convert to Group
keywords: symbol to group, ungroup symbol, break symbol, edit symbol copy, convert to group, explode symbol
related: groups-symbols-and-classes, edit-symbol-and-every-copy, group-objects-together
---

A symbol is one object that stands for a set of drawn objects, and every copy of it changes together. **Convert to Group** turns one symbol into a plain group of the objects it holds, placed and turned as the symbol was. The group is no longer linked to the symbol, so you can change it on its own.

## Steps

1. Select the objects you want to turn into a symbol, here a rectangle and a second one below it. Choose **Modify › Create Symbol…**, type a name in **Name**, such as **Pair**, and click **Create**. The two rectangles become one symbol.

2. Click the symbol. **Object Info** reads **Symbol**, with **Definition** set to its name.

   ![The Object Info palette for the symbol, reading Symbol with Definition Pair](img/turn-a-symbol-into-a-group-1.webp)

3. Choose **Modify › Convert › Convert to Group**, or press <kbd>⌘K</kbd>. The symbol is replaced by a group of the same two rectangles, in the same place.

4. Click the group. **Object Info** now reads **Group**, and the **Replace with** setting for a symbol has gone.

   ![The Object Info palette for the group, reading Group](img/turn-a-symbol-into-a-group-2.webp)

## Tips

- Only the symbol you convert changes. Its other copies, if there are any, stay symbols.
- A group keeps its own copy of the objects. Change one of them with [Edit an object inside a group](edit-an-object-inside-a-group.md).
- To change every copy of a symbol at once instead, use [Edit a symbol and every copy](edit-symbol-and-every-copy.md).
