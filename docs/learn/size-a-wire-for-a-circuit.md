---
title: Size a wire for a circuit
summary: Work out the smallest copper or aluminum wire that keeps a circuit's voltage drop within a set percentage, from its amps, run and voltage.
kind: how-to
area: mep
level: intermediate
time: 3 min
menu: AEC › MEP › Conductor Sizing Calc…
keywords: wire size, wire gauge, voltage drop, AWG, kcmil, conductor sizing, circuit wire, cable size
related: size-a-conduit-for-its-wires, draw-a-pipe-run-with-its-fittings
---

The **Conductor Sizing Calc…** dialog works out the wire a circuit needs. Give it the current, the length of the run and the voltage, and it finds the smallest wire that keeps the voltage drop within the percentage you set. It needs no drawing, so it works on a blank page. It reports what the editor's calculator shows and is not a substitute for a code check.

## Steps

1. Choose **AEC › MEP › Conductor Sizing Calc…**. The Conductor Sizing Calculator opens, set to find the **Wire Size**.

   ![The AEC menu with MEP open and Conductor Sizing Calc picked out](img/size-a-wire-for-a-circuit-1.webp)

2. Leave **Calculate** on **Wire Size**, **Phase Factor** on 2 for a single-phase run, and **Type** on **Copper**.

3. Type **20** in **Amps**, **100** in **Length (ft.)** and **120** in **Voltage**. This is a 120 V single-phase circuit of 20 A over a one-way run of 100 ft.

4. Leave **Voltage Drop** on **Percentage** and type **3** in the field beside it, for a drop of no more than 3% of the voltage.

   ![The calculator with 20 amps, 100 feet, 120 volts and a 3% drop, and the next size up shown as 8 AWG](img/size-a-wire-for-a-circuit-2.webp)

The answer is in the box at the foot of the dialog. **Sectional area of the wire** is the area the run needs in circular mils, 14333 here. **Next size up** is the size to buy, 8 AWG. **Nearest AWG (rounded, may be too small)** is the gauge nearest to that area on the AWG scale, 9 here, which can be a size too small, so read **Next size up** for the wire to use.

## Tips

- Change **Calculate** to find something else from the rest: the **Voltage Drop**, the **Amps** the run can carry at that drop, or the **Length of Run**. The field that gets the answer is greyed.
- **Temperature (°C)** is 75 by default. Change it to the wire's operating temperature, and the resistivity follows from **Alpha**.
- Choose **Aluminum** under **Type** and the resistivity and alpha change to aluminum's values.
- For a size that is not listed, choose **Other** under **Size** and type the area in **Sectional area, cmil**.

## Limits

- The wire list runs from AWG 18 to 4/0, then 250 to 1000 kcmil. The resistivities and the AWG areas are worked out by formula, not read from a table of wires.
- Vectorworks' database of manufacturers and part numbers is not here.
- The ampacity answer is the current at which the run drops the voltage you set. It is not a rating from an ampacity table, so check the wire against the code.
