---
title: Purge unused symbols and resources
summary: Remove symbol definitions and classes that nothing in the drawing uses, from the Purge dialog, in one undo step.
kind: how-to
area: symbols-resources
level: intermediate
time: 2 min
menu: Tools › Utilities › Purge…
keywords: purge, unused symbols, remove unused, clean up drawing, delete unused blocks, unused classes, file size
related: make-a-symbol-from-drawn-objects, edit-symbol-and-every-copy, list-every-symbol-in-the-drawing, place-a-symbol-from-resources
---

A symbol you delete from the drawing stays in the file as a definition, ready to place again. Over time a drawing collects definitions nothing uses. **Purge** removes them.

## Steps

1. Choose **Tools › Utilities › Purge…**. Here the drawing has two symbols, **Desk and chair** and **Spare lamp**. Spare lamp was made from a circle, and its one copy was then deleted, so nothing uses it.

   ![The Tools menu with Purge… picked out](img/purge-unused-symbols-and-resources-1.webp)

2. The **Purge** dialog counts what it can remove. **Unused symbol definitions (1)** is ticked, which is the **Spare lamp** definition. **Unused classes** and **Coincident duplicate objects** are off, and their counts show what they would take.

   ![The Purge dialog with Unused symbol definitions (1) ticked](img/purge-unused-symbols-and-resources-2.webp)

3. Click **Purge**. Rodeo reports **Purged 1 symbol definition.** The removal is one undo step, so <kbd>⌘Z</kbd> brings it back.

4. Click the **Resources** tab of the palette on the right. Only **Desk and chair** is left, the symbol still placed in the drawing.

   ![The Resources tab with only the Desk and chair tile left](img/purge-unused-symbols-and-resources-3.webp)

## Tips

- A symbol that is placed, even inside another symbol, is kept. Only definitions that nothing uses are counted.
- Classes are counted the same way. A class is kept if anything is in it, and a class used only inside the symbols being purged goes with them.
- Look at the counts before you click **Purge**: they are the same numbers the dialog will remove.

## Limits

- A symbol or class whose name a plug-in, worksheet or data visualization holds as text is kept, even when nothing is placed with it.
- Purge removes only the three kinds in its dialog. Other resources, such as hatches or text styles, are deleted one at a time from the Resources tab, and not while they are still in use.
