---
title: Run a Python script on the drawing
summary: Open the Run Script window, run the Python script in it on the open drawing, and undo everything it drew in one step.
kind: how-to
area: scripting-plugins
level: intermediate
time: 3 min
menu: Tools › Plug-ins › Run Script…
keywords: python script, run python, vectorworks python, vs module, run script, macro, script on drawing
related: write-script-that-draws-grid-of-posts, export-a-drawing-as-a-script
---

Rodeo runs Python written for Vectorworks on the open drawing. You write the script in the **Run Script** window, press **Run**, and the shapes it draws appear in the drawing. Use this when you want to repeat a drawing task that is too fiddly to do by hand.

## Steps

1. Choose **Tools › Plug-ins › Run Script…**. The submenu opens from **Plug-ins** in the Tools menu.

   ![The Tools menu with Plug-ins open and Run Script… picked out](img/run-a-python-script-on-the-drawing-1.webp)

2. The **Run Script** window opens with a short script in it. It imports `vs`, the module of Vectorworks' calls, then draws five circles in a row. Leave it as it is.

   ![The Run Script window with the sample script and the Run button picked out](img/run-a-python-script-on-the-drawing-2.webp)

3. Click **Run**, or press <kbd>⌘</kbd><kbd>Enter</kbd>. The first run takes a little longer, because Python is fetched, about 11 MB. The window's grey log says what happened.

   ![The log under the script: Drew 5 circles, and Done: 5 changes, one undo step](img/run-a-python-script-on-the-drawing-3.webp)

4. Close the window with **×**. The five circles are in the drawing.

   ![The drawing with five circles in a row](img/run-a-python-script-on-the-drawing-4.webp)

## Tips

- The script's changes are applied when it ends, as one undo step. Press <kbd>⌘Z</kbd> once and all five circles go. A script that fails or is stopped changes nothing.
- Change the number in `range(5)` and run again to draw more or fewer circles. Each run is its own undo step.
- **Open…** loads a `.py` or `.vs` file, and **Save** keeps the script as one. **Calls** lists the calls Rodeo has.
- Run the same script from a palette with a double-click: see **Window › Script Palettes** in the [Scripts](../guide/scripting.md) page of the guide.

## Limits

- Rodeo has more than 1,100 of Vectorworks' 3,250 calls. A call it lacks says so by name, and most of the missing ones are for NURBS, textures, viewports and roofs.
- Scripts have no network, so a script cannot fetch anything from the internet.
