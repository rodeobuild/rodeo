# AutoCAD plug-ins in Rodeo

AutoCAD plug-ins are mostly AutoLISP (`.lsp`) programs that read and change the drawing through calls such as `entget` and `command`, with dialogs described in DCL (`.dcl`) and some ActiveX calls (`vla-` and `vlax-`). BricsCAD, ZWCAD, GstarCAD, progeCAD, DraftSight and nanoCAD each say they run AutoLISP; this page does not check how far that goes. Rodeo runs AutoLISP on its own interpreter written in TypeScript, and draws DCL dialogs as Rodeo dialogs. The core language, the common drawing commands, reading and making the common entities, and most dialog tiles work today. Each row says exactly what works, and a row with *Partly:* is only partly there.

## What people ship

| Kind | Files | Written in | Rodeo |
|---|---|---|---|
| AutoLISP | `.lsp` | AutoLISP, plain text | Runs, most of the language (see the ledger) |
| Menu-group LISP | `.mnl` | AutoLISP, plain text | Loads as LISP; menu parts are not read |
| Dialog description | `.dcl` | DCL, plain text | Runs |
| Script | `.scr` | typed commands, plain text | Runs: only from an installed package's menu |
| Compiled LISP | `.fas`, `.vlx` | compiled | Can't run: compiled |
| Encrypted LISP | `.des` | encrypted (BricsCAD) | Can't run: encrypted |
| VBA project | `.dvb` | VBA | Can't run: needs the VBA runtime and COM |
| .NET plug-in | `.dll` | .NET | Can't run: compiled code |
| ObjectARX module | `.arx`, `.crx`, `.dbx` | C++ | Can't run: compiled code |
| Autoloader package | `.bundle` (with `PackageContents.xml`) | XML manifest and the files it names | Planned: the LISP parts |
| Menus and ribbon | `.cuix` | XML inside a zip | Planned |
| Command aliases | `.pgp` | plain text | Planned |
| Linetypes and hatch patterns | `.lin`, `.pat` | plain text | Planned |

## The ledger

### Loading and packaging

- [x] **Find a file**: `findfile`. Looks for a file along the support path (in 364 of 2,778 public .lsp files).
- [x] **Autoload a function**: `autoload`. Loads a file the first time a named function is called (in 3 of 2,778 public .lsp files).
- [ ] **Startup files**: `acad.lsp`, `acaddoc.lsp`. Run when the program starts or a drawing opens, from the support path.
- [ ] **Load from the APPLOAD dialog**: `APPLOAD`. The dialog that loads a LISP, DCL or ARX file by hand.
- [ ] **Autoloader package**: `PackageContents.xml`. Reads a package folder and loads the parts it lists at startup or on a command; planned for its LISP parts.

### The language

- [x] **Defining functions with locals**: `defun`. Defines a named function. Names after `/` in the parameter list are local to it; other variables are dynamically scoped (in 2,331 of 2,778 public .lsp files).
- [x] **Variables**: `setq`, `set`. Sets a variable by name or by a symbol value (in 2,259 of 2,778 public .lsp files).
- [x] **Conditionals**: `if`, `cond`, `and`, `or`, `not`, `eq`, `equal`. Tests values and picks a branch (in 1,848 of 2,778 public .lsp files).
- [x] **Arithmetic**: `+`, `-`, `*`, `/`. Adds, subtracts, multiplies and divides numbers (in 1,460 of 2,778 public .lsp files).
- [x] **Comparison**: `=`, `/=`, `<`, `>`, `<=`, `>=`. Compares numbers (in 1,419 of 2,778 public .lsp files).
- [x] **Sequencing**: `progn`. Runs several forms in order and returns the last (in 1,361 of 2,778 public .lsp files).
- [x] **Printing**: `princ`, `prin1`, `print`, `prompt`, `terpri`, `write-line`. Writes values to the command line or to a file (in 1,238 of 2,778 public .lsp files).
- [x] **List building**: `list`, `cons`, `append`, `reverse`, `subst`, `mapcar`, `apply`. Makes and changes lists, and runs a function over each item (in 1,206 of 2,778 public .lsp files).
- [x] **String joining and measuring**: `strcat`, `strlen`, `substr`. Joins, measures and cuts strings (in 1,126 of 2,778 public .lsp files).
- [x] **List access**: `car`, `cdr`, `cadr`, `caddr`, `cadddr`, `nth`, `last`, `length`. Reads parts of a list (in 1,060 of 2,778 public .lsp files).
- [x] **Loops**: `while`, `repeat`, `foreach`. Repeats a body while a test holds, a fixed number of times, or once for each item in a list (in 816 of 2,778 public .lsp files).
- [x] **Lookup in lists**: `assoc`, `member`, `vl-position`. Finds an item or a position in a list (in 798 of 2,778 public .lsp files).
- [x] **Increment and decrement**: `1+`, `1-`. Adds or subtracts one (in 543 of 2,778 public .lsp files).
- [x] **Functions as values**: `lambda`, `function`, `quote`. Makes an unnamed function, finds a named one, or returns a form without running it (in 511 of 2,778 public .lsp files).
- [x] **Number to text**: `rtos`. Turns a real into text in the drawing's linear units, with a mode and a precision (in 454 of 2,778 public .lsp files).
- [x] **Integer to text**: `itoa`. Turns an integer into text (in 430 of 2,778 public .lsp files).
- [x] **String case**: `strcase`. Changes the case of a string (in 383 of 2,778 public .lsp files).
- [ ] **Visual LISP support**: `vl-load-com`. Makes the `vla-` and `vlax-` functions available (in 362 of 2,778 public .lsp files). *Partly:* the vla- and vlax- functions work without it being called; vl-load-com itself is defined but no check calls it.
- [ ] **Data types**: `type`, `atom`, `listp`, `numberp`, `integerp`. Tests what a value is: integer, real, string, symbol, list, entity name, selection set, file handle, VLA object, variant or safearray (in 267 of 2,778 public .lsp files). *Partly:* type, atom, listp and numberp are checked; integerp is not defined.
- [x] **Catching errors**: `vl-catch-all-apply`, `vl-catch-all-error-p`, `vl-catch-all-error-message`. Runs a function and returns an error value instead of stopping the program (in 220 of 2,778 public .lsp files).
- [x] **Reading and running text**: `read`, `eval`. Reads a LISP value from text, and runs a LISP value (in 198 of 2,778 public .lsp files).
- [x] **Maths functions**: `abs`, `fix`, `float`, `sqrt`, `sin`, `cos`, `atan`, `expt`, `max`, `min`, `rem`, `logand`. Roots, trigonometry, rounding, limits and bit masks (in 195 of 2,778 public .lsp files).
- [x] **Text to numbers**: `atof`, `atoi`, `distof`, `angtof`. Reads a number, a distance or an angle from text (in 179 of 2,778 public .lsp files).
- [x] **Pattern matching**: `wcmatch`. Tests a string against a wildcard pattern (in 132 of 2,778 public .lsp files).
- [x] **Loading a file**: `load`. Loads and runs a LISP file (in 101 of 2,778 public .lsp files).
- [x] **String search and replace**: `vl-string-search`, `vl-string-subst`, `vl-string-position`, `vl-string-trim`, `vl-string-translate`. Finds, replaces and trims text inside strings (in 91 of 2,778 public .lsp files).
- [x] **List sorting and filtering**: `vl-sort`, `vl-remove-if`, `vl-remove`, `vl-some`, `vl-every`. Sorts a list and keeps or drops items that pass a test (in 69 of 2,778 public .lsp files).
- [x] **Characters and lists of characters**: `ascii`, `chr`, `vl-string->list`, `vl-list->string`. Converts between characters, codes and strings (in 68 of 2,778 public .lsp files).
- [x] **Angle to text**: `angtos`. Turns an angle into text in the drawing's angle units (in 42 of 2,778 public .lsp files).
- [x] **Symbol functions**: `boundp`, `set`, `vl-symbol-name`, `vl-symbol-value`. Tests and reads symbols by name (in 38 of 2,778 public .lsp files).
- [x] **Error handler**: `*error*`. A function named `*error*` runs when a command fails, so the plug-in can restore settings (in 23 of 2,778 public .lsp files).
- [x] **Commands typed at the prompt**: `defun c:NAME`. A function whose name starts `c:` runs when its name is typed at the command line.

