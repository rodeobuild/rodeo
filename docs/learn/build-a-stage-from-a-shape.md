---
title: Build a stage from a shape
summary: Draw the outline of a stage, select it, and lay standard stage decks over it, each one standing to the stage height in 3D.
kind: how-to
area: stage
level: beginner
time: 4 min
menu: Stage › Event › Create Stage…
tool: Rectangle
keywords: create stage, stage decks, stage deck, stage plan, stage from outline, stage layout, decks in plan, stage platform
related: lay-out-a-stage-deck-with-railings, set-up-a-new-theatre-venue, draw-stage-steps-and-a-ramp, plan-a-stage-for-a-small-event
---

If you know the outline of a stage, you do not need to place each deck by hand. Draw the outline as a closed shape, and **Create Stage** lays standard stage decks over it, with the pieces along an edge cut to fit. Each deck stands to the stage height in 3D, so the stage is ready to see in the 3D view as soon as it is made.

## Steps

1. Click the **Rectangle** button in the top bar. Drag from 0, 0 to 6000, 4000 on the drawing. The rectangle is 6 m by 4 m.
2. Choose the **Select** tool, then press <kbd>⌘A</kbd> to select the rectangle.
3. Choose **Stage › Event › Create Stage…**.

   ![The Stage menu's Event submenu with Create Stage picked out](img/build-a-stage-from-a-shape-1.webp)

4. The dialog sets the stage. Leave the defaults, which are a **Stage Height** of 600 mm, decks 2000 mm wide and 1000 mm deep, a **Structure** of **Simple**, and round legs. Click **OK**.

   ![The Create Stage dialog with its defaults](img/build-a-stage-from-a-shape-2.webp)

5. The rectangle is covered in decks, 3 across and 4 deep, with a deck in each square.

   ![The plan of the rectangle covered in a grid of stage decks](img/build-a-stage-from-a-shape-3.webp)

6. Click **3D** in the top bar. The stage stands as a block 600 mm high.

   ![The stage in the 3D view, a grey block 600 mm high](img/build-a-stage-from-a-shape-4.webp)

## Tips

- Give the stage its own height with **Stage Height**, and its deck size with **Standard Stage Deck Width** and **Standard Stage Deck Depth**.
- The **Structure** choice changes how the stage stands. **Deck Only** is the top alone, and **Legs-Basic** puts the top on legs.
- Select a deck to change its size, height or structure in **Object Info**. It is the same object the **Stage Deck** tool places.
- Tick **Delete the shape after** to remove the outline once the decks are laid. Leave it unticked to keep the outline for reference.

## Limits

- Decks lie on a grid over the shape's longest side. A piece left at the edge is a smaller deck, or a stage plug where it is too narrow for one. The dialog's note says so.
- A shape must be closed: a rectangle, a polygon or a closed polyline. Other shapes are refused, with a note to pick a closed one.
