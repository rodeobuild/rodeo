---
title: Check your lights against a vendor inventory
summary: Place your lights, make an inventory from them, and see how many of each the drawing uses against the stock you hold or hire.
kind: how-to
area: stage
level: intermediate
time: 5 min
menu: Stage › Lighting Paperwork › Inventory and Equipment List…
keywords: inventory, equipment list, vendor stock, hire stock, lighting stock, remaining, check equipment, lights in stock
related: make-an-instrument-schedule-from-your-lights, choose-the-lighting-paperwork-a-show-needs, plan-a-small-theatre-lighting-plot
---

Before a show, you need to know whether the lights in your plot are in stock, either in your own store or from a hire company. **Inventory and Equipment List** sets the lights in the drawing against one or more inventories and shows what is left after the show uses them.

In this tutorial you will draw four lights, open the list, make an inventory from the drawing, and read what remains.

## Steps

1. Click the tool sets button in the top bar, and choose **Rigging › Lighting Device**. Click at 0, 0 and then at 0, -3000 for the first light. Do the same at 1500, 0, 3000, 0 and 4500, 0. Choose the **Select** tool.
2. Choose **Stage › Lighting Paperwork › Inventory and Equipment List…**. The **Symbols and Parts** tab lists each kind of light in the drawing, with its **In Use** count.

   The picture shows four **Profile 26°** lights. There is no inventory yet, so **Remaining via all in use inventories** is red at -4.

   ![The Inventory and Equipment List with four Profile 26° lights in use and no stock, so the remaining count is -4 in red](img/check-your-lights-against-a-vendor-inventory-1.webp)

3. Click the **Manage Inventories** tab, and click **New Inventory from File…**. The dialog asks for an **Inventory Name**. Type `Hire stock` and click **OK**.

   Rodeo makes the inventory from the drawing's equipment. Each item's count in the drawing becomes its stock, so the new inventory holds four **Profile 26°**.

4. Tick the **Use** box of the new inventory. An inventory counts only when it is ticked.

   ![The Manage Inventories tab with the Hire stock inventory ticked to Use and showing 4 Profile 26° in stock](img/check-your-lights-against-a-vendor-inventory-2.webp)

5. Click **Symbols and Parts**. The **Remaining via all in use inventories** count is now 0, and the **Total via all in use inventories** is 4. The stock covers the plot exactly.

   ![The Symbols and Parts tab with 4 in use, 4 in stock and 0 remaining](img/check-your-lights-against-a-vendor-inventory-3.webp)

## Tips

- Change the stock on the **Manage Inventories** tab to check a smaller or larger hire. Select the inventory to show its items, then type a new number in **Stock in highlighted inventory**.
- **Import…** and **Export…** on the **Manage Inventories** tab move an inventory in and out of a file.
- **Create Equipment List Worksheet…** and **Create Equipment List Report…**, on the **Symbols and Parts** tab, put the list into the drawing as a worksheet or a report.

## Limits

- The stock is the count you give or the count in the drawing. Rodeo does not connect to a vendor's own stock system.
- An inventory counts only the items it holds. Lights in the drawing that the inventory does not name are not checked against it.
