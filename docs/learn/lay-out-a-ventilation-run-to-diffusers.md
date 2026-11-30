---
title: Lay out a ventilation run to diffusers
summary: Lay out a supply air run in a room, from a riser through a damper to flex branches and ceiling diffusers, then look at it in 3D.
kind: tutorial
area: mep
level: intermediate
time: 20 min
tool: HVAC Vertical Duct, HVAC Straight Duct, HVAC Damper, HVAC Flex Duct, HVAC Diffuser (MEP)
keywords: ventilation layout, supply air, duct layout, HVAC run, ceiling diffusers, flex duct, riser, air distribution
related: draw-a-straight-duct-run, draw-a-flexible-or-vertical-duct, place-a-ceiling-air-diffuser, place-damper-or-air-outlet-in-duct, add-elbow-transition-or-splitter-to-duct
---

This tutorial lays out a supply air run for a room 8 m by 5 m. A riser comes up from the floor at one end, a main duct runs across the ceiling, a damper sits in the main, and three flex ducts drop to ceiling diffusers. You finish by looking at it in 3D.

![The supply run in 3D: a riser, the main duct along the wall, and three diffusers on flex branches](img/lay-out-a-ventilation-run-to-diffusers-1.webp)

## What you need

- An empty drawing. The room is drawn first, so the run has walls to sit in.
- The **MEP** tool set, from the tool sets button in the top bar, beside **Save**.

## Stages

### 1. Draw the room

1. Click the tool sets button, choose **Building Shell › Wall**, and click the corners of the room: (0, 0), (8000, 0), (8000, 5000) and (0, 5000) mm. Click the first corner to close it, then press <kbd>Esc</kbd>. The walls follow the method in [Draw connected walls round a room](draw-connected-walls-round-a-room.md).

### 2. Place the riser

2. Click the tool sets button, choose **MEP › HVAC Vertical Duct**, and click (500, 2500) mm. The riser rises from the floor by its **Rise**, and its plan symbol is a cross for supply.

   ![The MEP tool set with HVAC Vertical Duct picked out](img/lay-out-a-ventilation-run-to-diffusers-2.webp)

### 3. Draw the main duct

3. Choose **MEP › HVAC Straight Duct**, click (500, 2500) mm where the riser stands, then click (6500, 2500) mm. The duct runs at its centre elevation of 2700 mm, along the middle of the room.

### 4. Put a damper in the main

4. Choose **MEP › HVAC Damper**. Press on the main at (1500, 2500) mm and drag along it to (2000, 2500) mm. The damper starts at the press and heads the way you drag.

5. Click **Select** in the top bar to leave the tool.

   ![The main duct with its damper in it, and the riser at its start](img/lay-out-a-ventilation-run-to-diffusers-3.webp)

### 5. Drop three flex branches

6. Choose **MEP › HVAC Flex Duct**. Click on the main at (2500, 2500) mm, then click (2500, 1200) mm, and press <kbd>Enter</kbd> to end the branch.

7. Make a second branch the same way from (4500, 2500) mm to (4500, 1200) mm, and a third from (6000, 2500) mm to (6000, 1200) mm. Each ends with <kbd>Enter</kbd>.

### 6. Place the diffusers

8. Choose **MEP › HVAC Diffuser**, then click (2500, 1200), (4500, 1200) and (6000, 1200) mm, one under the end of each branch. Each diffuser's face sits at 2700 mm, with its neck rising above it.

9. Click **Select** in the top bar to leave the tool.

   ![The whole room in plan: riser, damper, and three diffusers, each marked](img/lay-out-a-ventilation-run-to-diffusers-4.webp)

   ![The first branch close up: the flex duct running into its diffuser](img/lay-out-a-ventilation-run-to-diffusers-5.webp)

### 7. See it in 3D

10. Click **3D** in the view bar at the top. The room, the run and the diffusers are drawn in 3D. Click **2D** to go back to the plan.

## Tips

- Set each piece's size in its tool's Preferences before you place it. The main duct starts at 400 × 300 mm, the diffusers at a 600 mm face with a 250 mm neck, and the flex at 200 mm diameter.
- To run the main at another height, set its **Center Elevation** in the duct's Preferences before you draw it.
- To turn the main, use an elbow at its end, as in [Add an elbow, transition or splitter to a duct](add-elbow-transition-or-splitter-to-duct.md). A transition can take it down to a smaller size.
- To add a grille on a wall, place an **HVAC Outlet** as in [Place a damper or air outlet in a duct](place-damper-or-air-outlet-in-duct.md).

## Limits

- Rodeo draws the run. It does not size the ducts, calculate the airflow or work out the pressure loss. Check the sizes against your own calculation.
- Fittings do not join up by themselves. The ends meet by eye, so line each branch up on the main before you move on.
- The ducts, fittings and diffusers are plain plan symbols and solids, grouped. They have no flanges, insulation or manufacturer's products.