### Reading the drawing

- [x] **Entity data**: `entget`. Reads an entity as a list of DXF group codes and values (in 708 of 2,778 public .lsp files).
- [x] **CMDECHO**: `getvar`, `setvar`. Whether prompts are echoed while a plug-in runs (in 491 of 2,778 public .lsp files) (kept, no effect).
- [x] **Selection set size and items**: `ssname`. Gets an entity name from a selection set by index (in 464 of 2,778 public .lsp files).
- [x] **Selection set length**: `sslength`. Counts the items in a selection set (in 407 of 2,778 public .lsp files).
- [x] **CLAYER**: `getvar`, `setvar`. Current layer (in 331 of 2,778 public .lsp files).
- [x] **OSMODE**: `getvar`, `setvar`. Running object snap settings (in 259 of 2,778 public .lsp files) (kept, no effect).
- [x] **Walking the drawing**: `entnext`, `entlast`, `handent`. Steps through entities in order, gets the last one made, and finds one by its handle (in 245 of 2,778 public .lsp files).
- [x] **LAYER table**: `tblsearch "LAYER"`, `tblnext`, `tblobjname`. Finds a layer by name and steps through the layer table (`tblsearch` in 180 of 2,778 public .lsp files, for all tables) (in 180 of 2,778 public .lsp files).
- [x] **BLIPMODE**: `getvar`, `setvar`. Whether blip marks are drawn (in 128 of 2,778 public .lsp files) (kept, no effect).
- [x] **Selection by filter**: `ssget "X"`. Selects objects that match a filter list across the drawing (`X` in 120 of 2,778 public .lsp files; `_X` in 40).
- [x] **Selection set additions**: `ssadd`. Makes a new selection set or adds an entity to one (in 109 of 2,778 public .lsp files).
- [x] **VIEWSIZE**: `getvar`, `setvar`. Height of the view (in 68 of 2,778 public .lsp files) (kept, no effect).
- [x] **DIMSCALE**: `getvar`, `setvar`. Overall dimension scale (in 62 of 2,778 public .lsp files) (kept, no effect).
- [x] **Selection by previous set**: `ssget "P"`. Selects the objects in the previous selection set (`P` in 61 of 2,778 public .lsp files; `_P` in 5).
- [x] **TEXTSTYLE**: `getvar`, `setvar`. Current text style (in 60 of 2,778 public .lsp files) (kept, no effect).
- [x] **EXTMAX**: `getvar`, `setvar`. Upper corner of the drawing extents (in 49 of 2,778 public .lsp files).
- [x] **ORTHOMODE**: `getvar`, `setvar`. Ortho mode on or off (in 47 of 2,778 public .lsp files) (kept, no effect).
- [x] **TEXTSIZE**: `getvar`, `setvar`. Default text height (in 47 of 2,778 public .lsp files).
- [x] **LUPREC**: `getvar`, `setvar`. Precision of linear units (in 45 of 2,778 public .lsp files) (kept, no effect).
- [x] **DWGNAME**: `getvar`, `setvar`. Drawing file name (in 42 of 2,778 public .lsp files).
- [x] **ACADVER**: `getvar`, `setvar`. Program version (in 42 of 2,778 public .lsp files).
- [x] **Selection set removals**: `ssdel`. Removes an entity from a selection set (in 40 of 2,778 public .lsp files).
- [x] **CECOLOR**: `getvar`, `setvar`. Current entity colour (in 40 of 2,778 public .lsp files).
- [x] **DIMZIN**: `getvar`, `setvar`. Zero suppression in dimension text (in 37 of 2,778 public .lsp files) (kept, no effect).
- [x] **PICKBOX**: `getvar`, `setvar`. Size of the pick box (in 34 of 2,778 public .lsp files) (kept, no effect).
- [x] **LASTPOINT**: `getvar`, `setvar`. Last point picked (in 34 of 2,778 public .lsp files).
- [x] **DIMTXT**: `getvar`, `setvar`. Dimension text height (in 31 of 2,778 public .lsp files) (kept, no effect).
- [x] **APERTURE**: `getvar`, `setvar`. Size of the object snap aperture (in 27 of 2,778 public .lsp files) (kept, no effect).
- [x] **TILEMODE**: `getvar`, `setvar`. Model space or paper space (in 27 of 2,778 public .lsp files) (kept, no effect).
- [ ] **Named object dictionary**: `namedobjdict`. Gets the drawing's top-level dictionary (in 27 of 2,778 public .lsp files). *Partly:* the dictionary is kept in memory for the session, not saved in the drawing.
- [x] **CMDACTIVE**: `getvar`, `setvar`. Which kinds of command are running (in 26 of 2,778 public .lsp files).
- [x] **ATTREQ**: `getvar`, `setvar`. Whether attribute values are asked for on insert (in 26 of 2,778 public .lsp files) (kept, no effect).
- [ ] **Dictionaries**: `dictsearch`, `dictadd`, `dictnext`, `dictremove`, `dictrename`. Finds, adds, lists and removes items in dictionaries that hang off objects (in 26 of 2,778 public .lsp files). *Partly:* dictionaries are kept in memory for the session, not saved in the drawing.
- [x] **Current selection**: `sssetfirst`. Sets the selection that is shown as selected (in 24 of 2,778 public .lsp files).
- [x] **FILLETRAD**: `getvar`, `setvar`. Fillet radius (in 24 of 2,778 public .lsp files).
- [x] **ERRNO**: `getvar`, `setvar`. Error code of the last failed step (in 23 of 2,778 public .lsp files) (kept, no effect).
- [x] **HIGHLIGHT**: `getvar`, `setvar`. Whether selected objects are highlighted (in 23 of 2,778 public .lsp files) (kept, no effect).
- [ ] **Extended data (XDATA)**: `regapp`. Registers an application name before its data is attached to entities (in 19 of 2,778 public .lsp files). *Partly:* the application name is registered in memory for the session; XDATA is not saved in the drawing.
- [x] **Selection by crossing**: `ssget "C"`. Selects objects inside or crossing a box (`C` in 15 of 2,778 public .lsp files; `_C` in 13).
- [x] **Selection by last**: `ssget "L"`. Selects the last object made (`L` in 14 of 2,778 public .lsp files; `_:L` in 13).
- [x] **Selection by window**: `ssget "W"`. Selects objects wholly inside a box (`W` in 6 of 2,778 public .lsp files; `_W` in 5).
- [x] **Selection by implied set**: `ssget "I"`. Selects the objects already picked when the command started (`I` in 4 of 2,778 public .lsp files; `_I` in 6).
- [ ] **Filter tests**: `ssget` with a filter list, group `-4`. A `-4` group holds the test in a filter: `<`, `<=`, `=`, `/=`, `>=`, `>`, `*`, `&`, `&=` (in 4 of 2,778 public .lsp files, as a `cons` key). *Partly:* the tests are checked except < and >=.
- [x] **Selection by fence**: `ssget "F"`. Selects objects a fence line crosses (`F` in 2 of 2,778 public .lsp files; `_F` in 4).
- [ ] **LINE data**: `entget`. Start and end points, thickness and extrusion direction. *Partly:* start and end points work; the thickness is not written, and the extrusion is always up.
- [ ] **CIRCLE data**: `entget`. Centre, radius and thickness. *Partly:* centre and radius work; the thickness is not written.
- [x] **ARC data**: `entget`. Centre, radius, and start and end angles.
- [ ] **LWPOLYLINE data**: `entget`. Vertices with their widths and bulges, constant width, and the closed flag. *Partly:* vertices and the closed flag work; bulges and widths are read back as 0, so a curved edge comes back as points.
- [x] **POLYLINE and VERTEX data**: `entget`, `entnext`. Old-style polylines: the header, one VERTEX per point, then the end marker.
- [ ] **TEXT data**: `entget`. Insertion point, height, text string, rotation and style. *Partly:* the point, height, text and rotation work; the style is always Standard.
- [ ] **MTEXT data**: `entget`. Insertion point, height, width, formatted text and attachment. *Partly:* the point, height and text work; an MTEXT is read back as a TEXT, without width or attachment.
- [ ] **INSERT and ATTRIB data**: `entget`, `entnext`. Block name, insertion point, scales and rotation; the attributes follow as ATTRIB entities. *Partly:* the block name, point and rotation work; the scales are read back as 1 and attributes are not kept.
- [x] **POINT data**: `entget`. Location.
- [ ] **ELLIPSE data**: `entget`. Centre, major axis end, ratio and start and end parameters. *Partly:* all of these are written back; no check reads an ellipse back through entget.
- [ ] **SPLINE data**: `entget`. Degree, knots, control points and flags. *Partly:* a spline comes back as a polyline through its points; degree, knots and flags are not kept.
- [ ] **HATCH data**: `entget`. Pattern name, solid flag, boundary loops and pattern style.
- [ ] **DIMENSION data**: `entget`. Text override, definition and middle points, extension points, type and style.
- [ ] **3DFACE data**: `entget`. Four corner points. *Partly:* the four corners come back, as a closed LWPOLYLINE rather than a 3DFACE.
- [ ] **SOLID data**: `entget`. Four corner points. *Partly:* the four corners come back, as a closed LWPOLYLINE rather than a SOLID.
- [ ] **LEADER data**: `entget`. Vertices, arrow flag and dimension style.
- [ ] **VIEWPORT data**: `entget`. Centre, width and height, status and id, and view centre.
- [x] **Selection by the user**: `ssget`. Asks the user to pick objects on screen, with no mode string.
- [x] **Selection set membership**: `ssmemb`. Tests whether an entity is in a selection set.
- [x] **LTYPE table**: `tblsearch "LTYPE"`, `tblnext`, `tblobjname`. Finds a linetype by name and steps through the linetype table.
- [x] **STYLE table**: `tblsearch "STYLE"`, `tblnext`, `tblobjname`. Finds a text style by name and steps through the style table.
- [x] **BLOCK table**: `tblsearch "BLOCK"`, `tblnext`, `tblobjname`. Finds a block definition by name and steps through the block table.
- [x] **DIMSTYLE table**: `tblsearch "DIMSTYLE"`, `tblnext`, `tblobjname`. Finds a dimension style by name and steps through the table.
- [ ] **UCS table**: `tblsearch "UCS"`, `tblnext`, `tblobjname`. Finds a named coordinate system and steps through the table. *Partly:* the table is always empty, so nothing is found.
- [ ] **VIEW table**: `tblsearch "VIEW"`, `tblnext`, `tblobjname`. Finds a saved view and steps through the table. *Partly:* the table is always empty, so nothing is found.
- [x] **VPORT table**: `tblsearch "VPORT"`, `tblnext`, `tblobjname`. Finds a viewport configuration and steps through the table.
- [x] **APPID table**: `tblsearch "APPID"`, `tblnext`, `tblobjname`. Finds a registered application name and steps through the table.
- [x] **Other system variables**: `getvar`, `setvar`. Any other variable in the list, such as EXTMIN, CELTYPE and LUNITS (most are kept, no effect).

