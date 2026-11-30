---
title: Rename many classes or layers at once
summary: Add a prefix, replace text or number a set of classes or design layers in one dialog, and check the new names before you apply them.
kind: how-to
area: layers-classes
level: intermediate
time: 3 min
menu: Tools › Utilities › Batch Rename…
keywords: batch rename, rename classes, rename layers, prefix, find and replace, bulk rename, number layers
related: add-rename-or-hide-class-or-layer, set-up-classes-and-layers-project, merge-duplicate-classes-and-layers
---

Use Batch Rename when you need to change the names of several classes or design layers the same way, such as adding a project prefix to every class. The new names are shown before anything changes.

## Steps

1. Choose **Tools › Utilities › Batch Rename…**. The dialog opens on the **Classes** tab, with every class listed.

2. To rename layers instead, click the **Design Layers** tab.

3. Under **Prefix**, type **Arch-**. You can also set a **Suffix**, or use **Find** and **Replace with** to swap text in the names.

4. Check the **New name** column. Each row shows its new name, and the line under the list says how many will change. Untick a row to leave that class out.

   ![The Batch Rename dialog with Arch- added before each class name](img/rename-many-classes-or-layers-at-once-1.webp)

5. Click **Rename**. The names change in the Navigation palette's **Classes** tab.

   ![The Classes tab listing Arch-Furniture and Arch-Walls](img/rename-many-classes-or-layers-at-once-2.webp)

## Tips

- **Case** changes the letters to upper or lower case, and **Number** adds a running number before, after or instead of the name.
- The whole rename is one undo step, so <kbd>⌘Z</kbd> puts every name back.
- Names can swap places in one go, such as renaming **Walls** to **Furniture** and the reverse, and the dialog marks any clash before you click **Rename**.
- Batch Rename also renames stories and resources. The same dialog is listed in the [user guide](../guide/workspace.md#batch-rename).
