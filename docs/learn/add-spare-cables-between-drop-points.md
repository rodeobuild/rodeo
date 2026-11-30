---
title: Add spare cables between two drop points
summary: Add spare cables between two drop points on a cable route, with a cable type and a quantity, and draw them on the Spare Cabling layer.
kind: how-to
area: connectcad
level: intermediate
time: 4 min
menu: Tool sets › ConnectCAD Cable Route › Edit Cabling
tool: Edit Cabling (ConnectCAD Cable Route)
keywords: spare cable, pre-cabling, spare cabling, drop point, cable route, cable count, cable spares, connectcad edit cabling
related: check-every-circuit-has-cable-route, draw-cable-paths-at-set-heights, make-a-cable-pull-list
---

Pre-cabling is the spare cables a building is left with, so a new cable can be pulled later without opening the walls. **Edit Cabling** adds spare cables between two drop points on a cable route, as circuits on a **Spare Cabling** layer.

This example starts from the drawing in [Check that every circuit has a cable route](check-every-circuit-has-cable-route.md), with one cable already running along the cable path from drop point **A** to drop point **B**.

## Steps

1. Choose **Tool sets › ConnectCAD Cable Route › Edit Cabling**.

2. Click drop point **A**, then click drop point **B**. The **Edit Cabling** dialog lists the cables between them, with the heading **Between drop points A and B · Cable Count: 1**. The existing cable is greyed, because it is already on a circuit.

3. Under **Cable Type**, type `CAT6`. Set **Quantity** to `2`. Leave **Route Index** on **A · 13000 mm**, the route between the two drop points.

4. Click **Add**. Two new rows appear, marked **(new)**, and the message says that 2 spare cables are added between A and B.

   ![The Edit Cabling dialog with two new spare rows, marked new, of CAT6 from A to B at 13000 mm](img/add-spare-cables-between-drop-points-1.webp)

5. Click **OK**. The spare cables are drawn on the **Spare Cabling** layer, as circuits from new externals named **A (A-B-1)** and **A (A-B-2)** at drop point A, to **B (A-B-1)** and **B (A-B-2)** at drop point B.

   ![The spare circuits A-B-1 and A-B-2 drawn between the two drop points, along the cable route](img/add-spare-cables-between-drop-points-2.webp)

## Tips

- Click a cable path, rather than a drop point, to list the cables along that path.
- Select a row of a spare cable and click **Delete** to remove it from the dialog's list.
- **Select Alternative Route** keeps a longer route for the cables you have selected.
- **New Worksheet** makes a worksheet of the cable list.