### Drawing and changing objects

- [x] **Run a command**: `command`. Runs a command as if typed; each list item is one input, and an empty string is Enter (in 1,174 of 2,778 public .lsp files).
- [x] **command: LINE**: `command`. Draws lines between points (in 344 of 2,778 public .lsp files).
- [ ] **command: LAYER**: `command`. Creates, sets and changes layers; `-LAYER` takes the same options at the prompt (in 302 of 2,778 public .lsp files). *Partly:* most options change the layers; LOCK and LINETYPE are accepted and have no effect.
- [x] **command: SETVAR**: `command`. Sets a system variable from the command line (in 232 of 2,778 public .lsp files).
- [x] **Change an entity**: `entmod`. Changes an entity from its DXF list (in 231 of 2,778 public .lsp files).
- [x] **command: TEXT**: `command`. Places single-line text (in 176 of 2,778 public .lsp files).
- [ ] **command: INSERT**: `command`. Places a block reference (in 135 of 2,778 public .lsp files). *Partly:* unscaled inserts work; scaled inserts are refused.
- [x] **command: UNDO**: `command`. Groups changes into one undo step (`BE` begins, `E` ends) (in 125 of 2,778 public .lsp files).
- [ ] **command: PLINE**: `command`. Draws polylines, with width and arc options (in 124 of 2,778 public .lsp files). *Partly:* lines and closing work; the arc option is refused and the start and end widths are ignored.
- [x] **Making an entity from a DXF list**: `entmake`, `entmakex`. Makes a new entity from a list of DXF group codes and values (`entmake` in 121 of 2,778 public .lsp files; `entmakex` in 87).
- [x] **Delete an entity**: `entdel`. Deletes an entity by name (in 120 of 2,778 public .lsp files).
- [x] **command: ERASE**: `command`. Deletes objects (in 117 of 2,778 public .lsp files).
- [ ] **command: VSLIDE**: `command`. Shows a slide file in the view (in 105 of 2,778 public .lsp files). *Partly:* asks for the file name and shows nothing.
- [x] **command: SELECT**: `command`. Makes a selection set (in 103 of 2,778 public .lsp files).
- [x] **command: ARC**: `command`. Draws arcs (in 94 of 2,778 public .lsp files).
- [x] **command: CIRCLE**: `command`. Draws circles by centre and radius, or by diameter (in 87 of 2,778 public .lsp files).
- [x] **command: ZOOM**: `command`. Changes the view (extents, window, scale) (in 68 of 2,778 public .lsp files).
- [ ] **command: REDRAW**: `command`. Redraws the view (in 67 of 2,778 public .lsp files). *Partly:* the page redraws each change anyway, so the command itself does nothing.
- [x] **command: COPY**: `command`. Copies a selection from a base point (in 59 of 2,778 public .lsp files).
- [ ] **command: BREAK**: `command`. Breaks an object between two points (in 58 of 2,778 public .lsp files). *Partly:* lines, circles and arcs work; other objects are refused.
- [x] **command: MOVE**: `command`. Moves a selection from a base point (in 53 of 2,778 public .lsp files).
- [ ] **command: CHANGE**: `command`. Changes properties of an object, such as layer, colour or points (in 51 of 2,778 public .lsp files). *Partly:* the colour, layer and lineweight properties work; LType and Elevation are accepted and not kept, and only the Properties option is supported.
- [x] **command: FILLET**: `command`. Rounds the corner between two objects (in 48 of 2,778 public .lsp files).
- [ ] **command: UCS**: `command`. Sets the user coordinate system (in 46 of 2,778 public .lsp files). *Partly:* World is accepted; any other coordinate system is refused.
- [ ] **command: PEDIT**: `command`. Edits polylines: close, join, width (in 45 of 2,778 public .lsp files). *Partly:* Join works and is checked; Close and Open are done but not checked; Width is accepted and ignored.
- [ ] **command: OSNAP**: `command`. Sets object snap modes (in 39 of 2,778 public .lsp files). *Partly:* the modes are stored in OSMODE; no point is snapped to them.
- [x] **command: EXPLODE**: `command`. Breaks compound objects into their parts (in 36 of 2,778 public .lsp files).
- [ ] **command: HATCH**: `command`. Fills an area with a pattern (in 35 of 2,778 public .lsp files).
- [x] **Update an entity on screen**: `entupd`. Redraws an entity after a change made with `entmod` (in 34 of 2,778 public .lsp files).
- [ ] **command: TRIM**: `command`. Trims objects to cutting edges (in 34 of 2,778 public .lsp files). *Partly:* only lines can be trimmed; other objects are refused.
- [x] **command: COLOR**: `command`. Sets the current colour (in 32 of 2,778 public .lsp files).
- [x] **command: MIRROR**: `command`. Mirrors a selection about a line (in 32 of 2,778 public .lsp files).
- [x] **Run a command with Visual LISP**: `vl-cmdf`. Runs a command using the same input order as `command` (in 30 of 2,778 public .lsp files).
- [x] **command: OFFSET**: `command`. Makes parallel copies at a distance (in 30 of 2,778 public .lsp files).
- [x] **command: ROTATE**: `command`. Rotates a selection about a base point (in 29 of 2,778 public .lsp files).
- [ ] **command: LINETYPE**: `command`. Loads or sets linetypes (in 25 of 2,778 public .lsp files). *Partly:* Set and Load are accepted; Create is refused, and no linetype is loaded from a file.
- [ ] **command: DIMALIGNED**: `command`. Places an aligned dimension (in 25 of 2,778 public .lsp files).
- [ ] **command: STYLE**: `command`. Creates or changes text styles (in 25 of 2,778 public .lsp files). *Partly:* the height is kept as TEXTSIZE; no text style is created.
- [x] **command: AREA**: `command`. Reports area and perimeter (in 23 of 2,778 public .lsp files).
- [ ] **command: CHPROP**: `command`. Changes properties such as layer, colour or linetype (in 22 of 2,778 public .lsp files). *Partly:* the colour and layer properties work; LType and Elevation are accepted and not kept.
- [ ] **command: DIM**: `command`. Enters the dimension prompt (in 21 of 2,778 public .lsp files).
- [x] **command: SCALE**: `command`. Scales a selection from a base point (in 20 of 2,778 public .lsp files).
- [x] **command: ARRAY**: `command`. Makes rectangular or polar arrays (in 18 of 2,778 public .lsp files).
- [x] **command: RECTANGLE**: `command`. Draws a rectangle (RECTANGLE is an alias of RECTANG) (in 18 of 2,778 public .lsp files).
- [x] **command: RECTANG**: `command`. Draws a rectangle, under the other spelling used in public plug-ins (in 18 of 2,778 public .lsp files).
- [x] **command: POINT**: `command`. Places point objects (in 18 of 2,778 public .lsp files).
- [ ] **command: REGEN**: `command`. Regenerates the drawing (in 18 of 2,778 public .lsp files). *Partly:* the page redraws each change anyway, so the command itself does nothing.
- [ ] **command: BHATCH**: `command`. Fills an area found from a boundary (in 15 of 2,778 public .lsp files).
- [x] **command: CHAMFER**: `command`. Bevels the corner between two objects (in 15 of 2,778 public .lsp files).
- [ ] **command: U**: `command`. Undoes the last step (short form of UNDO) (in 11 of 2,778 public .lsp files). *Partly:* undoes one step; no check runs it.
- [x] **command: 3DFACE**: `command`. Draws a three-dimensional face (in 5 of 2,778 public .lsp files).
- [x] **Make a LINE**: `entmake`, `entmakex`. Makes a LINE from a DXF list.
- [x] **Make a CIRCLE**: `entmake`, `entmakex`. Makes a CIRCLE from a DXF list.
- [x] **Make an ARC**: `entmake`, `entmakex`. Makes an ARC from a DXF list.
- [x] **Make an LWPOLYLINE**: `entmake`, `entmakex`. Makes a lightweight polyline from a DXF list.
- [x] **Make a POLYLINE with VERTEX**: `entmake`, `entmakex`. Makes an old-style polyline, its vertices and the end marker.
- [x] **Make TEXT**: `entmake`, `entmakex`. Makes a single-line text entity.
- [ ] **Make MTEXT**: `entmake`, `entmakex`. Makes a multi-line text entity. *Partly:* the text, height and attachment are made; formatting codes are dropped.
- [ ] **Make an INSERT with ATTRIB**: `entmake`, `entmakex`. Makes a block reference and its attribute entities. *Partly:* the block reference is made with its name, point and angle, at scale 1; ATTRIB entities are made as plain text, not attached.
- [x] **Make a POINT**: `entmake`, `entmakex`. Makes a point.
- [x] **Make an ELLIPSE**: `entmake`, `entmakex`. Makes an ellipse.
- [ ] **Make a SPLINE**: `entmake`, `entmakex`. Makes a spline. *Partly:* the points become a polyline through them, not a spline curve.
- [ ] **Make a HATCH**: `entmake`, `entmakex`. Makes a hatch with its boundary loops.
- [ ] **Make a DIMENSION**: `entmake`, `entmakex`. Makes a dimension.
- [x] **Make a 3DFACE**: `entmake`, `entmakex`. Makes a three-dimensional face.
- [x] **Make a SOLID**: `entmake`, `entmakex`. Makes a filled quadrilateral.
- [ ] **Make a LEADER**: `entmake`, `entmakex`. Makes a leader line with its vertices.
- [ ] **Make a VIEWPORT**: `entmake`, `entmakex`. Makes a paper space viewport.
- [x] **Run a command and wait**: `command-s`. Runs a command and waits for each step to finish.
- [x] **Pause for the user**: `pause`. A pause in a `command` list, so the user picks a point or types a value.

