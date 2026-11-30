---
title: Make a cable pull list for each route
summary: Name each circuit's cable type, then run the Cable Pull Report for a worksheet of the cables to pull along each route, with lengths.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Stage › ConnectCAD › Cable Pull Report
keywords: cable pull list, pull list, cable schedule, cable quantities, cable lengths, cable route list, pull sheet
related: check-every-circuit-has-cable-route, draw-cable-paths-at-set-heights, work-out-cable-lengths-from-rack-positions
---

A cable pull list tells the installer which cables to pull along each cable route, how many of each type, how long each one is, and the total length to buy. **Cable Pull Report** makes it as a worksheet from the drawing.

It needs circuits that run along cable paths. Start from the drawing in [Check that every circuit has a cable route](check-every-circuit-has-cable-route.md), with the **Camera 1** circuit joined to the **Vision Mixer** along one cable path from drop point A to drop point B.

## Steps

1. Choose **Stage › ConnectCAD › ConnectCAD Settings…**, then click the **Cables** tab. Click **Add**, type `CAT6` in the first **Cable** field and `Data cable` in **Description**, and click **OK**.

2. Click the circuit between the two devices, with the **Select** tool. In Object Info, the circuit's **Cable** drop-down now lists **CAT6**. Choose it.

   ![The Rodeo Circuit's Object Info with Cable set to CAT6](img/make-a-cable-pull-list-2.webp)

3. Choose **Stage › ConnectCAD › Cable Pull Report**. The report opens as a worksheet, with one row for each route. Each row gives the route's **From** and **To** drop points, the **Cable** type, the **Quantity** of cables, the **Length** and the **Total Length**.

   ![The Cable Pull Report worksheet, with one route from A to B of CAT6, one cable, 22089 mm](img/make-a-cable-pull-list-1.webp)

4. Under the first table is a second one, by cable type: each **Cable** with its **Quantity** and **Total Length**. Click **Done** to keep the worksheet, or **Cancel** to leave without it.

## Tips

- A circuit needs a cable path to appear in the report. **Stage › ConnectCAD › Analyze Cable Routes** shows which have none.
- **Convert Report to List…** (**Stage › ConnectCAD**) freezes a report as a list, so it no longer changes with the drawing.
