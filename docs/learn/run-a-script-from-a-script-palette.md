---
title: Run a script from a script palette
summary: Double-click a script in a script palette to run it on the open drawing, and undo everything it drew in one step.
kind: how-to
area: scripting-plugins
level: beginner
time: 2 min
menu: Window › Script Palettes
keywords: run script palette, double-click script, one click script, run python script, script palette undo, script shortcut
related: keep-scripts-in-a-palette, run-a-python-script-on-the-drawing, concept-plugins-what-runs
---

Once a script is in a script palette, running it takes one double-click. The script runs on the drawing that is open, and what it draws is one undo step. This page uses the palette from [Keep scripts in a palette for one-click use](keep-scripts-in-a-palette.md), which has the script **Four Rectangles**.

## Steps

1. Find **Four Rectangles** in the **Script Palettes** palette, under the name of its palette, **Drawing Helpers**. The **Py** before it means a Python script.

   ![The Script Palettes palette with Four Rectangles picked out under Drawing Helpers](img/run-a-script-from-a-script-palette-1.webp)

2. Double-click **Four Rectangles**. The script runs on the open drawing, and four rectangles appear in a row. The first run may take a little longer, while Python loads.

   ![The drawing with four rectangles in a row, drawn by the script](img/run-a-script-from-a-script-palette-2.webp)

3. Press <kbd>⌘Z</kbd>. All four rectangles go in one step.

## Tips

- Select the script's row and press <kbd>Enter</kbd> to run it without the mouse.
- Right-click the script and choose **Run** to do the same from the menu.
- If the script fails, an alert shows the line that went wrong. The drawing is not changed by a script that fails.

## Limits

- A script in a palette runs on the open drawing only. It cannot be run on a file that is not open.
- A script that calls one of the calls Rodeo lacks stops and names it. See [What Vectorworks plug-ins and scripts can and can't do](concept-plugins-what-runs.md).
