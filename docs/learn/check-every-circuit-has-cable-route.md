---
title: Check that every circuit has a cable route
summary: Run Analyze Cable Routes to list the circuits that have no cable path between their equipment, mark them, then join them with a cable path.
kind: how-to
area: connectcad
level: intermediate
time: 8 min
menu: Stage › ConnectCAD › Analyze Cable Routes
tool: Cable Route (ConnectCAD Cable Route)
keywords: cable route, cable path, check cables, unrouted circuit, cable network, drop point, connectcad check
related: draw-cable-paths-at-set-heights, make-a-cable-pull-list, connect-two-devices-with-a-circuit
---

A circuit only has a cable if its two ends can be reached along the cable paths. **Analyze Cable Routes** works out a route for each circuit, writes how many cables run along each path, and lists the circuits it cannot route. This example starts with the **Camera 1** and **Vision Mixer** from [Connect two devices with a circuit](connect-two-devices-with-a-circuit.md), joined by one circuit.

## Steps

1. Give each device a piece of equipment. Choose **Tool sets › ConnectCAD Layout › Equipment Item**. Click **Tool preferences**, type `Camera 1` in **Name**, `88.9` in **Height** and `2` in **Height RU**, and click **OK**. Click above the devices to put the equipment down. Do the same for `Vision Mixer`, with `133.35` in **Height** and `3` in **Height RU**, and click further right.

2. Put a drop point where the cables come out, for each piece of equipment. Choose **Tool sets › ConnectCAD Cable Route › Drop Point**. Click between the Camera 1 equipment and the devices, where the drop point goes, then click once more beside it to set its direction. Drop points are named A, then B. Place B in the same place under the Vision Mixer equipment.

3. Choose the **Select** tool. Click the Camera 1 equipment. In Object Info, choose **A** in the **Drop Point** drop-down. Click the Vision Mixer equipment and choose **B** for its **Drop Point**.

4. Choose **Stage › ConnectCAD › Analyze Cable Routes**. The dialog lists the circuit with a problem: neither piece of equipment is in a rack, and the drawing has no cable paths for the circuit to take.

   ![The Analyze Cable Routes dialog listing the circuit from Camera 1 to Vision Mixer as having no cable route](img/check-every-circuit-has-cable-route-1.webp)

5. Click **Mark up Circuits**. The circuit is circled in orange, in the class **ConnectCAD Markup**. Choose **Stage › ConnectCAD › Clear Markup** once you have dealt with it.

   ![The circuit circled in orange on the drawing](img/check-every-circuit-has-cable-route-2.webp)

6. Choose **Tool sets › ConnectCAD Cable Route › Cable Route**. Click drop point **A**, then click drop point **B**. The path starts and ends on the two drop points.

7. Choose **Stage › ConnectCAD › Analyze Cable Routes** again. This time it reports that one circuit runs along the cable paths, and no dialog opens. Choose the **Select** tool and click the cable path. In Object Info its **Cable Count** is 1, so one cable runs along it.

   ![The cable path from drop point A to drop point B in plan](img/check-every-circuit-has-cable-route-4.webp)

   ![The cable path selected, with Object Info showing its Cable Count of 1](img/check-every-circuit-has-cable-route-3.webp)

## Tips

- A circuit between two pieces of equipment in the same rack, or in racks side by side, needs no cable path, so Analyze Cable Routes leaves it out of the list. Circuits to externals outside the system are left out too.
- Number the cables first with **Stage › ConnectCAD › Number Cables…**. The dialog then gives each cable its number, not `(no number)`.

## Limits

- Analyze Cable Routes marks the circuits it cannot route. It does not draw the cable paths for you.
