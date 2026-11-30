---
title: What scripts can and cannot do yet
summary: What Python and Vectorscript can do on a Rodeo drawing today, which Vectorworks calls are missing, and where to see the list.
kind: concept
area: scripting-plugins
level: intermediate
time: 4 min
menu: Tools › Plug-ins › Run Script…
keywords: vectorworks python limits, vs module calls, script limitations, vectorscript support, missing vs calls, what scripts can do
related: run-a-python-script-on-the-drawing, write-script-that-draws-grid-of-posts, see-what-a-script-prints
---

Rodeo runs Python and Vectorscript written for Vectorworks on the open drawing. Most of what a script does for a plan works: it can draw shapes, text and symbols, walk and change the objects, set classes and layers, and write records. Some Vectorworks calls are not in Rodeo yet, and a script that uses one says so by name.

## What works

- Drawing: rectangles, ovals, arcs, polygons, polylines, text, and 3D extrusions, sweeps and solids.
- Changing objects that are already there: moving, turning, scaling, flipping, changing a shape's vertices, classes, layers and records.
- Walking the drawing and measuring what matches a search, such as the area of everything in one class.
- Dialogs that ask for a number or a string, and a file chooser for a script that reads a file.
- Undo: everything a script changes is applied when it ends, as one undo step. A script that fails changes nothing.

The list of calls Rodeo has is on the **Run Script** window. Click **Calls** to see it in the grey panel under the script.

![The Run Script window with the Calls button picked out](img/what-scripts-can-and-cannot-do-yet-1.webp)

![The list of calls under the script after Calls is clicked](img/what-scripts-can-and-cannot-do-yet-2.webp)

## What is missing

- About two thirds of Vectorworks' 3,250 calls are not in Rodeo yet. Rodeo has more than 1,100. The missing ones include NURBS, textures, viewports, IFC, roofs, stairs, Spotlight and site models.
- Walls: wall styles, components, symbols in walls and round walls are not available.
- Worksheets: a drawing with no worksheet cannot make one, and database rows and images in cells are not available.
- Mouse calls: GetMouse, MouseDown and TrackObject are not available.
- Scripts have no network. A script cannot fetch anything from the internet, and a call such as `OpenURL` opens a page in a new tab instead.
- Files: a script reads and writes files only through the chooser and a small stand-in folder that lasts for the run. A file is limited to 50 MB.
- Progress dialogs show nothing, and the script runs on.

## What to do when a call is missing

Rodeo names the call in the log and stops that script, so nothing it drew is kept. Do that part of the job in Rodeo's own tools. [See what a script prints](see-what-a-script-prints.md) shows where that message appears.

## Limits

- The list above is what the editor does today, and the call list is the reference for what a given script will reach.
- A solid fill (`FillPat(1)`, Vectorworks' Solid Background pattern) is drawn in its back colour in Rodeo and in Vectorworks, so `FillFore` alone shows nothing on it; set `FillBack`, or use `FillPat(2)` (Solid Foreground). [Write a script that draws a grid of posts](write-script-that-draws-grid-of-posts.md) sets the back colour.
