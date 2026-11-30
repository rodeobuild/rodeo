# Other programs' plug-ins in Rodeo

Revit, Blender, FreeCAD, Archicad, Fusion, OpenSCAD and several other CAD and 3D programs each have their own plug-in or script format. Rodeo runs none of them yet. Each section below says what a program ships, and which calls a Rodeo host would have to provide before a plug-in could run.

## OpenSCAD

OpenSCAD has no plug-in interface. A `.scad` file is a script in a text language that builds geometry from its inputs, and a library is a folder of `.scad` files. The Customizer draws a parameter form from comments in the file. A WebAssembly build of OpenSCAD exists (`openscad-wasm`, GPL-2.0). Whether Rodeo can use it is a licence question that has not been decided.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Script | `.scad` | OpenSCAD language (text) | Planned: needs a WebAssembly build of OpenSCAD |
| Library | folder of `.scad` files, used with `include` and `use` | OpenSCAD language | Planned: same as scripts |
| Customizer parameters | comment lines inside a `.scad` file | OpenSCAD language | Planned: form built from the comments |
| Compiled extension | none: OpenSCAD has no plug-in format | none | Can't run: there is no extension to run |

### Loading and packaging

- [ ] **Run a `.scad` file and bring in its mesh**: the output is STL or OFF, which Rodeo would convert to its own mesh.
- [ ] **`include <file.scad>`**: runs the whole library file, so its variables and geometry come in.
- [ ] **`use <file.scad>`**: brings in only the modules and functions of the library file.
- [ ] **Library search path (`OPENSCADPATH`)**: where `include` and `use` look for installed libraries.
- [ ] **BOSL2 and similar libraries**: plain `.scad` folders, used through `include` and `use`.

### The language

- [ ] **2D shapes**: `circle`, `square`, `polygon`, `text`.
- [ ] **3D shapes**: `cube`, `sphere`, `cylinder`, `polyhedron`.
- [ ] **Imported geometry**: `import`.
- [ ] **Moving, turning and scaling**: `translate`, `rotate`, `scale`, `mirror`, `multmatrix`.
- [ ] **Colour and resizing**: `color`, `resize`.
- [ ] **Boolean operations**: `union`, `difference`, `intersection`.
- [ ] **Extrusions**: `linear_extrude`, `rotate_extrude`.
- [ ] **Child objects**: `$children`, the objects passed into a module.
- [ ] **Maths, string and list functions**: including `concat`, `search` and list comprehensions.
- [ ] **Type tests**: the functions that test what kind of value something is.
- [ ] **Local values and checks**: `let`, `assert`, `echo`.
- [ ] **Curve detail**: `$fn`, `$fa`, `$fs`.
- [ ] **Animation time and preview**: `$t`, `$preview`.

### Asking the user

- [ ] **Groups in the form**: `/* [Group] */` comments that group the parameters.
- [ ] **Sliders**: `// slider` comment lines.
- [ ] **Drop-downs, text fields and checkboxes**: the other widgets the Customizer makes.

## Blender

Blender add-ons are Python code that calls `bpy`, Blender's own module. `bpy` is written in C and tied to Blender's data, so Rodeo would have to write its own `bpy` in Python before any add-on could run. Pure Python parts, such as the maths and file handling, could run in Pyodide.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Add-on (legacy) | folder, or `.py` with a `bl_info` dict | Python | Planned: needs a Rodeo `bpy` module written in Python |
| Extension (Blender 4.2 and later) | `.zip` with `blender_manifest.toml` | Python | Planned: same as add-ons |
| Node group, drivers and handlers | inside a `.blend` file (binary) | Python and node graphs | Can't run yet: binary `.blend` data |
| Compiled add-on | `.so`, `.dll`, `.pyd` | C or C++ | Can't run: compiled code |

### Loading and packaging

- [ ] **`bl_info` dict**: name, author, version, minimum Blender version, location and category of a legacy add-on.
- [ ] **`blender_manifest.toml`**: id, version, name, minimum Blender version, licence and permissions of an extension (field list not verified).
- [ ] **`register` and `unregister`**: the two functions Blender calls when an add-on is turned on or off (not verified in the source list).

### Menus, toolbars and commands

