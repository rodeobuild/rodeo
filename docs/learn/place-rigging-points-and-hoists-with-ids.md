---
title: Place rigging points and hoists with IDs
summary: Place house rigging points and hoists with their IDs, and have each hoist give its X and Y from a named hoist origin.
kind: how-to
area: stage
level: intermediate
time: 4 min
tool: House Rigging Point and Hoist (Rigging)
keywords: rigging point, hoist, hoist ID, hoist origin, chain hoist, house rigging, rigging plot, hoist measurement
related: draw-a-truss-that-hangs-in-3d, set-up-a-hanging-position-for-lights
---

A rigging plan marks each point a load hangs from, and each hoist, with an ID the rigger can call out. **House Rigging Point** and **Hoist** draw those marks in plan. A hoist can also state its X and Y from a **Hoist Origin** you place, so every hoist is measured from the same point.

The steps place one origin, two rigging points and two hoists.

## Steps

1. Click the tool sets button in the top bar, choose **Rigging › Hoist Origin**, and click the point to measure from. The origin is called **Origin 1**.

2. Choose **Rigging › House Rigging Point**. Click **Tool preferences**, type `RP-01` in **ID**, and click **OK**.

   ![The House Rigging Point Preferences dialog with RP-01 typed in ID](img/place-rigging-points-and-hoists-with-ids-1.webp)

3. Click where the point hangs. Its ID is drawn beside it. Change **ID** to `RP-02` the same way, and click again.

4. Choose **Rigging › Hoist**. Click **Tool preferences**, then type `H1` in **Hoist ID**, tick **Show Measurement Label**, and type `Origin 1` in **Origin**. Click **OK**.

   ![The Hoist Preferences dialog with the ID H1, Show Measurement Label ticked and Origin set to Origin 1](img/place-rigging-points-and-hoists-with-ids-2.webp)

5. Click where the hoist stands. It shows its ID, and its X and Y from the origin. Change **Hoist ID** to `H2` and click for the second hoist.

   ![Two rigging points and two hoists in the plan, measured from Origin 1](img/place-rigging-points-and-hoists-with-ids-3.webp)

## Tips

- Leave **Origin** blank to measure from the drawing's own origin instead.
- The X and Y are worked out when a hoist is placed, so put the origin in place first.
- **Hoist Symbol Scale** makes the hoist's symbol larger or smaller. Its default is 1, which draws the motor 500 mm across.

## Limits

- Chains, weights, capacities and loads are not kept. The points and hoists are schematics, not library symbols.