### ActiveX (vla- and vlax-)

- [x] **Entity name to object**: `vlax-ename->vla-object`. Turns an entity name into an ActiveX object (in 279 of 2,778 public .lsp files).
- [x] **The application object**: `vlax-get-acad-object`. Gets the application object, the start of the object tree: Application, ActiveDocument, ModelSpace, PaperSpace, Layers and the rest (in 241 of 2,778 public .lsp files).
- [x] **The open drawing**: `vla-get-activedocument`. Gets the drawing that is open (in 214 of 2,778 public .lsp files).
- [x] **Walk a collection**: `vlax-for`. Runs a body for each object in a collection (in 132 of 2,778 public .lsp files).
- [ ] **Release an object**: `vlax-release-object`. Frees an ActiveX object (in 113 of 2,778 public .lsp files). *Partly:* the call is accepted and does nothing; no check calls it.
- [x] **Undo marks**: `vla-startundomark`, `vla-endundomark`. Groups changes made through ActiveX into one undo step (in 91 of 2,778 public .lsp files).
- [ ] **Invoke (generic)**: `vlax-invoke`. Calls a method by name. Not in Autodesk's 2021 AutoLISP function list; used by many public plug-ins (in 87 of 2,778 public .lsp files). *Partly:* defined; no check calls it (vlax-invoke-method is checked).
- [x] **Model space**: `vla-get-modelspace`. Gets the model space block, where new entities go (in 86 of 2,778 public .lsp files).
- [x] **Safearray to list**: `vlax-safearray->list`. Turns a safearray into a list (in 84 of 2,778 public .lsp files).
- [x] **Collection item**: `vla-item`. Gets an item from a collection by index or name (in 78 of 2,778 public .lsp files).
- [x] **Read a property**: `vlax-get-property`, `vla-get-name`. Reads a property by its name, or through a `vla-get-` call (in 74 of 2,778 public .lsp files).
- [x] **Delete an object**: `vla-delete`. Deletes an object through ActiveX (in 74 of 2,778 public .lsp files).
- [x] **3D point helper**: `vlax-3d-point`. Makes a three-dimensional point for ActiveX calls. Not in Autodesk's 2021 AutoLISP function list (in 73 of 2,778 public .lsp files).
- [x] **Generic get and put**: `vlax-get`, `vlax-put`. Reads or sets a property by name. Not in Autodesk's 2021 AutoLISP function list; used by many public plug-ins (in 68 of 2,778 public .lsp files).
- [ ] **Property available check**: `vlax-property-available-p`. Tests whether a property exists on an object (in 68 of 2,778 public .lsp files). *Partly:* defined; no check calls it.
- [x] **Variants**: `vlax-make-variant`, `vlax-variant-value`. Makes a variant, and reads the value inside one (in 66 of 2,778 public .lsp files).
- [x] **Curves**: `vlax-curve-getendparam`, `vlax-curve-getpointatdist`, `vlax-curve-getpointatparam`, `vlax-curve-getdistatparam`, `vlax-curve-getclosestpointto`, `vlax-curve-getstartpoint`, `vlax-curve-getendpoint`. Reads points, parameters and distances along a curve (in 58 of 2,778 public .lsp files).
- [x] **Write a property**: `vlax-put-property`, `vla-put-layer`. Sets a property, such as the layer of an entity (in 57 of 2,778 public .lsp files).
- [x] **Object to entity name**: `vlax-vla-object->ename`. Turns an ActiveX object into an entity name (in 53 of 2,778 public .lsp files).
- [x] **Make a safearray**: `vlax-make-safearray`, `vlax-safearray-fill`. Makes a safearray and fills it (in 52 of 2,778 public .lsp files).
- [x] **Entity text**: `vla-get-textstring`, `vla-put-textstring`. Reads and sets the text of a text entity (in 51 of 2,778 public .lsp files).
- [x] **Invoke a method**: `vlax-invoke-method`. Calls a method on an object by name (in 34 of 2,778 public .lsp files).
- [x] **Bounding box**: `vla-getboundingbox`. Gets the corners of an entity's bounding box (in 31 of 2,778 public .lsp files).
- [ ] **Entity layer, lock and linetype**: `vla-put-layer`, `vla-put-lock`, `vla-put-linetype`. Sets the layer, lock state or linetype of an entity (in 30 of 2,778 public .lsp files). *Partly:* the layer is set; the lock and linetype are stored and read back, but nothing is checked on the drawing.
- [x] **ModelSpace Add (generic)**: `vla-add`. Adds an object through the generic add call (in 29 of 2,778 public .lsp files).
- [x] **Paper space**: `vla-get-paperspace`. Gets the paper space block (in 23 of 2,778 public .lsp files).
- [x] **ModelSpace AddLine**: `vla-addline`. Adds a LINE (in 17 of 2,778 public .lsp files).
- [x] **Safearray elements**: `vlax-safearray-put-element`, `vlax-safearray-get-element`. Sets and reads one element of a safearray (in 16 of 2,778 public .lsp files).
- [x] **ModelSpace AddMText**: `vla-addmtext`. Adds multi-line text (in 14 of 2,778 public .lsp files).
- [x] **ModelSpace AddText**: `vla-addtext`. Adds single-line text (in 14 of 2,778 public .lsp files).
- [ ] **Erased check**: `vlax-erased-p`. Tests whether an object has been erased (in 13 of 2,778 public .lsp files). *Partly:* defined; no check calls it.
- [ ] **ModelSpace AddTable**: `vla-addtable`. Adds a table (in 12 of 2,778 public .lsp files).
- [x] **ModelSpace InsertBlock**: `vla-insertblock`. Places a block reference (in 12 of 2,778 public .lsp files).
- [x] **ModelSpace AddLightWeightPolyline**: `vla-addlightweightpolyline`. Adds a lightweight polyline (in 8 of 2,778 public .lsp files).
- [x] **ModelSpace AddCircle**: `vla-addcircle`. Adds a circle (in 6 of 2,778 public .lsp files).
- [ ] **ModelSpace AddLeader**: `vla-addleader`. Adds a leader (in 4 of 2,778 public .lsp files).
- [ ] **ModelSpace AddMLeader**: `vla-addmleader`. Adds a multi-leader (in 4 of 2,778 public .lsp files).
- [ ] **Application data**: `vlax-ldata-get`, `vlax-ldata-put`, `vlax-ldata-delete`, `vlax-ldata-test`, `vlax-ldata-list`. Stores and reads named data kept with the program, not the drawing (`vlax-ldata-get` in 4 of 2,778 public .lsp files). *Partly:* the data is kept in memory for the session; vlax-ldata-test is not defined.
- [x] **ModelSpace AddPoint**: `vla-addpoint`. Adds a point (in 3 of 2,778 public .lsp files).
- [ ] **ModelSpace AddRegion**: `vla-addregion`. Adds a region (in 3 of 2,778 public .lsp files).
- [ ] **ModelSpace AddDimAligned**: `vla-adddimaligned`. Adds an aligned dimension (in 2 of 2,778 public .lsp files).
- [x] **ModelSpace AddCylinder**: `vla-addcylinder`. Adds a solid cylinder (in 2 of 2,778 public .lsp files).
- [x] **ModelSpace AddSphere**: `vla-addsphere`. Adds a solid sphere (in 2 of 2,778 public .lsp files).

