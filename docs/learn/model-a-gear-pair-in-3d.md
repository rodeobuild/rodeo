---
title: Model a gear pair and shaft in 3D
summary: Place two meshing spur gears as 3D solids, stand a shaft up through each bore, and check the pair in the 3D view.
kind: tutorial
area: detailing-machine
level: intermediate
time: 10 min
tool: Spur Gear - 3D (Machine Components)
keywords: gear pair 3D, spur gear 3D, meshing gears 3D, shaft 3D, gear train model, gears and shaft solid, machine components 3D
related: mesh-a-pair-of-spur-gears, draw-a-spur-gear, draw-a-spur-gear-rack
---

Two gears that mesh, each on its own shaft, are the start of most gear trains. This tutorial makes that pair as solids: two spur gears whose teeth fit into each other's gaps, with a shaft standing up through the bore of each. The 3D view then shows how the pair sits.

The result, seen in the 3D view:

![Two spur gears side by side in the 3D view, a 20-tooth gear and a 30-tooth gear, each with a shaft standing up through its bore](img/model-a-gear-pair-in-3d-6.webp)

## What you need

- The Rodeo drawing, empty, in millimetres.
- Nothing else. The **Machine Components** tool set has everything used here.

Two gears mesh when they have the same module, which is the pitch diameter divided by the number of teeth. Both gears here are 5 mm: 100 ÷ 20 and 150 ÷ 30. Their centres are apart by the sum of their pitch radii, 50 + 75 = 125 mm.

## Steps

### Place the first gear

1. Click the tool sets button in the top bar, choose **Machine Components**, and pick **Spur Gear - 3D**.
2. Click **Tool preferences** in the mode bar. Type `100` in **Pitch Diameter** and `20` in **Number of Teeth**.

   ![The Spur Gear Preferences dialog with a pitch diameter of 100 mm and 20 teeth](img/model-a-gear-pair-in-3d-1.webp)

3. Click **OK**, then click the drawing at the origin. The gear is placed with its centre there.
4. Press <kbd>Esc</kbd>.

### Place the second gear

5. Choose **Spur Gear - 3D** again from **Machine Components**, and click **Tool preferences**. Type `150` in **Pitch Diameter** and `30` in **Number of Teeth**. Each tool keeps its own preferences, so this does not change the first gear.

   ![The Spur Gear Preferences dialog with a pitch diameter of 150 mm and 30 teeth](img/model-a-gear-pair-in-3d-2.webp)

6. Click **OK**, then click the drawing 125 mm to the right of the first gear's centre. The status bar shows the place as X 125 mm, Y 0 mm. Press <kbd>Esc</kbd>, and choose the **Select** tool.

   ![The two gears in plan, the 20-tooth gear on the left and the 30-tooth gear on the right, their teeth meeting between their centres](img/model-a-gear-pair-in-3d-3.webp)

### Stand a shaft through each bore

7. Click the tool sets button, choose **Machine Components**, and pick **Shaft - 3D**.

   ![The tool sets menu with Shaft - 3D picked out](img/model-a-gear-pair-in-3d-4.webp)

8. Click **Tool preferences**. Under **Left End**, type `20` in **Diameter**, so the shaft fits the 20 mm bore that the gears have by default. Click **OK**.

   ![The Shaft Configuration dialog with a diameter of 20 mm at the left end](img/model-a-gear-pair-in-3d-5.webp)

9. Click the drawing at the origin, then click it again at 125 mm to the right, the second gear's centre. A shaft is placed at each click. Press <kbd>Esc</kbd>, and choose **Select**.

   In plan a shaft shows as a flat shape running to the right of its centre, so the plan will look busy. The shafts stand up in the 3D view.

### Check it in 3D

10. Choose **View › 3D View**, then **View › Fit to Objects** (<kbd>⌘6</kbd>) so the pair fills the window.

    ![The gear pair in the 3D view, with a shaft standing up through each gear](img/model-a-gear-pair-in-3d-6.webp)

## Tips

- A shaft's default diameter is 25 mm, wider than a 20 mm bore, so set the shaft's diameter to match the bore before you place it.
- Each tool keeps its own preferences, so set a tool's values before each click.

## Limits

- Keyways, set screws and cages are not modelled on shafts and bearings in 3D.

For the same pair drawn in plan, see [Mesh a pair of spur gears in a drawing](mesh-a-pair-of-spur-gears.md).
