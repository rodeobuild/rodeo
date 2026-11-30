---
title: Draw cable paths at set heights
summary: Draw cable paths along the route a cable takes, at the heights you choose, and see them rise and drop in 3D.
kind: how-to
area: connectcad
level: intermediate
time: 3 min
menu: Tool sets › ConnectCAD Cable Route › Cable Route
tool: Cable Route (ConnectCAD Cable Route)
keywords: cable path, cable route, cable tray, cable height, conduit route, cable network, connectcad cable route
related: check-every-circuit-has-cable-route, work-out-cable-lengths-from-rack-positions, add-spare-cables-between-drop-points
---

A cable path is the route cables run along through a building, such as a tray above a ceiling or a run in a floor. The **Cable Route** tool draws each path at a height you pick, so the paths can be checked in 3D and the cable lengths worked out from them.

## Steps

1. Choose **Tool sets › ConnectCAD Cable Route › Cable Route**.

   ![The tool sets menu with ConnectCAD Cable Route open and Cable Route picked out](img/draw-cable-paths-at-set-heights-1.webp)

2. Click where the cable path starts. Click each corner in turn. Double-click the last point, or press <kbd>Enter</kbd>, to end the path.

3. The path is drawn at the height shown on the mode bar, **2400 mm** at first. To choose another, click that height on the mode bar and pick one from its list. Here the list holds 0, 2400 and 3000 mm.

   ![The Cable Height list on the mode bar, with 2400 mm ticked and 3000 mm to choose](img/draw-cable-paths-at-set-heights-2.webp)

4. Click **3000 mm**, then draw the second path the same way. The new path is drawn at 3000 mm.

5. To change the list of heights, click **Tool preferences** on the mode bar. In **Edit Cable Route Heights**, change, delete or **Add** heights, then click **OK**. The list is kept for the next path you draw.

   ![The Edit Cable Route Heights dialog listing 0, 2400 and 3000 mm](img/draw-cable-paths-at-set-heights-3.webp)

6. In plan, a path is a line. Click **3D** in the top bar to see the paths in 3D, here selected so they show up.

   ![The two cable paths in plan](img/draw-cable-paths-at-set-heights-4.webp)

   ![The same two paths in 3D, selected](img/draw-cable-paths-at-set-heights-5.webp)

## Tips

- Where a path begins or ends on another path, with **Join** set to **Join to Existing Routes** on the mode bar, it joins that path and rises or drops to the other path's height. Choose **Separate Path** to draw a path that does not join.
- A path that changes height at a corner shows a small ring in plan where it rises or drops.
- Choose the **Select** tool and click a path to see its Object Info. Its **Length** is the length of its route.
