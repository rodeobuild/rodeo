---
title: Set a 3D object's properties
summary: Work out the mass, weight, centre of mass and moments of inertia of selected 3D objects from a density, and place them on the drawing.
kind: mini
area: detailing-machine
level: beginner
time: 2 min
menu: Tools › Machine Design › 3D Properties…
keywords: mass properties, mass, weight, moment of inertia, radius of gyration, centre of mass, density, 3D properties
related: find-the-volume-of-a-solid, draw-a-cylinder, find-the-centroid-of-a-shape
---

**3D Properties** reports the mass and other physical properties of 3D objects you have selected, from a density you type. It is for checking the weight of a part or the forces its moments need.

## Steps

1. Select the 3D objects, for example with **Edit › Select All**.

2. Choose **Tools › Machine Design › 3D Properties…**.

3. Tick **Place properties on drawing**. Leave **Write properties to a file** and **Place locus at center of mass** unticked.

4. Click **Calculate Mass Properties…**. Check **System of Units** is **English (lb, in)** and **Value** holds the density, `0.2836` lb/cu in. Click **OK**.

   ![The Mass Properties dialog with System of Units set to English and a density of 0.2836 lb/cu in](img/set-a-3d-objects-properties-1.webp)

5. Click **OK** in the 3D Properties dialog. The mode bar asks you to click where the text goes. Click on the drawing.

   ![The 3D Properties text on the drawing, beside a cylinder: its surface area, volume, radii of gyration, centre of mass, density, mass and moments of inertia](img/set-a-3d-objects-properties-2.webp)

## Limits

- **System of Units** set to **Metric (kg, m)** does not convert the density. The density stays at 0.2836 and the mass is wrong. Use **English (lb, in)** until this is fixed, or type the density yourself.
