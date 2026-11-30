---
title: Select every object like the one you picked
summary: Select every object with the same colour, class or type as one you click, by ticking what must match in Select Similar Preferences.
kind: how-to
area: editing
level: intermediate
time: 3 min
tool: Select Similar (Basic)
keywords: select similar, select same colour, select matching objects, match fill colour, select like this, same look
related: select-objects-by-query, select-every-object-that-matches, select-objects-by-click-or-box
---

**Select Similar** selects the objects that match one you click. What counts as a match is set in **Select Similar Preferences**. Out of the box, objects match when they are the same kind and class, so every rectangle would be picked. Tick **Fill foreground colour** as well, and only the rectangles with the same colour are picked.

## Steps

1. Choose the **Select Similar** tool from the **Basic** tool set.

2. Click the **Tool preferences** button in the Mode bar, the small icon after **Current Selection**. The Select Similar Preferences dialog opens.

3. Tick **Fill foreground colour** under **Fill attributes**. Leave **Object type** and **Class** ticked, so that only rectangles in the same class are picked. Click **OK**.

   ![Select Similar Preferences with Fill foreground colour ticked, marked 1](img/select-similar-objects-1.webp)

4. Click one of the orange rectangles. Every object that matches it is selected: here, the two other orange rectangles. The yellow and teal rectangles are not.

   ![The three orange rectangles selected, and the yellow and teal rectangles left alone](img/select-similar-objects-2.webp)

## Tips

- The **Edit › Select Similar** command uses the same preferences: it adds the objects like the ones already selected.
- The preferences are kept in this browser, so the next time you use the tool they are still ticked. Untick them to go back to selecting by type and class.
- To select by a written test, such as an area or a width, use [Select objects by a written query](select-objects-by-query.md).
