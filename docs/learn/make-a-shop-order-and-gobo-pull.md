---
title: Make a shop order and gobo pull list
summary: Generate the shop order, with each instrument type's count, wattage and weight, and the gobo pull, with the gobos to pull and the units that use them.
kind: how-to
area: stage
level: intermediate
time: 4 min
menu: Stage › Lighting Paperwork › Generate Paperwork…
keywords: shop order, gobo pull, lighting order, gobo list, instrument count, lighting weight, wattage total, rental order
related: make-an-instrument-schedule-from-your-lights, make-a-gel-cut-list-per-position, make-a-channel-and-dimmer-hookup-list
---

Before a show, the shop orders the lights and pulls the gobos from stock. **Generate Paperwork…** writes two reports for that from the lights in the drawing: the **Shop Order**, with how many of each instrument type you need, their wattage and weight, and the totals, and the **Gobo Pull**, with each gobo, how many, and the units that use it.

## Steps

1. Give the lights their **Gobo**. Click a light, type **Gobo** in **Filter by name** in **Object Info**, then type the gobo's name, such as **Leaves**. Leave a light with no gobo blank, and it is left off the gobo pull. In these steps, lights 1 and 2 have **Leaves** and lights 3 and 4 have **Brick**.
2. Choose **Stage › Lighting Paperwork › Generate Paperwork…**. Untick the schedules and any other reports you do not need. Tick **Shop Order** and **Gobo Pull**.

   ![The Generate Paperwork dialog with Shop Order and Gobo Pull ticked and marked](img/make-a-shop-order-and-gobo-pull-1.webp)

3. Click **OK**. Both worksheets are made in the Resource Manager.
4. Choose **Tools › Reports › Edit Worksheet…**, and pick **Shop Order** in the drop-down at the top of the window. Each row is an instrument type, with its **Count**, **Wattage**, **Total Wattage**, **Weight (kg)** and **Total Weight (kg)**. The last row is the total.

   ![The Edit Worksheet window showing the Shop Order, with four Profile 26° lights and their totals](img/make-a-shop-order-and-gobo-pull-2.webp)

5. Pick **Gobo Pull** in the drop-down. Each gobo is a row, with its **Count** and the **Units** that take it, by unit number, and the **Instrument Types**.

   ![The Edit Worksheet window showing the Gobo Pull, with Brick on units 3 and 4 and Leaves on units 1 and 2](img/make-a-shop-order-and-gobo-pull-3.webp)

6. Click **Cancel** to close the window without changes.

## Tips

- The shop order has one row for each instrument type. To see several rows, swap some lights for another type with **Stage › Lighting › Replace Lighting Devices…**.
- Gobos are matched by their name without regard to capitals, so **leaves** and **Leaves** are one pull.
- Generating again replaces the worksheets made before. One undo takes the whole set away.
- The worksheets do not follow later changes to the lights. Change a gobo or a type, then generate again.