### Layers, blocks, materials and other tables

- [x] **Layer collection**: `vla-get-layers`. Gets the layers of the drawing (in 67 of 2,778 public .lsp files).
- [x] **Blocks collection**: `vla-get-blocks`. Gets the block definitions of the drawing (in 50 of 2,778 public .lsp files).
- [ ] **Material on an entity**: `vla-get-Material`. Reads the material property listed on most entity objects in the data.
- [ ] **Layer state**: `layerstate-save`, `layerstate-restore`, `layerstate-getnames`, `layerstate-export`, `layerstate-import`. Saves, restores and moves named sets of layer settings. No count yet. *Partly:* save, restore, names, layers, rename and delete work and are checked; export and import are not defined.
- [x] **Tables by name**: `tblsearch`, `tblnext`. Finds entries in the layer, block, style and other tables; the table rows are under Reading the drawing.

### Asking the user

- [x] **Pick a point**: `getpoint`. Asks the user to pick a point or type coordinates (in 746 of 2,778 public .lsp files).
- [x] **Text input**: `getstring`. Asks for a line of text (in 492 of 2,778 public .lsp files).
- [x] **Real number input**: `getreal`. Asks for a real number (in 410 of 2,778 public .lsp files).
- [x] **Pick an entity**: `entsel`. Asks the user to pick one entity; returns its name and the pick point (in 355 of 2,778 public .lsp files).
- [x] **Integer input**: `getint`. Asks for a whole number (in 273 of 2,778 public .lsp files).
- [x] **Keyword setup**: `initget`. Sets which answers are allowed next, and the keywords (in 252 of 2,778 public .lsp files).
- [x] **Keyword input**: `getkword`. Asks for one of the keywords set with `initget` (in 150 of 2,778 public .lsp files).
- [x] **Message box**: `alert`. Shows a message box (in 145 of 2,778 public .lsp files).
- [x] **Distance**: `getdist`. Asks for a distance, or two points to measure (in 137 of 2,778 public .lsp files).
- [x] **Angle**: `getangle`. Asks for an angle (in 65 of 2,778 public .lsp files).
- [x] **File dialog**: `getfiled`. Shows the file open or save dialog (in 57 of 2,778 public .lsp files).
- [x] **Read input events**: `grread`. Reads mouse and keyboard events while a plug-in runs (in 46 of 2,778 public .lsp files).
- [x] **Corner of a box**: `getcorner`. Asks for the second corner of a box, from a first point (in 30 of 2,778 public .lsp files).
- [x] **Pick an entity with more detail**: `nentsel`. Picks an entity, with more detail than `entsel` returns (in 29 of 2,778 public .lsp files).
- [x] **Pick an entity, point variant**: `nentselp`. Picks an entity; a variant of `nentsel` (in 19 of 2,778 public .lsp files).
- [x] **Orientation**: `getorient`. Asks for an angle using the pick of a direction.
- [x] **Colour dialog**: `acad_colordlg`. Shows the colour chooser.
- [x] **True colour dialog**: `acad_truecolordlg`. Shows the true colour chooser.