- [ ] **`bpy.types.Operator`**: a command with `execute`, `invoke`, `modal` and `draw`.
- [ ] **`bpy.types.Panel`**: a panel in a side region, set by `bl_space_type`, `bl_region_type` and `bl_category`.
- [ ] **`bpy.types.Menu`**: a menu of commands.
- [ ] **`bpy.types.Header`**: a bar at the top of an editor.
- [ ] **`bpy.types.UIList`**: a scrolling list widget.
- [ ] **`bpy.types.AddonPreferences`**: a preferences page, drawn by `draw`.
- [ ] **Layout calls (`UILayout`)**: `row`, `column`, `box`, `split`, `prop`, `operator`, `label` (not verified).

### Tools and drawing on the view

- [ ] **`bpy.types.Gizmo` and `bpy.types.GizmoGroup`**: handles drawn on the view that the user drags (names verified, use not verified).
- [ ] **Modal operators**: an operator whose `invoke` returns `{'RUNNING_MODAL'}` and keeps receiving input (not verified).

### Stored settings and data

- [ ] **`bpy.types.PropertyGroup`**: a group of stored settings on a scene, object or add-on.
- [ ] **`bpy.props`**: the property constructors used inside a property group (generated in C; names not checked).
- [ ] **`bpy.data`**: the data blocks of the file, such as objects, meshes, materials and collections (not verified in detail).
- [ ] **`bpy.context`**: the current window, scene and selection (not verified).
- [ ] **`bpy.ops`**: commands called by name, grouped in families such as `bpy.ops.mesh` (generated in C; not verified).
- [ ] **`bmesh`**: edit-mesh data as Python objects (not verified).
- [ ] **`mathutils`**: `Vector`, `Matrix`, `Quaternion`, `Euler`, `Color` (not verified).
- [ ] **`bpy_extras`**: 13 helper modules, including `object_utils`, `mesh_utils` and `view3d_utils`.
- [ ] **`bpy.app.handlers`**: callbacks such as `frame_change_pre`, `save_post`, `load_post` and `depsgraph_update_post` (not verified).
- [ ] **`WindowManager.event_timer_add`**: a timer that calls an operator at intervals (not verified).

## FreeCAD

FreeCAD plug-ins are Python: macros, workbenches and add-ons, plus FeaturePython objects that run again when a document recomputes. The Python calls C++ bindings over OpenCascade, so Rodeo would need its own `FreeCAD` and `Part` modules. Dialogs are built with PySide.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Macro | `.FCMacro`, `.py` | Python | Planned: needs `FreeCAD` and `Part` modules |
| Workbench or add-on | folder with `Init.py`, `InitGui.py`, `package.xml` | Python and Qt | Planned: Qt dialogs need replacing |
| Document | `.FCStd` (zip of XML and BREP files) | XML and binary | Planned: XML first; the BREP shapes need OpenCascade |
| Compiled module | `.so`, `.pyd`, `.dll` | C++ | Can't run: compiled code |

### Loading and packaging

- [ ] **`package.xml`**: name, version, licence, dependencies and content (workbench, macro) of an add-on.
- [ ] **`Init.py` and `InitGui.py`**: the start-up files of a workbench, run without and with the interface.
- [ ] **FeaturePython `execute` and `onChanged`**: the callbacks of a scripted object that run on recompute and on a property change.

### The language

- [ ] **`FreeCAD` and `App`**: documents and objects.
- [ ] **`FreeCADGui`**: the interface side, including `FreeCADGui.PySideUic`.
- [ ] **`Part`**: solid and shape geometry on OpenCascade.
- [ ] **`Draft`**: drafting helpers for lines, arcs and text.
- [ ] **`Sketcher`**: sketches with constraints.
- [ ] **`Mesh` and `Points`**: meshes and point clouds.
- [ ] **`Arch`**: BIM objects such as walls and floors.
- [ ] **`Spreadsheet`, `TechDraw`, `Fem`, `Path`**: the other modules, for spreadsheets, drawings, analysis and CAM.

### Dialogs and windows a plug-in builds

- [ ] **`.ui` files through `FreeCADGui.PySideUic`**: Qt dialogs designed in a `.ui` file.
- [ ] **Task panels through `Gui.Control.showDialog`**: a panel that stays open while the user works.
- [ ] **`QtWidgets` dialogs**: dialogs written directly in Python, through PySide.

### Menus, toolbars and commands

