---
title: Model a small house from walls to roof
summary: Draw the walls of a small house with a door and windows, roof them with a hipped roof, and look at the house in the 3D view.
kind: tutorial
area: architecture
level: intermediate
time: 15 min
menu: AEC › Create Roof…
keywords: small house model, build a house, house walls and roof, simple house 3D, model a house, walls door windows roof
related: make-a-hipped-roof-over-walls, draw-a-one-bedroom-flat-plan, open-the-3d-view, put-a-window-in-a-wall
---

You model a small house of 8000 mm by 5000 mm. You draw its four walls, put a door in the front and windows in the other three walls, roof the walls with a hipped roof, and look at the house in the 3D view. The picture at the top is the house in 3D with its roof, the view you will have at the end.

![The small house in 3D, with four walls, a door and windows in the walls, and a hipped roof](img/model-a-small-house-to-its-roof-1.webp)

## What you need

A blank drawing, from the start screen or **File › New**. The walls are 2700 mm high, the height the roof sits on.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Wall**. Click the bottom-left corner of the house, then the bottom-right, top-right and top-left corners, and click the bottom-left corner again to close the four walls. Press <kbd>Esc</kbd>.
2. Click the tool sets button and choose **Building Shell › Door**. Click the front wall, the bottom wall of the plan, 4000 mm in from the left, on the inside of the house. The door opens into the house.
3. Choose **Building Shell › Window** from the tool sets button. Click the inside of three walls:
   - the left wall, halfway up;
   - the right wall, halfway up;
   - the back wall, the top wall of the plan, 4000 mm in from the left.

   ![The plan of the house with its door and three windows, each marked by number](img/model-a-small-house-to-its-roof-2.webp)

4. Click **Select** in the top bar. Drag a box round the whole house, from outside its top-left corner to outside its bottom-right corner. **Object Info** says **4 objects** and **4 × Wall**.

   ![Object Info showing 4 objects, 4 × Wall, for the house's walls](img/model-a-small-house-to-its-roof-5.webp)

5. Choose **AEC › Create Roof…**. The dialog shows the hip lines of the roof. Leave the settings as they are: the **Roof Pitch** is 30°, and the **Bearing Height** of 2700 mm is the walls' height. Click **OK**.

   ![The Create Roof dialog for the house, with Roof Pitch 30 degrees and Bearing Height 2700](img/model-a-small-house-to-its-roof-3.webp)

6. Click on the ground outside the house, to clear the selection. In plan, the outer rectangle is the roof's eave, and a line runs from each corner in to the ridge in the middle.

   ![The plan of the house with its roof's hip lines drawn from the corners to the ridge](img/model-a-small-house-to-its-roof-4.webp)

7. Choose **View › 3D View**. Wait a moment for the house to be drawn. Orbit and zoom to look at it from any side.

## Tips

- To see the house from another side in the 3D view, drag to orbit and scroll to zoom. [Open the 3D view of a drawing](open-the-3d-view.md) has the details.
- In the **Create Roof** dialog, click an edge of the plan to make it a gable, shown in red.
- If you move a wall, make the roof again: a roof is a plain group, not something that follows its walls.

## Limits

- There is no floor slab in this tutorial. The **Slab** tool copies a slab that the drawing already has, and a new drawing has none, so the tool refuses with a message. Draw the floor in another way, or start from a drawing that has a slab.
- Doors and windows go in straight walls only.
