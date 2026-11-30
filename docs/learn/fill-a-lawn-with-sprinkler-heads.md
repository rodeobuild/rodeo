---
title: Fill a lawn with sprinkler heads in rows
summary: Fill an area with sprinkler heads in rows, spaced by the radius each one waters, with the Outlet tool's Rectangular Array.
kind: how-to
area: mep
level: beginner
time: 3 min
tool: Outlet (Irrigation)
keywords: sprinkler layout, lawn sprinklers, irrigation array, sprinkler spacing, fill area with sprinklers, head spacing
related: place-a-sprinkler-head-with-its-coverage, draw-an-irrigation-main-or-lateral
---

The **Outlet** tool can fill an area with heads in rows. Click the corners of the area and Rodeo places a grid of heads inside it, spaced by the throw radius of each one. The picture uses a lawn drawn as a 6000 by 4000 mm rectangle.

## Steps

1. Start with the lawn's outline. The picture uses a 6000 by 4000 mm rectangle.
2. Click the tool sets button in the top bar, beside **Save**, and choose **Irrigation › Outlet**.
3. Press <kbd>4</kbd> for **Rectangular Array**.
4. Click **Tool preferences** in the mode bar. Set **Radius** to 2000 mm, then click **OK**.

   ![The Outlet Preferences dialog with Radius set to 2000 mm](img/fill-a-lawn-with-sprinkler-heads-1.webp)

5. Click each corner of the lawn, starting at the lower left, then press <kbd>Enter</kbd>. Rodeo places the heads in rows from the lower left, keeping those on or inside the area.
6. Click **Select** in the top bar to leave the tool.

   ![The lawn filled with a grid of sprinkler heads, each with its coverage circle, the circles overlapping](img/fill-a-lawn-with-sprinkler-heads-2.webp)

## Tips

- At **Overlap** 100%, each head is one radius from the next, so each coverage circle reaches the next head.
- Heads on the edge of the area sit on its boundary.

## Limits

- Rodeo does not check the pressure or flow of the heads, or connect them to a pipe.
