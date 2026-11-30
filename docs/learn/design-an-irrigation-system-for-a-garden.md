---
title: Design an irrigation system for a garden
summary: Lay out a garden's irrigation: a design zone, a water connection, a main and lateral, valve and controller, spray outlets and a filter.
kind: tutorial
area: mep
level: intermediate
time: 20 min
tool: Design Zone, Point of Connection, Pipe, Valve, Controller, Outlet, System Component, Hydrozone (Irrigation)
keywords: irrigation design, sprinkler layout, garden irrigation, lawn sprinklers, irrigation zone, water supply, hydrozone, irrigation controller
related: outline-an-irrigation-design-zone, mark-where-the-system-connects-to-water, draw-an-irrigation-main-or-lateral, fill-a-lawn-with-sprinkler-heads, draw-drip-line-to-planting-bed
---

This tutorial lays out an irrigation system for a lawn 6 m by 4 m. Water comes in at the left edge through a point of connection, runs along a main to a valve and controller, and branches into a lateral with spray outlets on it. A filter sits near the connection, and the shrub bed on the right is labelled with its water use. You finish with a plan of the whole system.

![The finished garden plan: the point of connection, the main and lateral, the valve and controller, three spray outlets, the filter, and the shrub bed](img/design-an-irrigation-system-for-a-garden-4.webp)

## What you need

- A drawing with the lawn in it. The pictures use a 6 m by 4 m rectangle filled green, drawn at the start of each script. Draw your own with the **Rectangle** tool, from (0, 0) to (6000, 4000) mm.
- The **Irrigation** tool set, chosen from the tool sets button in the top bar, beside **Save**.

## Stages

### 1. Outline the design zone

1. Choose **Irrigation › Design Zone** from the tool sets. Click **Tool preferences** in the mode bar, set **Zone Name** to **Front lawn**, and click **OK**.

   ![The Irrigation tool set with Design Zone, Point of Connection, Pipe, Valve and Controller marked](img/design-an-irrigation-system-for-a-garden-1.webp)

2. Drag from (500, 500) to (5500, 3500) mm. The zone is the area the system waters. Click **Select** to leave the tool.

### 2. Place the point of connection and the main

3. Choose **Irrigation › Point of Connection**, and click (300, 2000) mm on the lawn's left side. This is where the system meets the water supply.

4. Choose **Irrigation › Pipe**, press <kbd>1</kbd> for **Main**, then click (300, 2000) mm, click (5000, 2000) mm and press <kbd>Enter</kbd>. The main runs across the lawn, with its flow arrow in the middle.

### 3. Add the valve and controller

5. Choose **Irrigation › Valve** and click (1000, 2000) mm, on the main.

6. Choose **Irrigation › Controller** and click (1000, 800) mm, below the valve. Click **Select**.

### 4. Branch a lateral

7. Choose **Irrigation › Pipe**, press <kbd>2</kbd> for **Lateral**, then click (2000, 2000) mm on the main, click (2000, 3500) mm and press <kbd>Enter</kbd>.

### 5. Place the spray outlets

8. Choose **Irrigation › Outlet**. Click **Tool preferences**, set **Radius** to 1500 mm, and click **OK**.

   ![Outlet Preferences with Radius set to 1500 mm](img/design-an-irrigation-system-for-a-garden-2.webp)

9. Click (1000, 3000) mm, (3000, 3000) mm and (3000, 1000) mm. Each click places one spray outlet with its coverage circle. Click **Select**.

### 6. Add the filter and label the planting bed

10. Choose **Irrigation › System Component**, and click (600, 1500) mm to place the filter near the connection.

11. Choose **Irrigation › Hydrozone**. Click **Tool preferences**, set **Name** to **Shrub bed**, check that **Water Use** is **High**, and click **OK**.

    ![Hydrozone Preferences with Name set to Shrub bed and Water Use at High](img/design-an-irrigation-system-for-a-garden-3.webp)

12. Drag from (3300, 200) to (5800, 1900) mm. The hydrozone's label shows its name, method, water use and area. Click **Select** to leave the tool.

## Tips

- The outlets' coverage circles overlap where they meet. Use a smaller **Radius**, or move an outlet, to keep the circles inside the lawn.
- To fill a lawn with heads in rows, use the outlet's rectangular placement, as in [Fill a lawn with sprinkler heads in rows](fill-a-lawn-with-sprinkler-heads.md).
- For a planting bed with drip tubing, use the **Drip Outlet** tool, as in [Fill a planting bed with rows of drip line](draw-drip-line-to-planting-bed.md).

## Limits

- Rodeo draws the system. It does not work out flows, pressures or pipe sizes. A pipe's **Nominal Diameter** is a label only, so check the sizes against your own calculation.
- The pipes do not join up by themselves, and no catalogue products are used. Each part is a plan symbol, grouped, with its name.
