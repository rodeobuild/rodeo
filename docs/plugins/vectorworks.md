# Vectorworks plug-ins in Rodeo

Vectorworks runs plug-ins made with its Plug-in Manager: menu commands (`.vsm`), tools (`.vst`) and objects (`.vso`), each with a script in Python or Vectorscript. Rodeo installs these from their files and runs them on the same calls its scripts use, so many rows below are ticked; the open rows are calls Rodeo doesn't have yet and parts of the drawing it doesn't read.

## What people ship

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| Menu commands | `.vsm` | Python or Vectorscript | Runs: from Plug-ins › Vectorworks Plug-ins |
| Tools | `.vst` | Python or Vectorscript | Runs: tools that ask for points; tools that handle their own events partly |
| Objects | `.vso` | Python or Vectorscript | Runs: placed with the Plug-in Insertion tool |
| Scripts | `.py`, `.vs`, `.px` | Python or Vectorscript | Runs: Tools › Plug-ins › Run Script… |
| Script palettes | kept in this browser | Python or Vectorscript | Runs: a double-click runs a script |
| Scripts kept in a drawing | inside the `.vwx` | Python or Vectorscript | Partly: palettes read from a drawing, not written back |
| Marionette networks and objects | inside the `.vwx` | Python script per node | Partly: read, not run |
| Resource files | `.vwr` | Vectorworks strings | Partly: strings read; pictures not shown |
| Resource libraries | `.vwx`, `.sta` | Vectorworks drawings and templates | Runs: Import Resources reads symbols, textures and other resources from a `.vwx`; a `.sta` opens as a template |
| Encrypted plug-ins | `.vsm`, `.vst`, `.vso` with an encrypted script | Vectorscript | Can't run: encrypted |
| SDK plug-ins | `.vlb`, `.vwlibrary` | machine code | Can't run: machine code |
| Dialog Builder dialogs | inside a plug-in | Vectorworks dialog calls | Planned: not yet |
| Workspace files | not named in the guide | Vectorworks workspace | Planned: not yet |

## The ledger

### Loading and packaging

- [x] **Install from the plug-in file**: `.vsm`, `.vst` or `.vso`, installed from Plug-ins › Vectorworks Plug-ins › Install… and kept in this browser.
- [x] **Install from a zipped plug-in folder**: the plug-in's folder zipped and installed in one go. Files over 5 MB are left out, and a message says so.
- [x] **Companion files**: the Python modules a plug-in imports, Vectorscript include files, settings files, and its `.vwr` resource file or folder, chosen with the plug-in or zipped with it.
- [x] **`{$INCLUDE}`**: Vectorscript's `{$INCLUDE}` of a file installed with the plug-in. A script run from the Run Script window can't include one.
- [x] **Reset All Plug-Ins**: `Tools › Utilities › Reset All Plug-Ins`, which draws every plug-in object again after a confirmation.
- [x] **GetVWRString**: reads a string from the plug-in's `.vwr` by its file and key names, in any case.
- [ ] **GetPluginString**: *Partly:* reads a numbered string from the `.vwr`, but gives an empty string unless the `.vwr` holds one under that number. Where Vectorworks keeps those strings isn't known.
- [ ] **GetResourceString**: not available in Rodeo.

### The language

- [x] **Vectorscript procedures and functions**: PROCEDURE and FUNCTION, nested, with FORWARD, CONST, TYPE and VAR sections. A script that starts with either word runs without a `.vs` name.
- [x] **Vectorscript types**: INTEGER, LONGINT, REAL, BOOLEAN, STRING, HANDLE, VECTOR, ARRAY (any bounds, several dimensions), RECORD, and DYNARRAY with ALLOCATE. Arrays and records copy on assignment.
- [x] **Vectorscript control**: IF, CASE, FOR, WHILE, REPEAT, EXIT and IN.
- [x] **VAR parameters**: a reference to a variable, array element or record field, filled in by calls that hand values back.
- [x] **Lengths with units**: `1.75in`, `5/8in`, `300mm` and `3'6"` become the drawing's units.
- [x] **WITH**: Vectorscript's WITH statement.
- [x] **Math, vectors and 2D geometry**: `Sqrt`, `Num2StrF`, `SubString`, `Ang2Vec`, `Vec2Ang`, `CrossProduct`, `LineLineIntersection`, `CircleCircleInters`, `PtInPoly` and `Centroid`, in Python and Vectorscript.
- [x] **Errors at the script's own lines**: a Vectorscript error is reported at its line in the Vectorscript.
- [ ] **CHAR**: *Partly:* read as a string.
- [ ] **GOTO**: refused by name, with a message.
- [x] **Python with the `vs` module**: Python in Pyodide in a Web Worker, with the `vs` module's calls; what the script prints shows in the Run Script window, with a failing line linked.

