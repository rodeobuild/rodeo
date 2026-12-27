---
title: Check the load on a rig
summary: Give each hanging position a capacity, then read the total weight it carries and whether it is over capacity.
kind: how-to
area: stage
level: intermediate
time: 3 min
menu: Stage › Loads and Power › Load Check…
keywords: load check, rigging load, weight limit, capacity, hanging position, batten load, truss load, safe working load
related: set-up-a-hanging-position-for-lights, show-point-or-spread-load-on-truss, balance-power-across-circuits
---

**Load Check** adds up the weight of the lights on each hanging position, with the weight of its pipe, and compares it with the capacity you give the position. It is a quick way to see which position is near its limit before you hang the rig.

## Steps

1. Hang lights on a position, as in [Set up a hanging position for lights](set-up-a-hanging-position-for-lights.md). This drawing has two lights on **Electric 1**, a pipe 6 m long.
2. Choose **Stage › Loads and Power › Load Check…**. Each position is a row. Before you give it a capacity, its **Status** reads **No capacity set**.

   ![The Load Check window with the row for Electric 1 and no capacity set](img/check-the-load-on-a-rig-1.webp)

3. Click the **Capacity (kg)** cell in the **Electric 1** row, type `40`, and press <kbd>Enter</kbd>.
4. Read the row. **Total** is the lights and the pipe together. **Use %** is that total as a share of the capacity, and **Status** reads **OK**. Above 100 %, the status reads **Over capacity** and the percentage turns red.

   ![The Load Check row for Electric 1 with capacity 40 kg, 76 percent used, and status OK](img/check-the-load-on-a-rig-2.webp)

## Tips

- Change **Pipe weight** at the top of the window to the weight per metre of your pipe. The default is the weight of a schedule 40 pipe.
- Click **Export CSV** to keep the table.
- If you have drawn a truss or pipe, the window lists it first, with the lights that hang on it, its hoists and what each one carries. Click its row to see it drawn to scale. Steps 2 to 4 above are for positions with no truss drawn.

## Limits

- It is a planning check, not an engineer's calculation. It does not check cable, shackles, bridles or dynamic loads, and a qualified rigger must sign off the hang.