### Dialogs and windows a plug-in builds

DCL files are plain text. The tile rows follow the list of 31 tile kinds; the counts are uses in public `.dcl` files.

- [x] **Tile: edit_box**: `edit_box`. Tile kind used in DCL dialogs (431 uses in 30 public .dcl files).
- [x] **Tile: row**: `row`. Tile kind used in DCL dialogs (297 uses in 48 public .dcl files).
- [x] **Tile: text**: `text`. Tile kind used in DCL dialogs (242 uses in 42 public .dcl files).
- [x] **Tile: button**: `button`. Tile kind used in DCL dialogs (219 uses in 36 public .dcl files).
- [x] **Tile: column**: `column`. Tile kind used in DCL dialogs (167 uses in 31 public .dcl files).
- [x] **Tile: dialog**: `dialog`. Tile kind used in DCL dialogs (116 uses in 70 public .dcl files).
- [x] **Tile: radio_button**: `radio_button`. Tile kind used in DCL dialogs (116 uses in 18 public .dcl files).
- [x] **Tile: spacer**: `spacer`. Tile kind used in DCL dialogs (114 uses in 12 public .dcl files).
- [ ] **Tile: boxed_row**: `boxed_row`. Tile kind used in DCL dialogs (64 uses in 12 public .dcl files).
- [x] **Tile: boxed_column**: `boxed_column`. Tile kind used in DCL dialogs (56 uses in 17 public .dcl files).
- [x] **Tile: popup_list**: `popup_list`. Tile kind used in DCL dialogs (56 uses in 17 public .dcl files).
- [x] **Tile: toggle**: `toggle`. Tile kind used in DCL dialogs (48 uses in 17 public .dcl files).
- [x] **Tile: list_box**: `list_box`. Tile kind used in DCL dialogs (33 uses in 20 public .dcl files).
- [x] **Tile: text_part**: `text_part`. Tile kind used in DCL dialogs (18 uses in 7 public .dcl files).
- [x] **Tile: image_button**: `image_button`. Tile kind used in DCL dialogs (13 uses in 9 public .dcl files).
- [ ] **Tile: radio_column**: `radio_column`. Tile kind used in DCL dialogs (12 uses in 5 public .dcl files).
- [x] **Tile: radio_row**: `radio_row`. Tile kind used in DCL dialogs (11 uses in 7 public .dcl files).
- [ ] **Tile: boxed_radio_column**: `boxed_radio_column`. Tile kind used in DCL dialogs (11 uses in 5 public .dcl files).
- [x] **Tile: slider**: `slider`. Tile kind used in DCL dialogs (7 uses in 5 public .dcl files).
- [x] **Tile: image**: `image`. Tile kind used in DCL dialogs (7 uses in 7 public .dcl files).
- [ ] **Tile: concatenation**: `concatenation`. Tile kind used in DCL dialogs (5 uses in 5 public .dcl files).
- [ ] **Tile: boxed_radio_row**: `boxed_radio_row`. Tile kind used in DCL dialogs (4 uses in 4 public .dcl files).
- [x] **Tile: spacer_1**: `spacer_1`. Tile kind used in DCL dialogs (4 uses in 1 public .dcl files).
- [x] **Tile: spacer_0**: `spacer_0`. Tile kind used in DCL dialogs (1 uses in 1 public .dcl files).
- [ ] **Tile: paragraph**: `paragraph`. Tile kind used in DCL dialogs (1 uses in 1 public .dcl files).
- [x] **Tile: errtile**: `errtile`. Tile kind used in DCL dialogs (1 uses in 1 public .dcl files).
- [x] **Tile: ok_cancel**: `ok_cancel`. Tile kind from the list; no count yet.
- [x] **Tile: ok_cancel_help**: `ok_cancel_help`. Tile kind from the list; no count yet.
- [x] **Tile: ok_cancel_help_errtile**: `ok_cancel_help_errtile`. Tile kind from the list; no count yet.
- [x] **Tile: ok_cancel_help_info**: `ok_cancel_help_info`. Tile kind from the list; no count yet.
- [x] **Tile: ok_only**: `ok_only`. Tile kind from the list; no count yet.


