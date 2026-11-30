---
title: Balance lighting power across the three phases
summary: Open Power Balance, see how the lights load each phase of the supply, and balance them so no phase carries much more than the others.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: Stage › Loads and Power › Power Balance…
keywords: power balance, phase balance, three phase, lighting load, L1 L2 L3, supply, imbalance, neutral current
related: check-the-load-on-a-rig, set-dmx-addresses-for-a-rig, plan-a-small-theatre-lighting-plot, place-a-lighting-instrument-and-aim-it
---

A lighting rig draws from a supply, and on three phases its lights should share the load evenly. If most of them sit on one phase, that phase carries the current, and the neutral carries what does not cancel. **Power Balance** adds up the watts of each light, puts each one on a phase, and shows how much each phase carries.

## Steps

1. Choose **Stage › Loads and Power › Power Balance…**. The window opens on a table of the lights. Each row is a light by its unit and channel, such as **Unit 1, Ch 1**, with its **Watts**, its **Amps** and its **Phase**.

   The picture below is the window before any light has a phase. Every light counts on **L1**, so **L1** carries all six, the imbalance is high, and a note in red says so.

   ![The Power Balance window with all six lights on L1, the L1 bar full, and a note that six loads have no phase yet](img/balance-power-across-circuits-1.webp)

2. Leave **Volts to neutral** at 230 V and **Supply** at 3 phases, or choose the ones your supply uses.
3. Click **Balance**. Rodeo puts the lights on **L1**, **L2** and **L3** so that the watts on each phase are as near equal as the lights allow, and saves the phases in the drawing.

   ![The Power Balance window after Balance: two lights on each of L1, L2 and L3, with three equal bars and an imbalance of 0.0 percent](img/balance-power-across-circuits-2.webp)

4. Read the bars and the notes. Each bar is a phase, with its watts and amps. **Imbalance** is the difference between the phases, and the window asks you to keep it under 10 percent.

## Set a phase by hand

To put one light on a phase, click its **Phase** cell in the table, type **L2** (or **L1** or **L3**), and press <kbd>Enter</kbd>. The picture shows the first light moved to **L2**, which makes the phases uneven again. Rodeo saves the phase in the drawing, and the bars and notes follow.

   ![The table with the first light moved to L2, so L2 carries three lights and the imbalance rises to 100 percent](img/balance-power-across-circuits-3.webp)

## Tips

- Balance again after you add or move lights. The phases are saved for each light, so the window keeps them until you change them.
- Lights with no phase yet count on **L1**, and the window tells you how many.

## Limits

- The watts are the instruments' ratings, not measured draw. Demand factors, cable runs and breakers are not checked, and the window says a qualified electrician should sign off the supply.
- The lights are balanced by their watts only.
- The balance is for planning. Check it against the supply you have.
