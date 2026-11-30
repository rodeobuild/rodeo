---
title: Work out a beam's load and deflection
summary: Type a beam's length, load, stiffness and section into the Simple Beam Calculator, and read its reactions, bending moment, stress and deflection.
kind: mini
area: architecture
level: beginner
time: 2 min
menu: AEC › Framing › Simple Beam Calculator…
keywords: beam calculator, beam deflection, bending moment, beam reaction, simple beam, uniform load, framing calculator
related: frame-a-floor-with-joists, frame-a-wall-with-studs-and-headers
---

The **Simple Beam Calculator** works out a beam's reactions, bending moment, stress and deflection as you type. Use it to check a beam size before you frame with it.

## Steps

1. Choose **AEC › Framing › Simple Beam Calculator…**. The dialog opens on **Configuration** **Simple: uniform load**, with **Input Units** set to **Metric (SI)**.
2. Type the **Beam Length (L)** in metres, here 4, and the **Distributed Load (w)** in kN/m, here 10.
3. Type the **Modulus of Elasticity** in GPa, here 200, the **Moment of Inertia** in cm⁴, here 8000, and the **Section Modulus** in cm³, here 800.
4. Read the results at the foot of the dialog. Each one changes as you type.

   ![The Simple Beam Calculator with its values typed in, and the results at the foot: reactions of 20 kN, a bending moment of 20 kN·m, a stress of 25 MPa, and a deflection of 2.08333 mm](img/work-out-a-beam-load-and-deflection-1.webp)

## Tips

- This reports the editor's calculator. It is not a substitute for a structural check.

- For a simple beam under a uniform load the figures are the usual ones: each reaction is wL/2, the greatest bending moment wL²/8, and the greatest deflection 5wL⁴/384EI. The example gives 20 kN, 20 kN·m and 2.08 mm.