- [ ] **Labels, keys and mnemonics**: `label`, `key`, `mnemonic`. The text shown on a tile, its name in code, and its keyboard shortcut (`label` in 71 public .dcl files; `mnemonic` in 8). *Partly:* label and key are checked; mnemonic is not.
- [ ] **Size and layout**: `width`, `height`, `fixed_width`, `fixed_height`, `edit_width`, `edit_limit`, `aspect_ratio`, `layout`, `alignment`. Tile size in dialog units, and how it is placed (`width` in 39 public .dcl files; `fixed_width` in 19). *Partly:* width, height, edit width and alignment are checked; fixed sizes, edit_limit, aspect_ratio and layout are not.
- [ ] **Values and lists**: `value`, `list`, `multiple_select`, `min_value`, `max_value`, `small_increment`, `big_increment`, `tabs`. Starting values, list contents, and slider limits and steps (`value` in 34 public .dcl files). *Partly:* value, list, multiple_select and the slider limits are checked; the small and big increments and tabs are not.
- [ ] **Buttons and focus**: `is_default`, `is_cancel`, `initial_focus`, `allow_accept`, `is_enabled`, `is_tab_stop`. Which button is the default or cancel, where focus starts, and whether a tile is enabled (`is_default` in 19 public .dcl files). *Partly:* is_default, is_cancel, allow_accept and is_enabled are checked; initial_focus and is_tab_stop are not.
- [ ] **Text and colour**: `color`, `is_bold`, `fixed_width_font`, `password_char`, `tab_truncate`. Text colour, weight, font and display (`color` in 8 public .dcl files). *Partly:* colour is checked; is_bold, fixed_width_font, password_char and tab_truncate are not.
- [x] **Action**: `action`. The action string run when the tile is used (in 9 public .dcl files).
- [ ] **Child tiles**: `children_alignment`, `children_fixed_height`, `children_fixed_width`. How the tiles inside a cluster are placed and sized (`children_alignment` in 2 public .dcl files). *Partly:* children_alignment is applied but no check tests it; the fixed child sizes are not read.

- [x] **Tile action**: `action_tile`. Sets the LISP code that runs when a tile changes; `$value`, `$key` and `$reason` hold the change (in 102 of 2,778 public .lsp files).
- [x] **Set a tile**: `set_tile`. Sets a tile's value (in 100 of 2,778 public .lsp files).
- [x] **Load a DCL file**: `load_dialog`. Opens a DCL file and returns a handle (in 89 of 2,778 public .lsp files).
- [x] **Start a dialog**: `new_dialog`. Starts a named dialog from the open file (in 88 of 2,778 public .lsp files).
- [x] **Show a dialog**: `start_dialog`. Shows the dialog and waits until it closes (in 88 of 2,778 public .lsp files).
- [x] **Unload a DCL file**: `unload_dialog`. Frees a loaded DCL file (in 79 of 2,778 public .lsp files).
- [x] **Read a tile**: `get_tile`. Reads a tile's value (in 65 of 2,778 public .lsp files).
- [x] **List boxes**: `start_list`, `add_list`, `end_list`. Fills a list box (in 52 of 2,778 public .lsp files).
- [x] **Tile mode**: `mode_tile`. Changes a tile's state, such as enabling it (in 44 of 2,778 public .lsp files).
- [x] **End a dialog**: `done_dialog`. Closes the dialog with a status code (in 35 of 2,778 public .lsp files).
- [ ] **Image tiles**: `start_image`, `vector_image`, `fill_image`, `slide_image`, `end_image`. Draws into an image tile (in 23 of 2,778 public .lsp files). *Partly:* slide_image isn't drawn.
- [x] **Image size**: `dimx_tile`, `dimy_tile`. Reads the size of an image tile (in 22 of 2,778 public .lsp files).
- [x] **Tile data**: `client_data_tile`. Attaches data to a tile.
- [x] **End a dialog session**: `term_dialog`. Ends the dialog session.

### Menus, toolbars and commands

