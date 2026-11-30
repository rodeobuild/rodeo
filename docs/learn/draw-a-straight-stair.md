---
title: Draw a straight stair with its treads
summary: Drag a straight stair from its foot to its head, with its treads, walk line, break line and UP arrow drawn for you.
kind: how-to
area: architecture
level: beginner
time: 2 min
tool: Stair (Building Shell)
keywords: draw stair, straight stair, stair treads, stair plan, stair tool, stair plan symbol, UP arrow
related: draw-a-wall-in-a-plan, draw-a-column-in-a-plan, draw-a-one-bedroom-flat-plan
---

The **Stair** tool draws a straight stair in plan from one drag. It spaces the treads for you, and draws the walk line with its arrow, the break line and the word **UP**, as a plan drawing uses them.

## Steps

1. Click the tool sets button in the top bar, beside **Save**, and choose **Building Shell › Stair**. The hint at the foot of the window reads **Drag from the stair's foot to its head**.

2. Press and drag from the foot of the stair, where the first tread starts, to its head, where the last tread ends. The picture is a run of 3000 mm, dragged straight up the drawing.

3. Release the mouse. The stair is drawn and selected. The treads are the whole number nearest the run divided by the tread depth, so this run has 11 treads of about 270 mm each. The walk line runs up the middle, with an arrow at its head, and the **UP** label is at the foot.

   ![A straight stair drawn from its foot to its head, with the foot marked 1 and the head marked 2](img/draw-a-straight-stair-1.webp)

4. Click **Select** in the top bar, so that the next click picks things rather than drawing another stair.

## Tips

- Set the stair's **Width** and **Tread depth (going)** in the tool's preferences: click **Tool preferences** in the mode bar. The default width is 1000 mm and the default tread depth is 280 mm. The run is divided into whole treads, so the depth you set is a target, not an exact size.

   ![The Stair Preferences dialog, with Width and Tread depth (going) marked](img/draw-a-straight-stair-2.webp)
- A run too short for two treads at that depth is refused, and the hint tells you so. Drag a longer run.
- For a stair that turns, or one with a landing, use **Simple Stair** in the same tool set.

## Limits

- Rodeo draws the stair as plain objects in plan, grouped. Vectorworks makes a stair a plug-in object with its own 3D, and Rodeo's stair is drawn in plan only.
