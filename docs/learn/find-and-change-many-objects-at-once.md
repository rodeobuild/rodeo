---
title: Find and change many objects at once
summary: Find every object that meets a test, such as all the teal ones, and change its fill colour in one step with Find and Modify.
kind: how-to
area: editing
level: intermediate
time: 3 min
menu: Tools › Find and Modify…
keywords: find and modify, change many objects, bulk edit, batch change, select and change, global change
related: select-every-object-that-matches, groups-symbols-and-classes
---

Use **Find and Modify** when a change should apply to a whole set of objects, such as recolouring every teal object, without selecting them by hand first. It finds the objects with the same tests as **Custom Selection**, then changes all of them as one undo step.

## Steps

1. Choose **Tools › Find and Modify…**.

2. In the first row, open the first drop-down and choose **Fill colour**. Leave the next drop-down on **is**. Open the colour drop-down and choose **#2a9d8f (3)**, the teal, which three objects on the layer share.

3. Under **and change them:**, open the drop-down and choose **Fill colour**. Click the colour box beside it, type `264653` in the search field and press <kbd>Return</kbd>. Any hex colour you type is offered as a swatch and added to the drawing's colours.

   ![The Find and Modify dialog finding Fill colour is #2a9d8f (3) and changing its Fill colour to #264653](img/find-and-change-many-objects-at-once-1.webp)

4. Keep **Select the changed objects** ticked, and click **Modify**. A message says how many objects changed, and they stay selected.

   ![The three teal objects now dark blue-green, and the orange rectangle and yellow circle unchanged](img/find-and-change-many-objects-at-once-2.webp)

## Variations

- **Add Criterion** adds another test to the first row. An object must meet every test to be changed.
- **Add Change** adds another change to the second row, so one search can change several things at once.
- The drop-down under **and change them:** also offers **Class**, **Pen colour**, **Line weight**, **Opacity** and **Layer**.
- **Tools › Custom Modification…** does the same change, but can write it as a script to run again later.

## Tips

- Find and Modify searches the active layer only. Switch to the layer first if the objects are on another.
- Press <kbd>⌘Z</kbd> to undo the whole change in one step.
