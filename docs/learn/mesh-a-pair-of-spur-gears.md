---
title: Mesh a pair of spur gears in a drawing
summary: Place two spur gears of the same module so their teeth mesh, by setting the centre distance to the sum of their pitch radii.
kind: how-to
area: detailing-machine
level: intermediate
time: 4 min
tool: Spur Gear (Machine Components)
keywords: mesh gears, spur gear pair, gear train, centre distance, module, meshing gears, gear drawing
related: draw-a-spur-gear, draw-a-spur-gear-rack, draw-bevel-gears-on-crossed-axes
---

Two gears mesh when their teeth fit into each other's gaps, which happens when they share a module and their centres are apart by the sum of their pitch radii. The **Spur Gear** tool places each gear, so you set the sizes and the distance between the centres yourself.

## Steps

1. Click the tool sets button in the top bar, choose **Machine Components**, and pick **Spur Gear**.
2. Click **Tool preferences** in the mode bar. Type `100` in **Pitch Diameter** and `20` in **Number of Teeth**, then click **OK**. The module is 100 ÷ 20 = 5 mm.
3. In the mode bar, choose **Front View**. Click the drawing to place the first gear's centre at the origin.
4. Press <kbd>Esc</kbd>. Click the tool sets button again, choose **Machine Components**, and pick **Spur Gear**.
5. Click **Tool preferences**. Type `150` in **Pitch Diameter** and `30` in **Number of Teeth**. The module is still 5 mm, so the gears will mesh. Click **OK**.

   ![The Spur Gear Preferences with a 150 mm pitch diameter and 30 teeth](img/mesh-a-pair-of-spur-gears-1.webp)

6. Choose **Front View** in the mode bar. Click 125 mm to the right of the first gear's centre. The status bar shows the place as X 125 mm, Y 0 mm. The two gears meet at the point between their centres.
7. Press <kbd>Esc</kbd> and choose the **Select** tool.

   ![Two spur gears side by side, a 20-tooth gear on the left and a 30-tooth gear on the right, their teeth meeting in the middle](img/mesh-a-pair-of-spur-gears-2.webp)

## Tips

- The centre distance is half the sum of the two pitch diameters: (100 + 150) ÷ 2 = 125 mm.
- Gears that do not share a module will not mesh, even at the right distance. Check the module of each before you place it.
- Each tool keeps its own preferences, so a second gear is placed with whatever you last set. Set it before you click.