- [ ] **`Gui.addCommand`**: a command for a menu or toolbar.
- [ ] **Workbench object with `Initialize()` and `GetClassName()`**: the entry point of a workbench.
- [ ] **`ViewProviderPython` with `attach`, `updateData` and `getIcon`**: how a scripted object is drawn (not verified in detail).

### Events

- [ ] **`DocumentObserver` callbacks**: `slotCreatedObject`, `slotChangedObject` and `slotDeletedObject`.

## Revit: Dynamo and pyRevit

The Revit API is .NET, and the add-ins that use it are compiled, so any call into Revit needs Revit itself. Dynamo graphs are JSON from Dynamo 3.0 (XML before that), and pyRevit extensions are folders of Python scripts. Rodeo could read a graph and run the Python parts that do not call Revit.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Dynamo graph | `.dyn` (JSON from Dynamo 3.0; XML before) | Node records, with DesignScript code blocks and Python nodes | Planned: reading the graph; running needs the Revit nodes |
| Dynamo custom node | `.dyf` | Same format as a graph | Planned: reading only |
| Dynamo package | folder with `pkg.json` and `.dll` | .NET | Can't run: compiled code |
| pyRevit extension | folder tree with `.extension`, `.tab`, `.panel`, `.pushbutton`, `script.py`, `bundle.yaml` | IronPython and CPython | Planned: Python parts that do not call `Autodesk.Revit` |
| Revit add-in | `.addin` and `.dll` | C# or VB.NET | Can't run: compiled .NET |
| Revit family | `.rfa` | Binary | Can't run: no reader yet |

### Reading the graph

- [ ] **Node records**: `Id`, `NodeType`, `Inputs`, `Outputs` and `Replication`, the fields of each node in a `.dyn` file.
- [ ] **Connectors and ports**: `ConnectorModel` and `PortModel`, the wires between nodes.
- [ ] **Views**: `View` with `NodeViews` and `Annotations`, the layout of the graph on screen.
- [ ] **Unknown nodes**: a `DummyNode` keeps its JSON, so the file can be saved again without loss.
- [ ] **Custom node ports**: `InputNode` and `OutputNode` in a `.dyf` file.

### The language

- [ ] **Input nodes**: `NumberInputNode`, `BooleanInputNode`, `StringInputNode`, `ColorInputNode`, `DateTimeInputNode`.
- [ ] **Slider nodes**: `CoreNodeModels.Input.DoubleSlider`, with its number type and limits.
- [ ] **Function nodes**: `DSFunction`, `DSVarArgFunction` and custom functions. Each needs its own implementation.
- [ ] **Code Block nodes**: `CodeBlockNodeModel`, which hold DesignScript code.
- [ ] **Python nodes**: `PythonScriptNode`, run by the `IronPython2` or `CPython3` engine.
- [ ] **Formula nodes**: `FormulaNode`.
- [ ] **Unit conversion**: `ConvertBetweenUnitsNode`.

### Asking the user (pyRevit forms)

- [ ] **`pyrevit.forms.select_from_list`**: a list the user picks from.
- [ ] **`pyrevit.forms.SelectFromCheckBoxes`**: a list with check boxes.
- [ ] **`pyrevit.forms.ask_for_string`**: a text prompt.
- [ ] **`pyrevit.forms.alert`**: a message box.
- [ ] **`pyrevit.forms.WPFWindow`**: the base class for a custom window, built from XAML.

### Loading and packaging

- [ ] **`bundle.yaml`**: title, tooltip, author and `min_revit_version` of a button or extension.
- [ ] **`pkg.json`**: name, version, dependencies, `node_libraries` and licence of a Dynamo package.
- [ ] **pyRevit `doc-opened` and `doc-closing` hook files**: scripts run when a document opens or closes (not verified in this session).

## Archicad

Archicad has three ways to extend it. GDL library parts (`.gsm`) carry scripts that draw the object. C++ add-ons run inside Archicad. A JSON command interface lets an outside program ask a running Archicad to act, but it needs Archicad itself. Of these, only the GDL text could run in Rodeo, and that needs a new interpreter.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| GDL library part | `.gsm` (binary); `.gdl` or `.xml` text forms | GDL | Planned: text forms first; `.gsm` needs a binary reader |
| GDL scripts | `Master`, `2D`, `3D`, `Parameter`, `Interface` and `Properties` sections of a part | GDL | Planned: needs a GDL interpreter |
| Python and JSON client | `.py` that calls a running Archicad | Python | Can't run: it talks to a running Archicad over HTTP |
| C++ add-on | `.apx` (Windows), `.bundle` (macOS) | C++ | Can't run: compiled code |

