---
title: Set up a workspace for 2D drafting
summary: Set the units, layer scale, snapping, Ortho, the data bar, the palettes and a saved view once, then save them as a workspace you can switch back to.
kind: tutorial
area: workspace
level: intermediate
time: 10 min
menu: Window › Workspaces › Save Workspace As…
keywords: 2D drafting setup, workspace, drafting settings, units, layer scale, snap, Ortho, data bar, saved view, palette layout
related: show-or-hide-object-info, type-exact-sizes-with-data-bar, draw-lines-at-right-angles-with-ortho, snap-to-points-on-objects, work-like-an-app-you-know
---

A 2D drafter sets up the same few things for every plan: the units you measure in, the scale of the layer, how the drawing snaps, and which palettes stay open. This tutorial sets them up once, saves a view of the plan, and saves the palette arrangement as a workspace, so you can come back to it in a click.

![The plan at 1:50 with rulers along its top and left edges, and the shapes on the grid](img/set-up-a-workspace-for-2d-drafting-9.webp)

## What you need

An open drawing. A new one has nothing in it, so draw a few shapes first, or use the ones in the picture above. The steps work the same for any drawing.

Some of these settings belong to the drawing: the units, the layer scale and the saved views. Others are Rodeo's own settings: snapping, Ortho, the data bar and the palettes. The workspace keeps the palettes.

## Units and scale

1. Choose **File › Document Settings › Units…**.

   ![The Units dialog with Length unit set to Millimeters](img/set-up-a-workspace-for-2d-drafting-1.webp)

2. Choose the **Length unit** you measure in. A new drawing starts in **Millimeters**. The dialog says that nothing in the drawing moves: lengths are shown and typed in the new unit. Choose **OK**.

3. In the **Navigation** palette, on the **Layers** tab, find the **Scale** box after **1:**. Type **50** and press <kbd>Tab</kbd>. The active layer now reads **1:50**, in the View bar and in the layer list.

## Snapping and Ortho

Snap to Objects is already on in a new drawing: a tick beside it in the View menu means it is on.

4. Choose **View › Snap to Grid**, so points snap to the grid as well as to objects.

5. Choose **View › Ortho**. A line's next point is then kept level or upright from its last one, at 0, 90, 180 or 270 degrees. The setting stays for your next visit.

6. Choose **View › Rulers**. Rulers appear along the top and the left of the drawing, marked in the units you chose.

   ![The View menu with Show Grid, Snap to Grid, Snap to Objects, Ortho and Rulers all ticked](img/set-up-a-workspace-for-2d-drafting-3.webp)

   ![The drawing with rulers along its top and left, at 1:50](img/set-up-a-workspace-for-2d-drafting-2.webp)

## The data bar

The data bar shows the values of a tool as you draw, and Tab lets you type exact ones. With a few options turned on, it stays out of the way until you want it.

7. Choose **Window › Data Bar Options › Use Floating Data Bar Only When Tab Key Is Pressed**. The bar now stays hidden while you move the pointer, and opens when you press <kbd>Tab</kbd> during a tool. The option is ticked in the submenu.

   ![The Data Bar Options submenu with Use Floating Data Bar Only When Tab Key Is Pressed ticked](img/set-up-a-workspace-for-2d-drafting-4.webp)

## The palettes to keep open

8. Keep the right side panel as it is. **Object Info** at the top shows the exact size and position of what you select, and its **Attributes** tab shows the pen and the fill. **Navigation** below it holds **Layers**, where the scale is.

   ![The right side panel with Object Info and Attributes at the top and Navigation with Layers below](img/set-up-a-workspace-for-2d-drafting-5.webp)

If a palette is closed, choose it from **Window › Palettes**. **Window › Reset Palette Layout** puts every palette back where it starts.

## A saved view

A saved view remembers where the window looks, how far it is zoomed, the active layer and class, and their options. Save one for the plan as you want to draw it.

9. Choose **View › Save View…**. Type **Working plan** in **View name**. Leave **Restore layer and class visibility** unticked, and choose **Save**.

   ![The Save View dialog with the name Working plan typed in](img/set-up-a-workspace-for-2d-drafting-6.webp)

10. Zoom or pan away from the plan. Click **Saved views**, the bookmark at the right end of the View bar, and choose **Working plan**. The view comes back as you saved it.

    ![The saved views list with Working plan in it, and Save Current View below](img/set-up-a-workspace-for-2d-drafting-7.webp)

    The same list has **Save Current View** for saving another view.

## Save the workspace

11. Choose **Window › Workspaces › Save Workspace As…**. Under **Name**, type **2D drafting**, and choose **Save**.

    ![The Save Workspace dialog with 2D drafting typed under Name](img/set-up-a-workspace-for-2d-drafting-8.webp)

12. Choose **Window › Workspaces**. **2D drafting** is in the list with a tick. Choose another workspace, then **2D drafting** again, to switch back to this palette arrangement.

    ![The Workspaces submenu with 2D drafting ticked](img/set-up-a-workspace-for-2d-drafting-10.webp)

## Tips

- Set the units before you type sizes. The Units dialog says lengths are shown and typed in the new unit.
- A workspace keeps the palettes and the view panes. It does not change the units or the layer scale, which are set on the drawing.

## What to try next

- [Type exact sizes with the data bar](type-exact-sizes-with-data-bar.md), to draw a rectangle to a size you type.
- [Draw lines at right angles with Ortho](draw-lines-at-right-angles-with-ortho.md), to see Ortho hold a line level.
- [Snap to points on objects](snap-to-points-on-objects.md), to start and end a line on a corner or a centre.
