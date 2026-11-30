---
title: Manage installed plug-ins
summary: Turn a plug-in on or off, run it, and see where its command appears, from the Plug-in Manager.
kind: mini
area: scripting-plugins
level: beginner
time: 2 min
menu: Tools › Plug-ins › Plug-in Manager…
keywords: plug-in manager, installed plug-ins, turn on plug-in, javascript plug-in, enable plug-in, count by class
related: concept-plugins-what-runs, run-a-script-from-a-script-palette
---

The **Plug-in Manager** lists the plug-ins installed in Rodeo. Turn them on or off, run them, edit them or remove them here. They stay in this browser.

## Steps

1. Choose **Tools › Plug-ins › Plug-in Manager…**.

   ![The Plug-ins submenu of the Tools menu, with Plug-in Manager picked out](img/manage-installed-plug-ins-1.webp)

2. In the **Plug-ins** window, tick the box beside **Count by Class**. Its row says **On. Menu: Count by Class**.

   ![The Plug-ins window with Count by Class ticked and its Run button picked out](img/manage-installed-plug-ins-2.webp)

3. Click **Run** on its row. The plug-in's editor opens and runs it, and an alert gives the count of objects in each class on the active layer. Click **OK**, then **Close**.

4. Click **Done**. The command is now in the top-level **Plug-ins** menu, under **Count by Class**.

## Tips

- **Edit** opens a plug-in's code. **Export** saves it as a `.js` file to keep a copy, which you should do before **Delete**, since that removes it from this browser.

## Limits

- A plug-in runs code you did not write, so turn on only the ones you trust.
- These are Rodeo's own plug-ins. Vectorworks plug-ins are managed from **Plug-ins › Vectorworks Plug-ins › Manage…**.
