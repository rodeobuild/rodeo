# Layers and classes

This page covers design layers, sheet layers, stories and classes: making and editing them, their options and visibility, the Organization dialog, and saved views.

## Layers

### Design and sheet layers

Create design and sheet layers, rename them (double-click the name, or **Rename** on the right-click menu), set sheet titles, visibility (visible / grayed / hidden) and scale, drag them to reorder, and delete them.

Navigation's **Layers**, **Classes** and **Sheets** tabs open on the list. **New** and the bin are over it; the active layer's scale and elevation, and what the other layers or classes do, are under it. Everything else is in a row's **…**, which is its right-click menu.

### Layer options

Layer options, as Vectorworks has them:

- **Active Only**
- **Gray Others**
- **Gray/Snap Others**
- **Show Others**
- **Show/Snap Others**
- **Show/Snap/Modify Others**

Only the /Snap ones let the pointer snap to other layers, and only the last selects on them. They are in **View › Layer Options**, the View bar, the Navigation palette and the drawing's right-click menu, keyed <kbd>⌥⌘3</kbd> to <kbd>⌥⌘8</kbd>. The Navigation palette says them plainly: **Hide**, **Gray**, **Gray and snap**, **Show**, **Show and snap** and **Show and edit**.

### Layer scale

**Active Layer Scale…** (the right-click menu off any object) opens the Layer Scale dialog, with the usual architectural, engineering and metric scales or 1:n typed, for the active design layer or, with All Layers, every one.

### Layer elevation

A layer's objects rise and fall with its elevation. What Rodeo places on a design layer goes at its height above the layer plus the layer's elevation, as Vectorworks keeps it:

- a light, camera, extrude, imported model or symbol on the layer at its elevation and above
- a new wall, slab, plug-in object or Heliodon as high above the layer as the one it copies is above its own
- objects pasted or moved to a layer at another elevation as high above it as they were above theirs

A design layer's elevation and story are set in the [Organization dialog](#the-organization-dialog).

## Classes

### Creating and editing classes

Create, rename and delete classes (objects move to "None"), set their visibility, and use the same class options as the layer options (**View › Class Options**, keyed <kbd>⇧⌥⌘3</kbd> to <kbd>⇧⌥⌘8</kbd>).

### Class Style

Objects take their fill, pen colour, line style, weight and opacity from their class where the file says so (teal grid lines and bubbles, white counter tops, tag fills), and Object Info's "From class" ticks switch each one.

A hidden or grayed class hides or grays everything inside a plug-in or symbol of that class. A group's or wall's contents keep to their own classes, and None-class geometry inside a symbol or plug-in follows its container.

Pens set to None or weight 0 draw no outline, as Vectorworks prints them. Rounded rectangles draw, and text inside plug-ins (tags on turned objects) reads the right way up.

### Editing a class's attributes

In the Organization dialog's classes tab, **Edit…** (or a double-click), and **Edit Class…** on a class's right-click menu in the Navigation palette, set a class's:

- line weight, line style, pen and fill colours, fill style and opacities, which objects using the class style draw with
- RenderWorks texture, which objects textured by class show in 3D
- text style, which texts set to Class Text Style follow

### Class names with hyphens

A name with hyphens is a class under folders: `Architecture-Walls-Exterior` sits under Architecture › Walls. Up to four levels are used; a fifth hyphen stays in the last level's name.

With **Hierarchy** on (the default, kept in this browser), the Navigation palette's and the Organization dialog's classes show this as a tree with a disclosure triangle per folder. A folder's visibility control sets every class under it. The class menus (Object Info's Class and the View bar's active class) list the tree in order, with folders greyed. Turn Hierarchy off to see whole names in a flat list.

A new class is named "Class 1", not "Class-1", so it does not nest under a folder "Class".

### Picking several

In the Navigation palette and the Organization dialog, Cmd-click (Ctrl on Windows) adds or removes a row from the picks, and Shift-click picks the rows from the last one clicked to this one.

- **Edit Class…** on several classes changes what they share: a field they differ in shows "Varies" and stays as each class has it unless it is changed.
- **Edit Layers…** on several design layers sets their scale to one value (a blank field keeps each).
- **Page Setup…** on several sheets sets their page to one size.
- The visibility icon of any picked row, and the visibility items on the right-click menu, set it for all of them.