### Reading the drawing

- [x] **Walking by handle**: `FSActLayer`, `NextObj` and `ForEachObjectInLayer` walk the drawing object by object.
- [x] **Walking with search criteria**: `ForEachObject` and `Count` over the objects that match.
- [x] **Search criteria**: class, layer, type, name, selection and visibility terms, record terms (`R IN ['Part Info']`), record fields, IN lists, and fill and pen attributes, joined with `&` and `|`.
- [x] **Measuring matches**: `Area`, `AreaN`, `Perim`, `PerimN`, `Length`, `Width`, `Height`, `XCenterN`, `LeftBoundN`, `ObjectType` and the rest of the criteria measures, summed or averaged as Vectorworks gives them.
- [x] **Symbol instances**: `Symbol` places a definition by name, `GetSymLoc`, `GetSymRot`, `SetActSymbol` and `SymbolToGroup`.
- [x] **Walking symbol definitions**: `FSymDef`, `NextSymDef` and `FInSymDef` go through the definitions and what is in them.
- [ ] **Changing symbol contents**: *Partly:* a script reads a symbol definition's contents but can't change them.
- [ ] **Symbols in folders**: not available.
- [x] **Marionette networks, read**: a Marionette node or object shows its kind, input and output ports and typed values in Object Info, and View Script… opens its Python script. `Tools › Plug-ins › Marionette Nodes…` lists a drawing's networks.
- [ ] **Marionette networks, run**: nothing is evaluated, so a Marionette object stays as Vectorworks last drew it. How a Marionette object on a layer finds its network isn't known.

### Drawing and changing objects

