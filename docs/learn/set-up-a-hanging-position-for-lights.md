---
title: Set up a hanging position for lights
summary: Turn a pipe into a named hanging position, then hang lights on it so each one takes the position's name and height.
kind: how-to
area: stage
level: intermediate
time: 3 min
menu: Stage › Lighting › Convert to Hanging Position…
tool: Lighting Device (Rigging)
keywords: hanging position, lighting pipe, electric, truss, hang lights, lighting position, pipe name
related: how-lighting-devices-hang-and-get-patched, place-a-lighting-instrument-and-aim-it, number-every-hanging-position-at-once
---

A hanging position is the place a light hangs from: an electric, a pipe or a truss. You make one from geometry you have drawn, and give it a name. Every light you hang on it takes that name in its **Position** field, so the paperwork and the load check can see which pipe each light is on.

The steps draw a pipe 6 m long with the **Lighting Pipe** tool, then turn it into a position.

## Steps

1. Click the tool sets button in the top bar, choose **Rigging › Lighting Pipe**, click two points on the plan, and press <kbd>Enter</kbd>.
2. Choose the **Select** tool and click the pipe to select it.
3. Choose **Stage › Lighting › Convert to Hanging Position…**.

   ![The Lighting submenu with Convert to Hanging Position picked out](img/set-up-a-hanging-position-for-lights-1.webp)

4. Type `Electric 1` in **Position Name** and click **OK**. The pipe stays as the position's geometry, and its name appears on the plan.
5. Click the tool sets button, choose **Rigging › Lighting Device**, then click on the pipe where a light hangs and click again where it focuses. Place the rest. The lights here are numbered 1 to 4.

   ![Four instruments hung on the pipe Electric 1](img/set-up-a-hanging-position-for-lights-2.webp)

6. Select a light, then type `Position` in **Filter by name** in Object Info. Its **Position** field reads **Electric 1**.

   ![Object Info for a light, filtered to Position, showing Electric 1](img/set-up-a-hanging-position-for-lights-3.webp)

## Tips

- Lights hang at the position's height, so you do not type the height for each one.
- Change the position's name in its own Object Info, and every light on it takes the new name.
- Right-click a position to select the lights on it, then move them together.
- **Stage › Lighting › Auto Number Positions** numbers all the positions in the drawing.

## Limits

- Moving a position does not move its lights. Select them with the position's right-click menu, or with **Select Lighting Devices**, and move them together.
