---
title: Cut shapes with a dragged rectangle
summary: Cut selected closed shapes with a dragged rectangle, using the Clip tool, to remove the part inside it, keep only that part, or keep both.
kind: how-to
area: editing
level: intermediate
time: 2 min
tool: Clip (Basic)
keywords: clip, cut shape, cut out area, crop shape, cut away, exclusion, inclusion, cut with rectangle
related: subtract-one-shape-from-another, keep-only-where-shapes-overlap, combine-two-closed-shapes-into-one
---

Use the **Clip** tool to cut out a strip or a corner of closed shapes without drawing the cut shape first. You drag one rectangle across the selected shapes, and the part of each shape inside it is removed.

## Steps

1. Click the blue rectangle to select it. Then hold <kbd>Shift</kbd> and click the orange circle, so that both are selected. Here, the rectangle is wide and the circle sits on its right.

2. Choose the **Clip** tool from the **Basic** tool set, or press <kbd>⇧X</kbd>. The Mode bar reads **Clip**, with **Exclusion** chosen, and says **Drag a rectangle across the shapes**.

   ![The selected rectangle and circle, with the Mode bar showing Clip and Exclusion marked 1](img/cut-shapes-with-a-dragged-rectangle-1.webp)

3. Drag a rectangle across the shapes. Start below the shapes, on empty space, and drag up past the top edge. The rectangle you drag is the cut.

4. Let go. The strip inside the dragged rectangle is cut out of the blue rectangle, so it is now two pieces, one on each side. The circle lies outside the strip, so it is left whole.

   ![The blue rectangle in two pieces with the gap where the strip was cut away, and the orange circle whole on the right](img/cut-shapes-with-a-dragged-rectangle-2.webp)

## Tips

- Choose **Inclusion** in the Mode bar to keep only the part inside the dragged rectangle.
- Choose **Split** to keep both parts, the inside and the outside, as separate shapes.
- Shapes that the dragged rectangle does not touch are not changed. Open lines are left as they are.
- Each cut is one undo step, so <kbd>⌘Z</kbd> brings the shapes back.
