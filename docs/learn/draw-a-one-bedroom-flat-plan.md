---
title: Draw a one-bedroom flat plan
summary: Draw a one-bedroom flat from its walls, with doors and windows, rooms found from the walls, named and dimensioned.
kind: tutorial
area: architecture
level: intermediate
time: 25 min
keywords: one bedroom flat plan, apartment plan, floor plan, rooms from walls, bedroom bathroom plan, room names, space planning, flat layout
related: first-room-plan-in-ten-minutes, put-a-door-in-a-wall, put-a-window-in-a-wall, make-room-from-walls-round-it
---

You draw a one-bedroom flat in plan. It has a bedroom, a bathroom and a living room with a kitchen, inside a 9 m by 6 m outline. You draw the outer walls, then the two inner walls, add doors and windows, let Rodeo find the rooms from the walls, name them and dimension the outside. The picture at the top is the plan you will have at the end. The sizes in the steps are the ones in the pictures.

![The finished flat plan: three rooms named Bedroom, Bathroom and Living and kitchen, doors, windows and a dimension of 9000 along the bottom](img/draw-a-one-bedroom-flat-plan-1.webp)

## What you need

A blank drawing, from the start screen or **File › New**. It has one design layer at 1:100. Snapping is on by default and helps the corners land on the grid. You will click by eye, so your sizes will be close to the pictures; the dimension at the end reads what you drew.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Wall**.
2. Draw the outside. Click the bottom-left corner, then the bottom-right, top-right and top-left corners, and click the bottom-left corner again to close the run. The outline is 9000 mm by 6000 mm.
3. Draw the inner walls, each as its own run. Press <kbd>Esc</kbd> after each.
   - Click the left wall about halfway up, at 3000 mm, to start a run on it. Click the point 3600 mm in from the left wall, at the same height. Click the top wall directly above it, at 3600 mm in. The run ends on the top wall. This run makes the bedroom's bottom wall and its right wall.
   - Click the bottom wall 1800 mm in from the left, to start a run. Click the middle of the bedroom's bottom wall, 1800 mm in and 3000 mm up. The run ends on that wall.

   ![The outline and the two inner walls, with the start of each inner run marked](img/draw-a-one-bedroom-flat-plan-2.webp)

4. Click **Select** in the top bar.
5. Click the tool sets button, choose **Building Shell › Door**, and click three walls, each on the side the door should open to:
   - the bedroom's bottom wall, 2700 mm in, on the bedroom side, so the bedroom door opens into the bedroom;
   - the bathroom's right wall, halfway up, on the bathroom side;
   - the bottom outer wall, 5000 mm in, on the inside, for the front door.
6. Click the tool sets button, choose **Building Shell › Window**, and click two walls, on the inside:
   - the top outer wall, 1800 mm in, above the bedroom;
   - the right outer wall, 3000 mm up, beside the living room.

   ![The flat with its five doors and windows, each marked by number](img/draw-a-one-bedroom-flat-plan-3.webp)

7. Click **Select**. Choose **AEC › Space Planning › Create Spaces from Walls…**. Leave the settings as they are and click **OK**. Each room the walls close is now a Space, with its area shown in the room.

   ![The Create Spaces from Walls dialog with its settings left as they are](img/draw-a-one-bedroom-flat-plan-4.webp)

8. Name each room. Click inside the bathroom to select its space. In **Object Info**, type `Name` in **Filter by name**, then type `Bathroom` in the **Name** field under **Parameters: Space** and press <kbd>Tab</kbd>. The room's label changes to the name. Do the same for the bedroom, typing `Bedroom`, and for the living room, typing `Living and kitchen`.

   ![Object Info filtered to Name, with Bathroom in the Name field](img/draw-a-one-bedroom-flat-plan-5.webp)

9. Click an empty part of the living room, so the name field loses the keyboard. Press <kbd>D</kbd> for the **Dimension** tool. Click a point below the bottom-left corner, one below the bottom-right corner, and then once further down to set where the line sits. The line reads 9000.
10. Press <kbd>Esc</kbd>, click **Select**, and choose **View › Fit to Objects** (<kbd>⌘6</kbd>) to fit the flat to the window.

## Tips

- The **Name** field at the top of **Object Info**, under **Object**, is the object's own name. The room's name is the **Name** under **Parameters: Space**, so use the filter to reach it.
- A room's label shows its name and its number. Its options are in **Object Info**, in the **Label** group.
- Move a wall later, then choose **AEC › Space Planning › Create Spaces from Walls…** again. The rooms are reshaped and keep their names.

## Limits

- Doors and windows go in straight walls only.
- A room found from walls stops at the faces of its walls. Vectorworks steps into door openings, so its net areas in rooms with doors can be 1 to 7 per cent larger than Rodeo's.
- Rodeo's files have not yet been opened in Vectorworks. Keep the original of a file you change until you have checked the copy.