### Loading and packaging

- [ ] **Master script**: runs before the other scripts of a library part.
- [ ] **Parameter script**: declares the parameters the object shows in its settings.
- [ ] **Properties script**: the object's property definitions.

### The language

- [ ] **`BLOCK`**: a solid box.
- [ ] **`PRISM_`**: a solid made by extruding a polygon.
- [ ] **`LINE2`, `RECT2`, `POLY2_`**: 2D lines, rectangles and polygons.
- [ ] **`ADD`, `ROT`, `MUL`, `DEL`**: move, turn and scale the drawing origin, and undo steps.
- [ ] **`HOTSPOT2`**: a point the user can grab to move or edit the object.
- [ ] **`VALUES`**: the list of choices a parameter offers.

### Asking the user and dialogs

- [ ] **`UI_INFIELD` and `UI_OUTFIELD`**: input and output fields in the interface script.
- [ ] **`UI_DIALOG`, `UI_PAGE` and `UI_BUTTON`**: the dialog, its pages and its buttons.

## Fusion and Inventor

Fusion Python scripts and add-ins run on Fusion's own `adsk` modules, so Rodeo would need its own `adsk.core` and `adsk.fusion` for the calls a script uses. iLogic and VBA can't run yet, because they need Inventor itself.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Fusion script | folder with `.py` | Python | Planned: needs `adsk` modules written for Rodeo |
| Fusion add-in (Python) | folder with a `.manifest` (JSON) and `.py` | Python | Planned: same as scripts |
| Fusion add-in (C++) | `.dll` | C++ | Can't run: compiled code |
| Fusion Design Automation | cloud job in a `.zip` | Python or C# | Can't run: runs on Autodesk's cloud behind a login |
| Inventor iLogic rule | rule text inside `.iam` or `.ipt` | iLogic (VB.NET-like) | Can't run yet: needs Inventor |
| Inventor VBA macro | `.ivb` | VBA | Can't run yet: needs Inventor |
| Inventor add-in | `.dll` with `.addin` | .NET | Can't run: compiled |

### Loading and packaging

- [ ] **`.manifest` file**: `autodeskProduct`, `type`, `id`, `author`, `description`, `runOnStartup` and `supportedOS` of an add-in (not verified).

### Menus, toolbars and commands

- [ ] **`createCommandDefinition`**: a command with an id, a name and an icon (not verified).
- [ ] **`CommandCreatedEvent`**: the handler that adds the inputs when the command opens (not verified).
- [ ] **Command inputs**: value, string, selection, drop-down, button, boolean, table and tab inputs, which together make the command's form (not verified).
- [ ] **`CustomFeature` with `onExecute`**: a feature that runs its own code in the design tree (not verified).

### Dialogs and windows a plug-in builds

- [ ] **`palettes.add` with `sendInfoToHTML` and `incomingFromHTML`**: an HTML panel that talks to the script (not verified).

### Reading the design

- [ ] **`adsk.core`**: `Application`, `Document` and `UserInterface`.
- [ ] **`adsk.fusion`**: `Design`, `Component`, `Sketch`, `Feature` and BRep bodies.
- [ ] **`adsk.cam` and `adsk.drawing`**: CAM setups and drawings (not verified in detail).

### Events

- [ ] **`app.documentActivated`**: runs when a document becomes the active one (not verified).
- [ ] **`app.registerCustomEvent`**: registers an event the script can fire itself (not verified).

## IFC scripting

IFC files are STEP text, so Rodeo could read them without a binary format. IfcOpenShell is a Python library for reading and writing them. Its PyPI page advertises a Pyodide build, but that build has not been checked, and the research did not name any IfcOpenShell calls. The rows below are the file kinds and the package only.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| IFC model | `.ifc` (STEP text), `.ifcXML`, `.ifcZIP` | none | Planned: STEP text reader |
| IfcOpenShell script | `.py` | Python | Planned: depends on a Pyodide build, not yet checked |

### Loading and packaging