- [x] **Run a menu command string**: `menucmd`. Runs a command string as a menu item would (in 162 of 2,778 public .lsp files).
- [ ] **Load a menu file**: `MENU`. Loads an older menu file (in 22 of 2,778 public .lsp files). *Partly:* asks for the file name and loads nothing.
- [ ] **Load a menu file, older form**: `MENULOAD`. Loads a menu file in its older form (in 3 of 2,778 public .lsp files).
- [ ] **Run a script file**: `SCRIPT`. Runs a `.scr` file of typed commands, one line per input (in 2 of 2,778 public .lsp files). *Partly:* a .scr file in an installed package runs from that package's menu; the SCRIPT command is not defined and no check runs it.
- [ ] **Add a menu item**: `vla-addmenuitem`. Adds an item to a menu from ActiveX (in 1 of 2,778 public .lsp files).
- [x] **Menu group lookup**: `menugroup`. Finds a loaded menu group by name.
- [ ] **Load a CUIx file**: `CUILOAD`. Loads a CUIx menu and ribbon file; planned.
- [ ] **Command aliases**: `ALIAS` lines in `acad.pgp`. Short names for commands, from an alias file; planned.
- [ ] **Menu macros**: `^C^C`, `;`, `\`. The macro syntax inside menu items; planned.
- [ ] **Typed c: commands**: `defun c:NAME`. A `c:` function run from a menu item or typed at the prompt; see The language. *Partly:* a c: command typed at the command line runs; menu items do not run them yet.

### Tools and drawing on the view

- [x] **Convert points**: `trans`. Converts points between world, user and display coordinates (in 117 of 2,778 public .lsp files).
- [ ] **Redraw the view**: `redraw`. Redraws the view or one entity (in 113 of 2,778 public .lsp files). *Partly:* the page redraws each change anyway; the function itself does nothing.
- [ ] **Text and graphics screens**: `textscr`, `graphscr`. Switches to the text screen or the graphics screen (`graphscr` in 87 of 2,778 public .lsp files; `textscr` in 36). *Partly:* both are accepted and do nothing; Rodeo has no text screen.
- [ ] **Object snap**: `osnap`. Finds a point by an object snap mode (in 38 of 2,778 public .lsp files). *Partly:* returns the point unchanged; no snapping.
- [x] **Temporary vectors**: `grdraw`. Draws temporary lines and text on the view while a plug-in asks for input (in 26 of 2,778 public .lsp files).
- [x] **Temporary vector lists**: `grvecs`. Draws a list of temporary vectors.
- [x] **Temporary text**: `grtext`. Writes text on the status line or on the view.
- [x] **Clear temporary drawing**: `grclear`. Clears what `grdraw` drew.

### Events

- [ ] **Command reactor**: `vlr-command-reactor`. Runs a function before and after each command (in 12 of 2,778 public .lsp files). *Partly:* the reactor can be set; it does not run yet.
- [ ] **Add and remove reactors**: `vlr-add`, `vlr-remove`, `vlr-reactors`, `vlr-data`. Adds, removes and lists reactors, and stores data with one (`vlr-remove` in 9 of 2,778 public .lsp files). *Partly:* adds, removes and stores data for reactors; vlr-reactors is not checked, and reactors never run.
- [ ] **Object reactor**: `vlr-object-reactor`. Runs a function when a watched object changes (in 6 of 2,778 public .lsp files). *Partly:* the reactor can be set; it does not run yet.
- [ ] **Acdb reactor**: `vlr-acdb-reactor`. Runs a function on database events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Deep clone reactor**: `vlr-deepclone-reactor`. Runs a function when objects are deep cloned.
- [ ] **Document manager reactor**: `vlr-docmanager-reactor`. Runs a function on document open, close and switch. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Drawing reactor**: `vlr-dwg-reactor`. Runs a function on drawing events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **DXF reactor**: `vlr-dxf-reactor`. Runs a function on DXF file read and write events.
- [ ] **Editor reactor**: `vlr-editor-reactor`. Runs a function on editor events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Insert reactor**: `vlr-insert-reactor`. Runs a function when a block is inserted.
- [ ] **Linker reactor**: `vlr-linker-reactor`. Runs a function when applications are loaded or unloaded. *Partly:* the reactor can be set; it does not run yet.
- [ ] **LISP reactor**: `vlr-lisp-reactor`. Runs a function on LISP events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Miscellaneous reactor**: `vlr-miscellaneous-reactor`. Runs a function on miscellaneous program events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Mouse reactor**: `vlr-mouse-reactor`. Runs a function on mouse events. *Partly:* the reactor can be set; it does not run yet.
- [ ] **System variable reactor**: `vlr-sysvar-reactor`. Runs a function when a system variable changes. *Partly:* the reactor can be set; it does not run yet.
- [ ] **Toolbar reactor**: `vlr-toolbar-reactor`. Runs a function on toolbar events.
- [ ] **Undo reactor**: `vlr-undo-reactor`. Runs a function on undo events.
- [ ] **Block write reactor**: `vlr-wblock-reactor`. Runs a function on block write events.
- [ ] **Window reactor**: `vlr-window-reactor`. Runs a function on window events.
- [ ] **External reference reactor**: `vlr-xref-reactor`. Runs a function on external reference events.

### Files, settings and the system

- [x] **Open a file**: `open`. Opens a file for reading or writing (in 402 of 2,778 public .lsp files).
- [x] **Close a file**: `close`. Closes an open file (in 394 of 2,778 public .lsp files).
- [x] **Read and write lines**: `read-line`, `write-line`. Reads and writes lines of text (in 325 of 2,778 public .lsp files).
- [x] **Environment variables**: `getenv`, `setenv`. Reads and sets environment variables (in 71 of 2,778 public .lsp files).
- [x] **List a directory**: `vl-directory-files`. Lists the files in a folder (in 67 of 2,778 public .lsp files).
- [x] **Delete a file**: `vl-file-delete`. Deletes a file (in 49 of 2,778 public .lsp files).
- [ ] **Directory**: `getdir`. Asks for a directory (in 44 of 2,778 public .lsp files).
- [x] **Temporary file name**: `vl-filename-mktemp`. Makes a temporary file name (in 39 of 2,778 public .lsp files).
- [x] **File name parts**: `vl-filename-base`, `vl-filename-directory`, `vl-filename-extension`. Splits a path into its folder, name and extension (in 36 of 2,778 public .lsp files).
- [ ] **Registry read**: `vl-registry-read`. Reads a value from the registry (in 21 of 2,778 public .lsp files). *Partly:* values are kept in memory for the session; the registry itself is not read.
- [x] **Make a folder**: `vl-mkdir`. Creates a folder (in 18 of 2,778 public .lsp files).
- [x] **File size**: `vl-file-size`. Gets the size of a file (in 14 of 2,778 public .lsp files).
- [x] **Read and write characters**: `read-char`, `write-char`. Reads and writes single characters (`write-char` in 12 of 2,778 public .lsp files; `read-char` in 11).
- [x] **Configuration**: `getcfg`. Reads a configuration setting (in 9 of 2,778 public .lsp files).

### Never

- Compiled Visual LISP (`.fas`, `.vlx`): not run and not decoded.
- Encrypted LISP (`.des`, BricsCAD): not run and not decoded.
- VBA (`.dvb`, `VBALOAD`, `vl-vbaload`, `vl-vbarun`): needs the VBA runtime and COM.
- .NET assemblies (`.dll`, `NETLOAD`): compiled code.
- ObjectARX modules (`.arx`, `.crx`, `.dbx`, `arxload`, `arx`): compiled code.
- OpenDCL, a third-party compiled dialog library.
- COM automation of other programs, such as Excel or Word through `vlax-create-object`: needs Windows COM.
- Action macros (`.actm`): not checked, so treated as cannot run until they are.
- The AutoCAD JavaScript API: a different API from the desktop object model.
- Licence checks: Rodeo never answers a plug-in's licence check for it.

## Calls

Rodeo defines 421 of the 502 functions in Autodesk's AutoLISP reference; the list by family is in [calls/autolisp.md](calls/autolisp.md), written from the code by `web/scripts/plugin-ledger.ts`.

| Family | Calls | In Rodeo |
|---|---|---|
| Dialogs (DCL) | 23 | 23 |
| Asking the user | 24 | 24 |
| Commands and the screen | 14 | 14 |
| Entities and tables | 34 | 34 |
| Files | 28 | 20 |
| Express Tools (acet-) | 40 | 3 |
| Layer states | 14 | 7 |
| Arithmetic and math | 40 | 39 |
| Lists and strings | 32 | 32 |
| Control and types | 34 | 28 |
| System and variables | 13 | 13 |
| Other | 26 | 17 |
| Visual LISP (vl-) | 70 | 68 |
| ActiveX (vlax-) | 67 | 66 |
| Reactors (vlr-) | 43 | 33 |
| **All** | **502** | **375** |

## Tested against

Checks in the repository run small programs written for them (`web/src/features/cadplugins/lisp/**/*.check.ts`, about 2,700 assertions).

A census runs public AutoLISP programs inside Rodeo's interpreter, on a blank drawing, with a robot answering the prompts (`web/scripts/lisp-census.ts`; the programs themselves are not in this repository). On 30 November 2026, over 2,778 public `.lsp` files:

| Measure | Count |
|---|---|
| Files read without a syntax error | 2,758 (99.3%) |
| Files that load | 2,250 (81.0%) |
| Commands run | 1,968 |
| Commands that finish | 612, of which 182 change the drawing |
| Commands the robot cancelled at a prompt it couldn't answer | 210 |
| Commands that stop on an error | 1,143 |

Of the errors, 299 are a program wanting another file of its own project, 207 a function Rodeo doesn't have, 118 something this page lists as not in yet, and 85 an AutoCAD command Rodeo doesn't have. A command "finishing" means it ran to its end without an error, not that its result was compared with AutoCAD's.

## Sharing

- [x] **Install from a file or by dropping it on the window**
- [x] **Listed in Plug-ins › Plug-ins from Other Programs…, turned on and off, removed**
- [ ] **A plug-in library to browse and install from inside Rodeo** *Partly:* Plug-ins › Plug-in Library… lists open-source plug-ins and installs them from their GitHub repositories; anyone can install from a repository with Install from GitHub…; there is no way yet to submit, rate or update plug-ins.
