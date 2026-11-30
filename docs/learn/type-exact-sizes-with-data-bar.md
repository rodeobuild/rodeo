---
title: Type exact sizes with the data bar
summary: Press Tab while drawing a rectangle, then type the position of its first corner and its width and height, so it lands at an exact size.
kind: mini
area: workspace
level: beginner
time: 1 min
tool: Rectangle (Basic)
keywords: data bar, type dimensions, exact size, width height, Tab, numeric input, exact rectangle
related: draw-a-rectangle, move-by-points, snap-to-points-on-objects
---

Type a rectangle's size instead of dragging to it. Press <kbd>Tab</kbd> while the tool waits for a point, and type the values into the data bar.

## Steps

1. Choose the **Rectangle** tool from the **Basic** tool set.

2. Move the pointer near where the first corner should go, and press <kbd>Tab</kbd>. The bar opens with **Corner** and the fields **X** and **Y**.

3. Type **1000** in **X**, press <kbd>Tab</kbd>, type **1000** in **Y**, and press <kbd>Enter</kbd>. The first corner is placed at 1000 mm, 1000 mm.

4. The bar now reads **Opposite**, with **ΔX** and **ΔY** for the other corner. Type **4000** in **ΔX**. The rectangle is flat until you type **ΔY**.

   ![The data bar with Opposite ΔX set to 4000 mm, and ΔY still 0 mm, so the rectangle shows as a flat line](img/type-exact-sizes-with-data-bar-1.webp)

5. Press <kbd>Tab</kbd>, type **3000** in **ΔY**, and press <kbd>Enter</kbd>. The rectangle is drawn, and the Object Info palette shows its **Width** as 4000 mm and its **Height** as 3000 mm.

   ![The finished rectangle, with Object Info reading Width 4000 mm and Height 3000 mm](img/type-exact-sizes-with-data-bar-2.webp)

## Tips

- To keep the bar hidden until you press <kbd>Tab</kbd>, turn on **Window › Data Bar Options › Use Floating Data Bar Only When Tab Key Is Pressed**.
