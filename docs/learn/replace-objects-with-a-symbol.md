---
title: Replace objects with a symbol
summary: Select drawn objects that stand for a piece of furniture and turn each one into a copy of a symbol, in its own place.
kind: how-to
area: symbols-resources
level: intermediate
time: 3 min
menu: Modify › Convert › Replace with Symbol…
keywords: replace with symbol, swap for block, convert to symbol, replace shapes with block, instance, placeholder, furniture
related: make-a-symbol-from-drawn-objects, place-a-symbol-from-resources, swap-one-symbol-for-another, edit-symbol-and-every-copy
---

You may draw a plan with plain rectangles as placeholders, then find that you want the real symbol in their place. **Replace with Symbol…** swaps each selected object for a copy of a symbol, so the plan gets the symbol without you placing it by hand.

Here the drawing has a **Round table** symbol and three rectangles where tables should go.

## Steps

1. Select the three rectangles. Choose the **Select** tool, then drag a box round them.

2. Choose **Modify › Convert › Replace with Symbol…**.

   ![The Convert submenu with Replace with Symbol… picked out](img/replace-objects-with-a-symbol-1.webp)

3. In **Choose a Symbol**, pick **Round table** in **Symbol**. Leave **Retain the objects' records** ticked to keep any data records the rectangles had, and **Add the symbol definition's records** ticked to give the new copies the symbol's own records.

   ![The Choose a Symbol dialog with Round table picked](img/replace-objects-with-a-symbol-2.webp)

4. Click **OK**. Rodeo asks **Replace all 3 selected objects with the symbol?**

   ![The confirmation asking to replace all 3 selected objects](img/replace-objects-with-a-symbol-3.webp)

5. Click **Replace**. Each rectangle is gone, and a copy of the symbol stands in its place, centred on the rectangle. The copies take the rectangle's layer and class.

   ![The three rectangles replaced by round tables](img/replace-objects-with-a-symbol-4.webp)

## Tips

- The replacement is one undo step. Press <kbd>⌘Z</kbd> to bring the rectangles back.
- Replace needs a symbol in the drawing to choose from. Make one first with [Make a symbol from drawn objects](make-a-symbol-from-drawn-objects.md).
