---
title: Join double lines into a rounded corner
summary: Join two double lines, four lines in all, into an L with rounded outer and inner corners, using Modify › Join › Join and Fillet.
kind: how-to
area: editing
level: intermediate
time: 3 min
menu: Modify › Join › Join and Fillet
keywords: join double lines, double wall corner, rounded wall corner, fillet walls, L corner, join and fillet, double line fillet
related: draw-a-double-line, join-two-walls-at-a-corner
---

Use **Join and Fillet** to close the corner of a double line, such as an outline of a wall drawn as two parallel lines. The two lines are joined in an L or a T, and each corner is rounded at the radius you set. Here the double line is an L of four lines: two lines for the outer and inner faces of the horizontal run, and two for the vertical run.

## Steps

1. Draw the four lines, or see [Draw a double line with mitred corners](draw-a-double-line.md) for the double line tool. The outer line of each run and the inner line of each run meet where the L turns.

2. Select all four lines. Choose **Edit › Select All** to take them, or drag a box round them with the **Select** tool.

3. Choose **Modify › Join › Join and Fillet**. The Fillet Settings dialog opens, asking for a radius, the first time the Fillet tool has not set one.

4. Type **150** in **Fillet Radius**, in millimetres. The dialog's default is the radius the Fillet tool last used.

   ![The Fillet Settings dialog with 150 mm typed in Fillet Radius, marked 1](img/join-double-lines-with-a-fillet-1.webp)

5. Click **OK**. The outer lines round the corner at the radius, and the inner lines round it a width nearer the centre, so the wall keeps its thickness through the bend.

   ![The double line turned into an L with rounded corners, the outer curve wider than the inner](img/join-double-lines-with-a-fillet-2.webp)

## Tips

- The radius you type here is also the Fillet tool's radius, so the Fillet tool next uses the same value.
- A radius of 0 gives a sharp corner, as with a join that is not filleted.
- For a plain join with the ends trimmed square, use **Modify › Join › Join** instead.
- For the joint of two walls drawn as walls, see [Join two walls at a corner](join-two-walls-at-a-corner.md).
