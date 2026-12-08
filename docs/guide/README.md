# Rodeo user guide

How to use Rodeo, the drawing and 3D modelling app at [rodeo.build](https://rodeo.build). Each page covers one area of the app, menu by menu and tool by tool, and says plainly where Rodeo still differs from Vectorworks.

## Getting around

- [Files: opening, saving and tabs](files.md): the start screen, opening and saving drawings, autosave, accounts and signing in, tabs, new drawings and templates, units and file information, sharing and embedding drawings, the Gallery, and the desktop app for macOS, Windows and Linux.
- [Branches, compare and merge](branches.md): branches of cloud drawings, comparing versions, merge requests and blame.
- [The workspace](workspace.md): the window's layout, the Agents panel, zooming and panning, snapping, the grid and rulers, preferences, palettes and workspaces, Work Like (Rodeo laid out as Archicad, AutoCAD, Illustrator, Photoshop, Revit, Rhino, SketchUp or Vectorworks), view panes, the menus at a glance and utilities.
- [Layers and classes](layers-classes.md): design and sheet layers, classes, visibility, the Organization dialog, saved views, and class and layer mapping.
- [Importing, exporting and printing](import-export.md): printing and PDF; DXF, DWG, PDF and images in and out; 3D models in and out (Rhino, SketchUp, Archicad, Revit, IFC, STEP, SolidWorks, Inventor, FreeCAD, Fusion 360, NX, Creo and mesh formats); shapefiles and worksheets; picking the version an export is written in; a live link to Blender.

## Drawing and editing

- [Drawing, text and attributes](drawing.md): lines, shapes and curves, text and notes, attributes, fills and hatches, line types and markers.
- [Dimensions and measuring](dimensions.md): dimensions, GD&T and welding symbols, and measuring with the tape measure and protractor.
- [Selecting and editing](editing.md): selecting, moving and reshaping, copy and paste, duplicating, groups, arranging and aligning, trimming and clipping, composing and converting, and right-click commands.
- [Pictures: painting, selecting, adjusting and layers](pictures.md): editing the pixels of pictures with Photoshop's painting, retouching and selection tools, adjustments, filters, image size and canvas commands, layers with blend modes, opening and saving Photoshop documents (.psd, .psb), figures to design costumes on, and agents that paint.
- [Symbols and plug-in objects](symbols-plugins.md): symbols, the Resource Manager, plug-in objects, Vectorworks plug-ins (.vsm, .vst, .vso), data records and textures on objects.

## 3D

- [3D view, lights and rendering](3d-view-rendering.md): opening the 3D view and moving around, views and display, lights, cameras and the sun, rendering and the material library, Render Studio, Render and its queue, and working planes.
- [3D modelling](3d-modeling.md): extrudes and sweeps, solids and booleans, sections, surfaces and meshes, the 3D Power Pack and the 3D Modeling tool set.

## Documents

- [Sheets, viewports and worksheets](sheets.md): viewports and data visualisation, worksheets, schedules that follow the drawing and reports, title blocks and section lines.

## Disciplines

- [Architecture: walls, doors, slabs and roofs](architecture.md): walls and wall types, curved walls, doors and windows with their numbers and hardware, slabs, roofs, stairs, columns, railings and the other building objects, editing in 3D, spaces and framing.
- [Studies: sun, moon, tides, ground and climate](studies.md): the Study Gallery, looks and palettes, animating a study and exporting it as a GIF or video, sun paths, sun sections and shadow plans from the model, daylight, moon phases and paths, tide charts and levels, soil profiles and ground sections, wind roses and climate charts.
- [Site and landscape](site.md): site models and grading, massing models, planting and hardscape, roads and parking, existing trees and surveys, GIS and Site Context.
- [Interiors and furniture](interiors.md): kitchens, bathrooms and furniture in 3D, tables and seating, furniture and fixtures, ceiling grids, railings, cabinets and countertops.
- [MEP: piping, ducts, electrical and irrigation](mep.md): piping, ducts, electrical devices and calculations, and irrigation.
- [Detailing, machine parts and fasteners](detailing-machine.md): the Detailing tools, gears, bearings, springs, fasteners, holes and the Machine Design calculators.
- [Stage, lighting and rigging](stage.md): the Stage menu, event design, rigging, lighting devices and their paperwork, photometrics and cameras.
- [ConnectCAD: signal flow and racks](connectcad.md): schematic tools and commands, reports, rack layouts, cable routing and settings.

## Automating

- [Scripts](scripting.md): running Python and Vectorscript scripts, their files, preferences and dialogs, reading Marionette networks, exporting a drawing as a script, and the format library and command line.
- [Plug-ins from other programs](plugins.md): installing and running AutoCAD LISP programs with their dialogs, SketchUp extensions with their windows, toolbars and tools, and Rhino Python scripts, and what can't run.

## Reading this guide

- Menu commands are written as **File › Import › Import DXF…**: the menu, any submenu, then the command.
- Keyboard shortcuts are shown as on a Mac, such as <kbd>⇧⌘J</kbd>. On Windows and Linux, <kbd>⌘</kbd> is <kbd>Ctrl</kbd>, <kbd>⌥</kbd> is <kbd>Alt</kbd> and <kbd>⇧</kbd> is <kbd>Shift</kbd>.
- Tools are named with their tool set, such as the **Wall** tool (Building Shell tool set).
- **Limits:** at the end of a section says what Rodeo doesn't do yet, or does differently from Vectorworks.

This guide is also on the web at [rodeo.build/guide](https://rodeo.build/guide), and in the app: **Help › User Guide** opens it in a new tab.

## Tutorials

The guide says what each command and tool does. The tutorials at [rodeo.build/learn](https://rodeo.build/learn) show how to do one task at a time, step by step with pictures taken in the editor: short ones on a single tool, how-tos on a task, and whole projects from a blank page.

- **Help › Tutorials** opens them in a new tab.
- **Edit › Search Everything…** lists them under **Tutorials**: type what you want to do.
- An agent looks them up when you ask it how to do something, and answers with the steps and a link.

Rodeo is young, and files it writes have not yet been opened in Vectorworks. Keep your originals and check edited copies in Vectorworks or the free Vectorworks Viewer before relying on them.

Found something wrong or missing? Use **Help › Report a Bug…** in the app, or open an issue on [GitHub](https://github.com/rodeobuild/rodeo/issues).
