---
title: What Vectorworks plug-ins and scripts can and can't do
summary: The four ways Rodeo runs code on a drawing (scripts, script palettes, Rodeo plug-ins and Vectorworks plug-ins), and what each one can and cannot do yet.
kind: concept
area: scripting-plugins
level: beginner
time: 4 min
menu: Tools › Plug-ins
keywords: vectorworks plug-in, vectorworks script, python script, vectorscript, plug-in api, script palette, what scripts can do
related: run-a-python-script-on-the-drawing, export-a-drawing-as-a-script, manage-installed-plug-ins, python-or-vectorscript-which-to-write
---

Rodeo can run code written for Vectorworks, and it has its own plug-ins. They sit in three menus, which is where the names of the four kinds come from. Knowing which one you want saves time, because each one stops at different things.

## The four kinds

**Scripts** are Python or Vectorscript written for Vectorworks, run once on the open drawing from **Tools › Plug-ins › Run Script…**. The script's changes are one undo step, and a script that fails changes nothing. Use one to repeat a drawing task, such as placing a row of objects. See [Run a Python script on the drawing](run-a-python-script-on-the-drawing.md).

![The Plug-ins submenu of the Tools menu, with Run Script and Plug-in Manager picked out](img/concept-plugins-what-runs-1.webp)

**Script palettes** keep scripts you use often. Choose **Window › Script Palettes › New Script Palette…** to make one, then double-click a script in it to run it. The palettes are kept in this browser, the same for every drawing.

![The Window menu with Script Palettes open and New Script Palette picked out](img/concept-plugins-what-runs-3.webp)

**Rodeo plug-ins** are JavaScript files that add commands to Rodeo's own **Plug-ins** menu. You manage them in **Tools › Plug-ins › Plug-in Manager…**, which turns each one on or off. A plug-in runs in its own worker, and it cannot reach the network except by asking you first. See [Manage installed plug-ins](manage-installed-plug-ins.md).

**Vectorworks plug-ins** are made with Vectorworks' Plug-in Manager. They are menu commands (`.vsm`), tools (`.vst`) and objects (`.vso`), written in Python or Vectorscript, and they are installed from **Plug-ins › Vectorworks Plug-ins › Install…**. Objects are placed with the Plug-in Insertion tool.

![The Plug-ins menu with Vectorworks Plug-ins open, showing Install and Manage](img/concept-plugins-what-runs-2.webp)

## What scripts can do

A script runs on about 1,100 of Vectorworks' 3,250 calls. Those cover most of what a drawing holds: shapes, text, symbols, layers and classes, records, worksheets, selection, moving and copying, and simple 3D solids. A script can also show the dialogs Vectorworks scripts use.

## What they cannot do yet

- About two thirds of Vectorworks' calls are missing. A script that calls one stops and names it. Most of the missing ones are for NURBS surfaces, textures, viewports, roofs and stairs.
- Scripts have no network. A script cannot fetch anything from the internet, and it cannot read a disk outside the files you choose.
- A plug-in whose script is encrypted, a plug-in built with the SDK (`.vlb`), and a plug-in that checks a Vectorworks licence number will not run.
- Marionette networks are read, not run.

## Which to use

Use a **script** for one job on one drawing. Put it in a **script palette** if you will run it again. Use a **Rodeo plug-in** when you want a command that stays in the menu. Use a **Vectorworks plug-in** when someone has given you one to install. The full list of calls and their limits is on the [Scripts](../guide/scripting.md) page of the guide.