- [ ] **`.ifc` STEP text**: the main IFC format, plain text that a Rodeo reader can parse.
- [ ] **`.ifcXML` and `.ifcZIP`**: the XML and zipped forms of the same model.
- [ ] **`ifcopenshell` package**: installed with `pip install ifcopenshell` (LGPL-3.0-or-later).
- [ ] **Pyodide build of `ifcopenshell`**: the WebAssembly wheels linked from the PyPI page (not verified).

## QCAD

QCAD scripts are ECMAScript (JavaScript). A browser already runs that language, so the work is a shim for QCAD's own objects. The objects below are named in the research but not checked against QCAD's documentation. QCAD Community Edition is GPL-3.0 (upstream, not checked). The research found no QCAD plug-in format beyond scripts, so this section has few rows.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Script | `.js` (ECMAScript) | JavaScript | Planned: the browser runs the language; the QCAD objects need a shim |
| Compiled plug-in | C++ shared library | C++ | Can't run: compiled code |

### The language

- [ ] **`RS`**: the global helper object that QCAD scripts call (not verified).
- [ ] **`RDocument`**: the open drawing a script reads and changes (not verified).
- [ ] **`RSettings`**: the settings a script reads and writes (not verified).
- [ ] **ECMAScript itself**: the language. The browser runs it, so only the QCAD objects need writing.

## Onshape

FeatureScript is Onshape's functional language for custom features. The code is stored in the cloud document and runs on Onshape's servers. An Onshape app is a web app that calls Onshape's REST API over HTTP. A FeatureScript interpreter is feasible, but the standard library has not been checked.

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Custom feature | `.fs` text in an Onshape document (Feature Studio) | FeatureScript | Planned: needs an interpreter and a kernel mapping |
| Custom feature library | library document | FeatureScript | Planned: same as custom features |
| App | any web app that calls the REST API at `https://cad.onshape.com/api` | any | Not planned: the app calls Onshape's servers |

### Loading and packaging

- [ ] **`annotation` block**: the feature's name and how it appears in the dialog.
- [ ] **`definition` block**: the parameter list of a feature.
- [ ] **REST `fs` endpoints**: the REST API section for FeatureScript (not verified in detail).

### Drawing and changing objects

- [ ] **`opExtrude` and `opBoolean`**: the feature operations for extrusion and booleans (not verified).
- [ ] **`onFeatureChange`**: the callback a feature runs when its inputs change (not verified).

## SolidWorks, MicroStation, 3ds Max, Maya, Cinema 4D, Allplan, Tekla, Chief Architect

**SolidWorks.** VBA text exports (`.swb`) need the SolidWorks COM model; `.swp` binary projects, VSTA macros and add-ins are compiled or binary. The COM model is not checked in this research.

- [ ] **`SldWorks` application object**: the root of the COM model (not verified).
- [ ] **`ModelDoc2`, `PartDoc`, `AssemblyDoc`, `DrawingDoc`**: the document types (not verified).
- [ ] **`FeatureManager` and `SketchManager`**: the feature tree and sketch tools (not verified).
- [ ] **Equations**: formulas such as `"Length" = "Width" * 2`, stored in the model.

**MicroStation.** MDL and .NET add-ins are compiled and can't run. Key-in strings are plain text, and VBA needs a COM model that has not been checked.

- [ ] **Key-in strings**: typed commands, kept as data.
- [ ] **VBA projects (`.mvba`)**: VBA with a COM model (not verified).

**3ds Max.** MAXScript source (`.ms`) and macro files (`.mcr`) are plain text. Encrypted `.mse` files and compiled `.dlu` or `.dll` plug-ins can't run.

- [ ] **`.ms` MAXScript source**: a script in a dynamic, Pascal-like language.
- [ ] **`.mcr` macro files**: recorded macros, plain text.
- [ ] **`rollout` blocks**: the dialog panels of a script (not verified).
- [ ] **`macroscript`**: toolbar items (not verified).

**Maya.** MEL (`.mel`) and Python (`.py`) are plain text. C++ plug-ins (`.mll`, `.so`, `.bundle`) can't run.

- [ ] **MEL scripts**: `.mel` files, run by a MEL interpreter Rodeo would need to write.
- [ ] **`maya.cmds`**: the command module that Maya Python scripts call (not verified).
- [ ] **`maya.api.OpenMaya` and `maya.OpenMayaUI`**: the lower-level API (not verified).
- [ ] **Interface calls**: `window`, `formLayout`, `rowColumnLayout` and `shelfButton` (not verified).

