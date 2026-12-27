# Plug-ins from other programs

This page covers running plug-ins written for other CAD programs in Rodeo: AutoCAD's AutoLISP programs with their dialogs and scripts, SketchUp's Ruby extensions with their windows, toolbars and tools, and Rhino's Python scripts, RhinoScript files and Grasshopper definitions. Vectorworks' own plug-ins are on the [Symbols and plug-in objects](symbols-plugins.md#vectorworks-plug-ins) page, and scripts written for Vectorworks on the [Scripts](scripting.md) page.

The plug-ins run in this browser, on the drawing in front. Nothing is uploaded. A plug-in is code someone else wrote: only install ones you trust.

What each program's plug-ins can use, and how much of it Rodeo runs so far, is listed row by row in the [plug-in ledger](../plugins/README.md).

## Installing

### Install Plug-in…

**Plug-ins › Install Plug-in…** takes plug-in files, alone or zipped. Dropping the files on the window does the same.

- **AutoCAD:** `.lsp` programs, with the `.dcl` dialog files and `.scr` scripts that come with them. Choose them together, or zip the folder.
- **SketchUp:** an `.rbz` extension, or a `.rb` script.
- **Rhino:** `.py` scripts that use `rhinoscriptsyntax`, RhinoScript `.rvb` files, and Grasshopper `.gh` and `.ghx` definitions.
- **Vectorworks:** `.vsm`, `.vst` and `.vso` plug-ins, as **Plug-ins › Vectorworks Plug-ins › Install…** takes them.

Files chosen together for one program are kept as one plug-in, with the pictures and data files beside them, since a plug-in reads the files it came with. Installed plug-ins stay in this browser.

A file that is compiled (`.fas`, `.vlx`, `.arx`, `.dll`, `.rhp`, `.gha`) or that its author encrypted (`.rbe`, `.rbs`, `.des`) is named with the reason and not installed: there is no script in it for Rodeo to run, and Rodeo never decodes a plug-in.

### Plug-ins from Other Programs…

**Plug-ins › Plug-ins from Other Programs…** lists what is installed, by program. **Turn Off** keeps a plug-in but stops loading it, and **Remove** takes it out of this browser.

### Plug-in Library…

**Plug-ins › Plug-in Library…** lists open-source plug-ins for AutoCAD LISP, SketchUp and Rhino. Pick a program, then **Install** on a plug-in. Rodeo reads its files from the author's public repository on GitHub, into this browser, and installs them as **Plug-ins › Install Plug-in…** does. Each entry gives the author, the licence and a **Source** link to the repository, and each is pinned to one commit, so the install is the version the list was made from.

**Limits:** Rodeo doesn't copy or host these plug-ins, so the first install needs a connection to GitHub's public mirror, jsDelivr. The list is short and written by hand; there is no way yet to add to it from Rodeo. Only install ones you trust: a plug-in runs on the drawing in front of it.

### Install from GitHub…

**Plug-ins › Install from GitHub…** installs the plug-ins in any public GitHub repository. Type `owner/repo`, `owner/repo/folder`, or paste a GitHub link to a repository, a folder or a file. Add `@` and a commit or tag to pick a version: `owner/repo@v1.2.0`. Before it installs, Rodeo lists the files it leaves out, such as compiled or encrypted ones and any over 2 MB.

**Limits:** with no version given, Rodeo takes the newest tag, or the `main` or `master` branch when there is no tag, so the files change when the author pushes. A branch with a slash in its name needs the GitHub link form. A repository is read up to 400 files and 20 MB: give a folder inside it when it is bigger. Rodeo doesn't check who wrote a plug-in.

## AutoCAD LISP

### Running a command

An AutoLISP program defines commands (`c:NAME`). Once it is installed, each one is listed under **Plug-ins › AutoCAD LISP**. With **View › Work Like › AutoCAD** on, a command also runs when its name is typed at the command line.

The program asks in the bar over the top of the drawing, as AutoCAD asks at its command line:

- For a point, click in the drawing. The click snaps as Rodeo's tools snap, and a rubber band follows the pointer from the point before. Or type coordinates: `10,20`, `@5,0` from the last point, or `@10<45`.
- For a number, a word or text, type it and press <kbd>Return</kbd>. A space ends it too, unless the program asked for text with spaces.
- Options show as buttons. Click one, or type its capital letters.
- For an object, click it. For several, click them or drag a window (left to right for what is inside, right to left for what it touches), then press <kbd>Return</kbd>. <kbd>⇧</kbd>-click takes one out.
- <kbd>Esc</kbd> cancels the command.

Everything a command does is one undo step.

The program works in the drawing's units, as it would in AutoCAD: inches in a feet-and-inches drawing, millimetres in a millimetre one. AutoCAD's layers are Rodeo's classes: a program that makes a layer makes a class, and `CLAYER` is the active class.

### What programs can use

- **The language:** the whole of AutoLISP's core, with numbers, lists, strings, `wcmatch`, `rtos` and `angtos`, error handlers, and files a program reads and writes (a file it writes is downloaded when the command ends).
- **The drawing:** `entget`, `entmake`, `entmod` and `entdel` for lines, circles, arcs, ellipses, polylines, text, points and block inserts; selection sets with `ssget` in its modes and filter lists; the layer and block tables; and AutoCAD's system variables.
- **The `command` function:** AutoCAD's commands by name, fed the way a program feeds them: LINE, PLINE, CIRCLE, ARC, RECTANG, POLYGON, ELLIPSE, TEXT, MTEXT, LAYER, COLOR, MOVE, COPY, ROTATE, SCALE, MIRROR, OFFSET, ERASE, FILLET, CHAMFER, EXPLODE, PEDIT, BLOCK, INSERT, UNDO and more, with `pause` for a point from you.
- **Dialogs:** a program's own dialogs (DCL) are drawn as Rodeo dialogs: edit boxes, buttons, lists, pop-up lists, toggles, radio buttons, sliders, images and image buttons, in their rows, columns and boxes.
- **ActiveX:** the `vla-` and `vlax-` functions over the drawing: model space's Add methods, an object's properties (layer, colour, points, radius, text), layers, blocks and selection sets, variants and safe arrays, and the `vlax-curve-` functions.
- **Temporary graphics:** `grdraw`, `grvecs` and `grread`.
- **Scripts:** a `.scr` file is listed as **Run** and its name: each line is what would be typed at AutoCAD's command line. A space or the end of a line is Enter, an empty line repeats the last command, and a name with spaces goes in double quotes.

Each open drawing has its own LISP, as each AutoCAD drawing does: a variable a program sets in one drawing isn't set in another.

**Limits:**

- Hatches, dimensions, leaders and attributes can't be made or read yet: a program that needs one stops with a message naming it.
- A polyline's curved parts are read back as their drawn points, so a bulge reads as 0.
- Only the world coordinate system: `trans` returns the point it was given, and UCS options other than World stop the program.
- TRIM, EXTEND, BREAK and HATCH aren't among the commands yet.
- `osnap` returns the point unchanged, and `textbox` is an estimate.
- Reactors can be set, listed and removed, so programs that set them load, but they don't fire yet.
- Dictionaries, extended data and LDATA last while the drawing is open; they aren't saved in it.
- A slide in a dialog's image (`slide_image`) isn't drawn.

## SketchUp

### Extensions

A SketchUp extension is Ruby. The first one installed fetches Ruby itself (about 9 MB, once), and the extensions load as SketchUp loads its Plugins folder. Their menu items are under **Plug-ins › SketchUp**, in the menus they asked for (Draw, Tools and so on; Extensions and Plugins items are at the top).

- **Message boxes and input boxes** are Rodeo dialogs, with the buttons, fields and drop-down lists the extension asked for.
- **HTML dialogs** (`UI::HtmlDialog`, and the older `UI::WebDialog`) open as windows over the drawing, showing the extension's own page with its styles, scripts and pictures. The page's buttons call the extension's Ruby and the Ruby calls back into the page, as in SketchUp. Drag a window by its title bar; its close button closes it.
- **Toolbars** show at the left of the drawing, with the extension's own icons.
- **Tools:** an extension's own tool takes the mouse and keys in the plan view, and draws its own guides and rubber bands over the drawing. Type a number and press <kbd>Return</kbd> for the tool's measurement. <kbd>Esc</kbd> cancels what the tool is doing; <kbd>Esc</kbd> again puts the tool away.
- **Files:** an extension reads the files it came with. A file it saves through a save panel is downloaded.

What an extension draws goes in the drawing as Rodeo objects: a face is a 3D polygon, an edge a 3D line, a group a group, and a mesh a mesh. SketchUp's layers (tags) are Rodeo's classes. Each menu item, toolbar button or window button is one undo step. Lengths are SketchUp's inches inside the extension, whatever the drawing's units, and show in the drawing's units.

**Limits:**

- Faces don't share edges as they do in SketchUp: each face is its own object with its own edges, and pushing a face makes a closed box of faces. An edge two faces share is found from both, but it isn't one object, so an extension that changes a shared edge changes one face.
- A group has no placement of its own: moving or turning a group moves its contents. Component instances are drawn as groups, so changing a definition doesn't change the instances already placed.
- Materials are colours: textures aren't shown. Scenes, styles and shadow settings are kept for the extension to read back but change nothing on screen.
- Tools work in the plan view, not the 3D view, and snap as Rodeo snaps rather than by SketchUp's inference.
- Attribute dictionaries last while the page is open; they aren't saved in the drawing.
- Extensions that check an Extension Warehouse licence are told there is none. Extensions that need the network, the Windows registry or other programs fail where they ask for them.
- Ruby runs on the page itself, so an extension that never finishes freezes the tab, as it would freeze SketchUp.

## Rhino

### Python scripts

A Rhino Python script (one that imports `rhinoscriptsyntax`, `scriptcontext` or `Rhino`) runs in the same Python that runs Vectorworks scripts. Installed scripts are listed under **Plug-ins › Rhino**, and **Plug-ins › Run Script…** runs one from a file or typed in.

The script asks as Rhino asks: for a point or an object in the bar over the top of the drawing, and for a number, text or a choice in a dialog. Its message boxes, list boxes and Eto forms are Rodeo dialogs.

The script works in the drawing's units. Rhino's layers are Rodeo's classes. A script written for Rhino 5 to 7 (Python 2) is converted as it loads. What the script changes is applied when it ends, as one undo step, and a script that fails changes nothing.

**Limits:**

- Rhino's curves and surfaces are drawn as Rodeo's lines, arcs, polylines, 3D polygons and meshes: there are no NURBS objects, so a curve through points is drawn as a polyline along it.
- A call Rodeo doesn't have yet stops the script with its name. The [ledger](../plugins/rhino.md) lists which are in.
- A script can't start Rhino's own commands by name (`rs.Command`), beyond a few that only select or deselect.

### RhinoScript

A RhinoScript file (`.rvb`, written in VBScript) is listed under **Plug-ins › Rhino** like a Python script. Rodeo translates it to Python as it loads and runs it with the same Rhino calls, so its prompts, its drawing and its one undo step are as for a Python script.

**Limits:** the translation covers the VBScript that scripts are usually written in: subs and functions, `If`, `For`, `For Each`, `Do` and `While` loops, `Select Case`, arrays and the common string, number and date functions. A file that uses classes, `Execute`, or Windows objects other than a dictionary stops with the line it stopped at.

### Grasshopper definitions

A Grasshopper definition (`.gh` or `.ghx`) is listed under **Plug-ins › Rhino** as **Open** and its name. It opens a panel with the definition's inputs: its sliders, toggles, value lists, text panels and colour swatches, under the names of the groups they are in.

- **Run** solves the definition and draws what its end components give, in the class **Grasshopper**, grouped under the definition's name. Running again replaces what the run before drew.
- **Run as I change a setting** runs each time a slider or another input changes.
- The line at the top says how many components the definition has and how many can't run yet. **Components that can't run yet** lists them by name; what follows from them is left out, and the rest still runs.

Each run is one undo step. Python script components in the definition run as Rhino Python scripts do.

**Limits:**

- Rodeo runs the standard components for numbers, lists, data trees, vectors, points, planes, curves, transforms, meshes and simple surfaces. The [ledger](../plugins/rhino.md#grasshopper) lists them. Components from add-ons (Kangaroo, Weaverbird, Lunchbox and others), C# script components and clusters don't run.
- A definition that starts from objects picked in a Rhino drawing has nothing to start from here: only what is stored in the definition file is read.
- Curves are polylines and surfaces are meshes, as for scripts, so a loft is straight between its curves and a pipe has flat sides.
- The definition's canvas isn't shown, and a definition can't be edited.

## What can't run

- **Compiled plug-ins:** ObjectARX and .NET add-ins for AutoCAD, `.rhp` and `.gha` for Rhino and Grasshopper, C extensions for SketchUp, SDK plug-ins for Vectorworks. They are machine code for their own program.
- **Encrypted plug-ins:** `.fas` and `.vlx`, `.rbe` and `.rbs`, encrypted Vectorscript. Rodeo doesn't decode them.
- **Licence checks:** Rodeo never answers a plug-in's licence check for it, so a plug-in that stops without a licence stops here too.