- [x] **Basic shapes**: `Rect`, `RRect`, `Oval`, `Arc`, `ArcByCenter` and `RectangleN`.
- [x] **Polylines and polygons**: `BeginPoly` with `ArcTo`, `CurveTo`, `CurveThrough` and `Add2DVertex`, ending with `EndPoly`.
- [x] **3D polygons**: `Poly3D` and `BeginPoly3D` with `Add3DPt`.
- [x] **Text objects**: `CreateText` draws a text.
- [x] **Text size, font and style**: `SetTextSize`, `GetTextSize`, `SetTextFont` with `GetFontID`, `SetTextStyle`, `SetTextJust`, `SetTextOrientation`, `TextFont` and `TextFace`. A text is styled as a whole, so a call styles all of it.
- [x] **Groups**: `BeginGroup` and `BeginGroupN` group what is drawn between them.
- [x] **Locus**: `Locus` draws along a path.
- [x] **Moving, turning, scaling, mirroring and duplicating**: calls for the objects a script picks and for the selection, as one undo step with the rest of the script.
- [x] **Changing a shape**: `SetPolyPt`, `InsertVertex`, `DelVertex`, `SetPolylineVertex`, `SetPolyClosed`, `SetSegPt1`, `SetArc` and `SetRRDiam`.
- [x] **Selection changes**: `FlipHor`, `FlipVer`, `Scale`, `Forward`, `Backward`, `MoveFront` and `MoveBack`.
- [x] **Converting shapes**: `ConvertToPolygon`, `ConvertToPolyline` and `OffsetPoly`.
- [x] **Surfaces**: `AddSurface`, `ClipSurface` and `IntersectSurface`.
- [x] **Symbol definitions made by a script**: `BeginSym` with `EndSym` makes a definition from what is drawn between them.
- [ ] **Line markers**: *Partly:* `SetObjBeginningMarker` and `SetObjEndMarker` make an arrow, a dot or a slash only.
- [ ] **Dimensions**: *Partly:* `LinearDim` and `AngularDim` need a dimension already in the drawing to copy.
- [ ] **Text width and wrapping**: not available, and neither are class markers or a class's Use at Creation.
- [ ] **Attributes read as 0 until the script ends**: *Partly:* attributes on a new object that neither the script nor the Attributes palette sets read as 0 until it ends.
- [x] **3D extrudes and sweeps**: `BeginXtrd` with `EndXtrd`, `BeginMXtrd`, `BeginSweep`, `HExtrude`, `CreateExtrudeAlongPath` and `CreateTaperedExtrude`.
- [x] **3D solids**: `AddSolid`, `SubtractSolid` and `IntersectSolid`.
- [x] **Spheres and cones**: `CreateSphere` and `CreateCone`, made as meshes (Rodeo's tessellation, not true curves).
- [x] **Moving and turning 3D objects**: `Move3DObj`, `Rotate3D`, `Get3DCntr` and `Get3DInfo`.
- [x] **Volume and area of 3D objects**: `ObjVolume` and `ObjSurfaceArea`.
- [ ] **3D orientation of objects already in the drawing**: *Partly:* `SetRot3D` and `Get3DOrientation` work only on what the script made in the same run.
- [ ] **Changing a 3D polygon's points**: `SetPolyPt3D` is named in the guide but Rodeo doesn't define it.
- [ ] **A script's 3D height**: *Partly:* a script's z is above the active layer, and the order of turns about more than one axis is Rodeo's reading.
- [x] **Plain walls**: `Wall` draws a wall with `WallWidth` and `WallHeight`.
- [x] **Wall thickness, height and joins**: `GetWallThickness`, `GetWallWidth`, `HWallHeight`, `SetWallHeights`, `SetWallWidth`, `JoinWalls` and `ReverseWallSides`.
- [ ] **The other wall calls**: wall styles, components, symbols in walls and round walls. Rodeo has 16 of Vectorworks' 85 wall calls.
- [x] **3D parts of an object**: a plug-in's script may draw in 3D, and extrudes, sweeps and solids go inside the object and show in the 3D view.
- [x] **Point objects**: a click places one, a drag turns it, with the Plug-in Insertion tool.
- [x] **Linear objects**: a drag along the line sets its length.
- [x] **Rectangular objects**: a drag across sets its width and height.
- [x] **Path objects**: clicked corners, ended by a double-click or Enter, with the path handed to the script as a polyline in the object's own frame.
- [ ] **Path objects' profile and 3D paths**: a path object has a 2D path only, with no profile.
- [ ] **Creating a path object from a script**: `CreateCustomObjectPath` is not available.
- [x] **Control points**: parameters of types 10 and 11, paired in order, moved with the Reshape tool, with the object drawn again.
- [x] **Reshape tool**: moves a path object's corners and an object's control points.
- [ ] **Objects set into walls**: an object placed on a wall cuts no opening and doesn't move with the wall.
- [ ] **Creating plug-in objects from a script**: *Partly:* `CreateCustomObject` places only a kind of plug-in object the drawing already has.
- [ ] **NURBS**: not available: `CreateNurbsCurve`, `CreateNurbsSurface`, `CreateLoftSurfaces` and the rest of the NURBS family (0 of 30 in Rodeo).
- [ ] **Textures in scripts**: not available: `CreateTexture`, `CreateTextureBitmap`, `ApplyCustomTexPart` and the rest of the Textures family (0 of 119 in Rodeo). The editor's own texture tools are a separate row of the page.
- [ ] **Viewports**: not available: `CreateVPClOvrd`, `GetVPClOvrdFillFore` and the rest of the Viewports family (0 of 44).
- [ ] **IFC**: not available: `IFC_AttachPset`, `IFC_AddObjectMapping` and the rest of the IFC family (0 of 136).
- [ ] **Roofs**: not available: `BeginRoof`, `CreateRoof`, `CreateGableDormer` and the rest of the roof family (0 of 39).
- [ ] **Stairs**: not available: `StairGetNumRisers`, `StairGetTotalRiseM` and the rest of the stair family (0 of 18).
- [ ] **Spotlight**: not available: `DBeam_Begin`, `DBeam_Get2DLines`, `ApplyLightInfoRecord` and the rest of the Spotlight family (0 of 80).
- [ ] **Site models**: not available: `DTM6_GetZatXY`, `DTM6_GetDTMObject` and the rest of the site model family (0 of 17).

### Layers, blocks, materials and other tables

- [x] **Class graphic attributes**: `GetClFPat`, `SetClFPat`, `GetClFillFore`, `SetClFillFore`, `SetClLW`, and the pen, line style and opacity calls for a class.
- [x] **Class and layer options**: `GetClassOptions`, `SetClassOptions`, `GetLayerOptions` and `SetLayerOptions`, numbered as Vectorworks numbers them.
- [x] **Renaming and deleting classes**: `RenameClass` and `DelClass`, whose objects go to None.
- [x] **Layers**: `CreateLayer` (design or sheet), `ShowLayer`, `HideLayer`, `GetLScale`, `SetLScale`, `SetScale`, and a layer's elevation and visibility.
- [ ] **Layer thickness**: *Partly:* a layer's thickness isn't kept and reads 0.
- [x] **Attributes for new objects**: `FFillPat`, `FPenSize` and `FFillFore`, the attributes new objects take from the Attributes palette and the script.
- [x] **Data records**: `NewField`, `SetRecord`, `GetRecord`, `DelRecord`, `NumRecords`, `NumFields`, `GetFldName` and `GetFldType`.
- [ ] **Date fields**: not available; a date field is refused.
- [ ] **Number formats**: *Partly:* kept as plain numbers.
- [x] **Resources**: `BuildResourceList`, `GetNameFromResourceList`, `Name2Index`, `NameObject` and `SetParent` (to a layer).
- [x] **Worksheet cells and formulas**: `CreateWS`, `SetWSCellFormula`, `GetWSCellValue`, `GetWSCellString`, `SetWSColumnWidth`, `InsertWSRows` and `ShowWS`.
- [ ] **Worksheets in a drawing with none**: *Partly:* a drawing with no worksheet can't make one yet. Formulas beyond arithmetic, SUM, AVERAGE, MIN, MAX, COUNT, ROUND, IF and CONCAT are kept as text, and a formula's result is stored as a number.
- [ ] **Database rows, images in cells and placing a worksheet on the drawing**: not available.

### Asking the user

- [x] **Alerts**: `AlertInform`, `AlertCritical` and `AlertQuestion` show Rodeo's own alert with the script's buttons.
- [x] **Number prompts**: `PtDialog`, `DistDialog` and `AngDialog` ask for a point, a distance or an angle.
- [ ] **Text prompt**: *Partly:* `StrDialog` waits for the answer only where the browser can pause WebAssembly, as Chrome can.
- [x] **Picking points and rectangles**: `GetPt`, `GetLine` and `GetRect` take clicks in the drawing. Clicks aren't snapped.
- [ ] **Picking in 3D**: `GetPt3D` and `GetLine3D` are not available.
- [ ] **Mouse tracking**: `GetMouse`, `MouseDown` and `TrackObject` are not available.
- [ ] **Progress dialogs**: *Partly:* they show nothing, and the script runs on.

### Dialogs and windows a plug-in builds

- [x] **Text, number and length fields**: with an event on each keystroke, the caret and what was typed kept.
- [x] **Password and search fields**.
- [x] **Check boxes**.
- [x] **Radio buttons**.
- [x] **Push buttons**.
- [x] **Pull-down menus**.
- [x] **Class, layer and symbol menus**: the drawing's classes, layers and symbols.
- [x] **Colour menus**.
- [x] **List boxes**: columns, rows, cell text, and the Get and Set calls of their items.
- [x] **List browsers**: sortable columns, check and radio columns, single and multiple selection, double-click.
- [x] **Sliders**.
- [x] **Tree controls**: items under items, opened and shut, with selection and data.
- [x] **Group boxes**.
- [x] **Tabs and swap panes**.
- [x] **Styled, centred and right-aligned text**.
- [x] **Symbol menus and picture buttons by name**: picture and icon controls show as framed boxes.
- [ ] **Pictures and icons from resource files**: not shown; a picture button shows its name.
- [ ] **Texture, line style, line weight, marker and pattern menus**: shown empty.
- [ ] **Editing a list browser's cell in place**: not available.
- [ ] **Resizable dialogs**: a resizable dialog doesn't resize its controls.
- [ ] **Preference dialogs**: not available.
- [ ] **Dialog Builder dialogs**: `RunNamedDialog` and `RunNamedDialogN` are not available.

- [x] **Parameters with display names**: a plug-in's parameters in Object Info, with popup choices and class menus.
- [x] **Layouts a plug-in sets up**: its own order and indents, dividers and text, through `vsoAddWidget`, `vsoInsertWidget`, `vsoAppendWidget`, `vsoAddParamWidget` and `vsoInsertParamWidget`.
- [x] **Buttons in a layout**: the layout's buttons, each change drawing the object again as one undo step.
- [x] **Popups a plug-in fills**: `vsoWidgetPopupAdd`, `vsoWidgetPopupClear`, `vsoWidgetPopupGet` and `vsoWidgetPopupSet`.
- [x] **Widget text and indent levels**: `vsoWidgetSetText`, `vsoWidgetGetText` and `vsoWidgetSetIndLvl`.
- [x] **Widget enable and visible**: `vsoWidgetSetEnable`, `vsoWidgetGetEnable`, `vsoWidgetSetVisible` and `vsoWidgetGetVisible`, which grey or hide rows.
- [x] **Parameter names**: `vsoParamName2Index` and `vsoPrmName2WidgetID`.
- [ ] **Context menus in a layout**: `vsoContextM_Add` and the rest of the `vsoContextM_` calls are not available.

### Menus, toolbars and commands

- [x] **Menu commands**: a `.vsm` command runs from the Plug-ins › Vectorworks Plug-ins submenu.
- [x] **Commands by name**: `DoMenuTextByName` runs Group, Ungroup, Select All, Deselect All, Duplicate, Clear, Bring to Front, Send to Back, Send Forward, Send Backward, Rotate Left 90°, Rotate Right 90°, Flip Horizontal and Flip Vertical.
- [ ] **Other commands by name**: *Partly:* any other name fails with a message naming the command.
- [x] **Tools in the submenu**: a `.vst` tool starts from the Plug-ins › Vectorworks Plug-ins submenu.
- [x] **Script palettes**: Window › Script Palettes holds named palettes of scripts, each run by a double-click.
- [x] **Custom Tool/Attribute**: Tools › Custom Tool/Attribute… saves the tool and attributes as a Vectorscript or Python script in a script palette.
- [x] **Setting a tool**: `SetTool` leaves the tool set after the run, as Vectorworks does.
- [x] **Saving and restoring attributes**: `PushAttrs` and `PopAttrs`.

### Tools and drawing on the view

- [x] **Tools that take points**: a tool that asks for points (`GetPt`, `GetLine` or `GetRect`) takes clicks in the drawing. Esc ends it and keeps what it drew.
- [x] **Tool modes and pull-down menus**: a tool that handles its own events shows a bar with its name, its modes and pull-down menus, through `vstAddButtonMode`, `vstAddRadioMode`, `vstAddPDMenuItem` and `vstEnableMode`.
- [x] **Tool help text**: `vstSetHelpString`.
- [x] **Each finished object is one undo step**: a tool with its own events draws its objects one click at a time.
- [ ] **Tools that handle their own events**: *Partly:* the event numbers are taken from public tools rather than Vectorworks' documents, the data bar isn't shown, 3D points lose their height, and the tool's own variables don't last from one click to the next.
- [ ] **Data bar of a tool**: not shown.
- [ ] **Icons on mode buttons**: not shown.
- [ ] **Variables a tool keeps between events**: they don't last from one click to the next.

### Events

- [x] **Parameter-change events**: the plug-in's handler runs for each change, and the object draws again as one undo step. `vsoGetEventInfo` and `vsoStateGetParamChng` give the change.
- [x] **Keystroke events**: an event on each keystroke in a text, number or length field of a plug-in's dialog.
- [x] **Tool events**: `vstGetEventInfo` and `vstSetEventResult` pass each event to the tool's script.
- [ ] **Name, layer, position and rotation events**: `vsoStateGetNameChng`, `vsoStateGetLayrChng`, `vsoStateGetPos` and `vsoStateGetRot` are defined in Rodeo, but the repo doesn't say they run.
- [ ] **The rest of Object Events**: 59 of the 94 calls in Vectorworks' Object Events family are not in Rodeo, and the guide doesn't describe the others as working.

### Files, settings and the system

- [x] **Opening files**: `GetFile` and `GetFileN` open the browser's file chooser, and the script reads the file with `open`, `Open`, `ReadLn`, `Read` and `EOF`.
- [x] **Writing files**: `PutFile` with `Rewrite`, `Append`, `Write` and `WriteLn`. Each file the script leaves is downloaded when it ends without an error.
- [x] **Plug-in folder files**: `FindFileInPluginFolder` finds a file installed with the plug-in.
- [x] **Opening web addresses**: `OpenURL` opens an http or https address in a new tab.
- [x] **Python modules**: `sqlite3`, `ssl` and `lzma` load when a script imports them.
- [x] **Saved settings**: `GetSavedSetting` and `SetSavedSetting` keep a script's settings in this browser.
- [x] **Version**: `GetVersion` answers with a version, on the platform the browser reports.
- [ ] **Folders**: *Partly:* `GetFolderPath` answers a folder for every number, but only the plug-in's folder holds files; the others are empty. `GetFolder` always answers as cancelled.
- [ ] **File size**: *Partly:* a file read or written is limited to 50 MB.
- [ ] **Binary files**: `ReadBin` and `WriteBin` are not available.
- [ ] **Preferences**: *Partly:* `GetPref`, `SetPref`, `GetPrefInt`, `GetPrefReal`, `GetPrefString` and `GetPrefRGB` answer from the drawing or the editor for 35 selectors. Others answer what the run last set, or 0, false or empty text. A preference Rodeo doesn't have changes nothing.
- [ ] **Object variables**: *Partly:* `GetObjectVariableInt`, `GetObjectVariableReal`, `GetObjectVariableBoolean` and `GetObjectVariableString` follow the same rules as preferences.
- [x] **Export Script**: File › Export writes the drawing's design layers as a Vectorscript that draws the 2D objects again, with their classes, names and attributes. Symbols, plug-in objects, 3D, images and sheet layers are left out, and the script's header counts them.
- [x] **Export Simple VectorScript (3D only)**: File › Export writes the 3D objects on the visible design layers as a script of 3D polygons.
- [x] **Import Script**: File › Import runs a script file in the Run Script window.
- [x] **Scripts kept in a drawing, read**: a drawing's script palettes show in the Script Palettes palette, marked as kept in the drawing, and a double-click runs one. Only one Python script from a Vectorworks 2022 drawing has been read so far, so a Vectorscript kept in a drawing is untested.
- [ ] **Scripts kept in a drawing, written**: saving, editing or deleting a script or palette in the drawing, and Resource Manager scripts outside a palette.

### Never

- Encrypted plug-ins: a plug-in whose script is encrypted is refused, and Rodeo doesn't decode it.
- SDK plug-ins (`.vlb`, `.vwlibrary`) are machine code, not scripts, and are refused.
- Plug-ins that check a Vectorworks licence or serial number stop at that check. Rodeo has neither, and it never answers the check for the plug-in.
- Scripts have no network: `urllib`, `requests`, sockets, `subprocess` and threads fail.
- Marionette networks are not run, so a Marionette object stays as Vectorworks last drew it.

## Calls

Counted from Vectorworks' public function reference (`Function Reference/Categories` on GitHub, one row per family; a function is in one family only) and from the `vs` module's Python definitions in Rodeo. "In Rodeo" counts the names Rodeo defines and runs, by exact name. Calls that are defined but only raise an error saying they are not available are not counted.

| Family | Calls in Vectorworks | In Rodeo |
|---|---|---|
| Dialogs - Modern | 221 | 178 |
| Worksheets | 164 | 73 |
| Objects - Architectural | 140 | 0 |
| IFC | 136 | 0 |
| Utility | 130 | 40 |
| Dialogs - Modern - Browser | 122 | 116 |
| Textures | 119 | 0 |
| Objects - Custom | 113 | 18 |
| Object Attributes | 104 | 44 |
| Document Attributes | 100 | 29 |
| Object Events | 94 | 35 |
| Layers | 87 | 26 |
| Objects - Walls | 85 | 16 |
| Spotlight | 80 | 0 |
| Document Settings | 66 | 17 |
| Classes | 61 | 34 |
| Document List Handling | 60 | 32 |
| Criteria | 57 | 26 |
| Graphic Calculation | 57 | 29 |
| Objects - Text | 52 | 34 |
| Tool Events | 48 | 35 |
| Viewports | 44 | 0 |
| File IO | 43 | 32 |
| Object Info | 42 | 35 |
| Truss Analysis | 40 | 0 |
| Objects - 3D | 39 | 25 |
| Objects - Roofs | 39 | 0 |
| Objects - 2D | 35 | 22 |
| Excel | 32 | 0 |
| Objects - NURBS | 30 | 0 |
| Object Editing | 28 | 17 |
| User Interactive | 28 | 10 |
| Workspaces | 28 | 0 |
| EnergyAnalysis Interface Library | 26 | 0 |
| ODBC | 26 | 0 |
| Objects - Polys | 25 | 19 |
| Dialogs - Predefined | 24 | 14 |
| General Edit | 24 | 11 |
| GIS | 24 | 0 |
| View - Zoom | 24 | 6 |
| Strings | 23 | 21 |
| Objects - Symbols | 22 | 11 |
| SpaceObjectCoreTools | 22 | 0 |
| Phasing | 21 | 0 |
| XML | 21 | 0 |
| Objects - Groups | 20 | 7 |
| Objects - Lights | 20 | 0 |
| Command | 19 | 8 |
| Database - Record | 19 | 14 |
| ImportExport | 19 | 0 |
| ConnectCAD | 18 | 0 |
| Math - General | 18 | 18 |
| Objects - Stairs | 18 | 0 |
| PDF | 17 | 0 |
| SiteModel Interface Library | 17 | 0 |
| Dimensions | 15 | 2 |
| Object Names | 15 | 9 |
| PlantObjectCoreTools | 14 | 0 |
| Objects - Solids | 13 | 12 |
| Hatches - Vector Fills | 12 | 0 |
| Special - QuickTime | 12 | 0 |
| Project Sharing | 11 | 0 |
| Data Visualizations | 9 | 0 |
| Math - Vectors | 9 | 9 |
| Parametric Constraints | 8 | 0 |
| Protection | 8 | 0 |
| Objects - Cables | 7 | 0 |
| Selection | 7 | 7 |
| Units | 7 | 1 |
| Data Sheets | 6 | 0 |
| Data Tag Interface Library | 5 | 0 |
| Roadway Interface Library | 3 | 0 |
| Color | 2 | 0 |
| StructuralMember | 2 | 0 |
| Tools | 1 | 0 |

The reference has 3,192 function pages, and 3,157 of them are in a family above. Rodeo defines 1,133 public names. Of these, 33 only raise an error saying they are not available, so 1,100 run, and 1,092 of the running ones are in a family above (the other 8 are names the reference's families don't list). The scripting guide says the `vs` module has "more than 1,100" of Vectorworks' calls, and the code runs 1,100. PARITY.md gives "some 1,160" in one row and "238" in another, and both are out of date.

The 684 entries in `web/src/features/python/vsSignatures.ts` are not all of Vectorworks' calls: the file lists only the functions with a VAR parameter that the Python call hands back (its own header says so), so it is not used for the total.

## Tested against

Checks in the repository run small plug-ins and scripts written for them (`web/src/features/python/**/*.check.ts`).

A census ran 208 public Vectorworks plug-ins and scripts inside Rodeo's Python on 22 November 2026 (they are not in this repository). Of the 198 that could be run, 140 ran to the end with no error, and 41 of those drew, changed the drawing or showed a real dialog. 57 belong to one family that asks Vectorworks for a serial number and stops at its own message: Rodeo never answers a licence check, so they stop here too. Leaving that family out, 89 of 141 ran to the end. Nothing here compares a result with Vectorworks'.

## Sharing

- [ ] **Install from a file or by dropping it on the window**: *Partly:* installing from a file works (Install… takes the plug-in file with its companion files); dropping a file on the window isn't in Rodeo.
- [ ] **Listed in Plug-ins › Plug-in Manager, turned on and off, removed**: *Partly:* removing works (Manage…); there is no turning on or off.
- [ ] **A plug-in library to browse and install from inside Rodeo**: not available.

