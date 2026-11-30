---
title: Find where a symbol is used
summary: List every place a symbol appears in the drawing with Edit › Find Usages…, then select them all or go to one of them.
kind: how-to
area: editing
level: beginner
time: 2 min
menu: Edit › Find Usages…
keywords: find symbol, where is symbol used, symbol instances, find copies, find usages, select all instances, symbol usage
related: edit-symbol-and-every-copy, select-every-object-that-matches
---

Use **Find Usages** when you want to know where a symbol has been placed, for example before you change or delete it. It lists every copy of the symbol in the drawing, wherever it sits, and can select them all at once.

## Steps

1. Click a copy of the symbol on the drawing. The Object Info palette reads **Symbol**, with **Definition** set to the symbol's name, here **Chair**.

2. Choose **Edit › Find Usages…**. Because the selection is a symbol, the dialog asks which thing to look up. Leave **Symbol "Chair"** chosen, and click **Find**. If the selection holds more than one kind of thing, use the drop-down to pick the symbol.

3. The dialog reads **2 uses of Symbol "Chair"** and lists each one with the layer it is on. Click **Select All (2)** to select every copy. The dialog closes, and both copies are selected.

   ![The Find Usages dialog listing two uses of the Chair symbol, with Select All (2) marked 1](img/find-where-symbol-used-1.webp)

   ![Both chairs on the drawing selected, each with its handles](img/find-where-symbol-used-2.webp)

## Tips

- Click one of the rows instead of **Select All** to select only that copy and zoom to it.
- Copies inside groups and on other layers are listed too.
- Once they are selected, you can move or delete them together, or see which of them need changing.
- To change every copy of a symbol at once, edit the symbol itself. See [Edit a symbol and every copy](edit-symbol-and-every-copy.md).