Each change made in the Navigation palette is one undo step. The Organization dialog applies its picks on OK, as it does the rest.

### Classes from objects

**Activate Class** and **Create Class Using Object Attributes…** are on the right-click menu on an object, selected or not. The first makes the object's class the active class.

The second asks a name for a new class (with Edit properties after creation to change its attributes first), gives it the object's fill, pen, line style, weight and opacities, and puts the object in it taking them from the class. One undo step.

**Update Class Attributes from Object…** (the same menu) gives a class already there the object's fill, line style, pen colour, line weight or opacity, those ticked, and with Assign puts the object in the class taking them from it. One undo step.

## Visibility

### Visibility lists

The View bar's layer and class visibility lists show each design layer or class as visible, grayed or hidden. They are searchable, a column head sets every listed row, and each change is one undo step.

A drawing opens on its first visible design layer that holds objects. A file can be saved with every design layer hidden, which Vectorworks allows because it always shows the active layer: such a drawing opens on the first layer that holds objects, so it never opens blank.

### The Visibility tool

The **Visibility** tool (the **Select** group): click an object to show, gray or hide its class (1) or its layer (2): Show 3, Gray 4, Hide 5.

Option-click sets every other class or design layer instead, which leaves the one clicked alone on screen when hiding. The active layer stays shown. Each click is one undo step.

## The Organization dialog

**Tools › Organization…** (<kbd>⇧⌘O</kbd>) lists the classes, design layers and sheet layers on three tabs. Each is a dense searchable table of:

- visibility (a column head sets every listed row)
- name
- a design layer's scale or a sheet's title
- the object count

The tabs have New, Delete and the design layers' stacking order (**Move Up**, **Move Down**), and **Edit…** (or a double-click) for a class's attributes (see [Editing a class's attributes](#editing-a-classs-attributes)). Design layers also have their elevation and story there.

A fourth tab lists every viewport with its sheet, kind, and name and scale to edit.

Nothing changes until OK, which applies it all as one undo step.

### Stories and levels

A Stories tab names, suffixes, raises, adds and deletes the stories (a story's layers move with its elevation).

Its **Levels…** sets a story's levels: each a level type, an elevation above the story and the design layer at it, which sits at the story's elevation plus the level's. Levels can be added and removed.

The Navigation palette's Stories tab does the same with its **Edit…**, where each story's layers and levels are listed under it. The line under a layer there gives its elevation relative to the story (+ above it, - below it: a layer at 0 under a story at 3000 mm reads -3000 mm), not its elevation in the drawing; that is the Elevation box on the Layers tab.

### Saved views tab

A fifth tab adds the current view, renames, deletes and reorders the saved views and sets which restore visibility. They are outside the undo step, and saved in a `.rodeo` file with the drawing. In other formats they are kept in this browser.

## Duplicating layers and classes

**Duplicate** is on the right-click menu on a layer or class in the Navigation palette, and a button in the Organization dialog:

- A layer comes with its scale, elevation, view or page and a copy of everything on it, just after it in the stacking order.
- A class comes with its attributes, texture, text style and visibility.

The copy is made active, with its name ready to edit.

## Saved views

Saved views save the zoom, active layer and class, layer/class options and visibilities, and restore them per file. The View bar holds them.

**View › Save View…** names the current view and whether opening it restores layer and class visibility.

A view saved while the 3D view shows keeps its camera, and opens in 3D looking through it. The lists mark it **3D**. A view saved in 2D opens in 2D.

A view saved while the clip cube is on, or in 3D, also keeps the cube: opening it sets the cube to the view's (on, or off). A view with no cube kept leaves the cube as it is.

**Limits:** a 3D view doesn't keep its render mode or lighting.

## Class and Layer Mapping

**Class and Layer Mapping** (Tools menu) gives each class and design layer the name it's to have:

- a new name renames it
- another's name merges it with that one
- a blank deletes it with its objects

Vectorworks' mapping files load and save.

To rename many classes, layers or stories at once, see Batch Rename in [The workspace](workspace.md#batch-rename).