**Cinema 4D.** Python plug-ins are plain text, but the `c4d` module is Maxon's. C++ plug-ins can't run.

- [ ] **`c4d` module**: `BaseDocument`, `BaseObject` and the rest of the scene API (not verified).
- [ ] **`.pyp` plug-ins**: Python plug-ins in the `plugins` folder.
- [ ] **`.res` dialog files**: dialog descriptions, plain text (not verified).
- [ ] **`c4d.gui.GeDialog` and `c4d.gui.GeUserArea`**: dialogs and custom-drawn areas (not verified).

**Allplan.** PythonParts are a folder with an XML description (`.pyp`) for the parameters and a `.py` file for the geometry. The XML is plain text. The geometry calls go to Allplan's API, which can't run in Rodeo.

- [ ] **`.pyp` XML description**: the parameters and interface of a part.
- [ ] **`BaseElement`**: Allplan's element base class, used by the geometry script (not verified).

**Tekla.** Tekla Open API and custom components are compiled .NET (`.dll`). Never: all of it needs Tekla and .NET.

**Chief Architect.** Not checked in this research. There are no rows yet, and nothing here is a claim about its plug-in format.

## Order of work

The research file ranks each program by how feasible a browser host is today, from what already exists (a WebAssembly build, a plain-text format), not by effort.

| Rank | Program (plug-in kind) | What makes it feasible | What is in the way |
|---|---|---|---|
| 1 | OpenSCAD (`.scad`, Customizer, libraries) | A WebAssembly build of OpenSCAD exists, and the language is plain text | GPL-2.0 licence question; the build needs Make, Docker and Deno; size and speed not checked |
| 2 | IFC (IfcOpenShell Python, `.ifc`) | IFC is plain text; IfcOpenShell advertises a Pyodide build | The Pyodide build is not checked |
| 3 | QCAD (ECMAScript scripts) | The browser already runs JavaScript | The `RS`, `RDocument` and `RSettings` objects need a shim; not checked |
| 4 | Dynamo graphs (`.dyn`, Python node) | The `.dyn` format is documented and plain text | Running a graph needs Revit-bound nodes |
| 5 | Onshape FeatureScript (`.fs`) | A small functional language that an interpreter can handle | Needs a geometry kernel mapping and the standard library |
| 6 | CadQuery and build123d (Python on OCP) | The Python is plain text | OCP has no WebAssembly or Pyodide wheel, so OpenCascade must be built for WebAssembly first |
| 7 | Archicad GDL (`.gsm`, `.gdl`) | GDL is a small text-like language | `.gsm` is binary; the geometry commands need a new interpreter |
| 8 | Blender Python add-ons and extensions | Pure Python parts can run in Pyodide | `bpy` is C and tied to Blender's data; no WebAssembly build found |
| 9 | FreeCAD macros and workbenches | The Python is plain text | `FreeCAD`, `Part` and `Draft` are C++ bindings over OpenCascade |
| 10 | pyRevit (Python for Revit) | The Python can run | Every Revit call needs Revit |
| 11 | Fusion 360 Python add-ins | Scripts are plain text | The `adsk` runtime belongs to Fusion |
| 12 | 3ds Max MAXScript (`.ms`, `.mcr`) | Plain text | A new interpreter; the scene API is large |
| 13 | Maya MEL and Python | Plain text | A new MEL interpreter, or Python with a shim for `maya.cmds` |
| 14 | Allplan PythonParts | The `.pyp` XML is plain text | The geometry calls belong to Allplan |
| 15 | SolidWorks VBA (`.swb`) and add-ins | VBA is a small language | Needs the SolidWorks COM model; compiled add-ins can't run |
| 16 | Cinema 4D Python | The Python is plain text | The `c4d` module belongs to Maxon |
| 17 | Inventor iLogic and VBA | None yet | Needs Inventor |
| 18 | MicroStation (MDL, VBA, .NET) | None yet | MDL and .NET are compiled |
| 19 | Tekla Open API (.NET) | None | All compiled .NET |
| 20 | LibreCAD, nanoCAD, BricsCAD, ZWCAD compiled add-ins | None | C++ and .NET plug-ins; BricsCAD `.des` files are encrypted |
