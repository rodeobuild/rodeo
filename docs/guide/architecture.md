# Architecture: walls, doors, slabs and roofs

This page covers walls, doors and windows, slabs, columns, stairs, roofs and spaces, and the Building menu's commands for walls and framing. Tools are in the **Building** group unless noted.

A house can be drawn from a blank drawing: walls in a wall type, doors and windows set in them, a slab and a roof made over the walls, stairs, columns and railings placed, each drawn in plan and in 3D from its own settings and changed afterwards in Object Info, by its handles, or with the Reshape tool. The building tools also work in the 3D view: switch to 3D and draw there.

## Walls

### Wall tool

With the **Wall** tool, click the start, then each corner. Every click past the first places a straight wall from the corner before, one undo step each, the last selected. A double-click, <kbd>Enter</kbd> or <kbd>Esc</kbd> ends the run, and <kbd>Shift</kbd> keeps each wall to 15° steps.

**Preferences** chooses what a new wall is, and how high:

- **A wall type**: a named build-up of layers, such as Brick Cavity Wall, Timber Frame or Stud Partition (see Wall types and layers below). Every drawing offers these, a blank one included. The wall is drawn with a band in plan and a solid in 3D for each layer, in the layer's material, at the height Preferences holds.
- **A wall the drawing has**: a copy of a straight wall in one of the drawing's own styles (one per style, thickness and height), square-ended, with no doors or windows in it, stretched along the line drawn. Its style, thickness, heights, components, plan drawing and 3D are that wall's.
- **A plain wall**, in a drawing with no styled walls: 4", 6", 8" and 1' thick, or 100 to 300 mm in metric. A single white solid.

The wall goes on the active layer in the active class.

A wall type's first layer is its outside. It lies on the left of the way the wall is drawn, so a building drawn clockwise has its outside out. When a run closes on its start the other way round, its walls turn to face out on their own; any wall can be turned with **Flip Sides** in Object Info.

Each wall is mitred to the one before it, in plan and 3D, along the bisector of their corner. Clicking the run's start again closes it, mitring that corner too. A corner sharper than 150°, or walls too short for the cut, stay square. The components' outlines show the mitre as a line across the corner.

Starting or ending at a wall already on the layer:

- **A click on the end of a wall** starts or ends the run there, the two mitred at the corner (unless that wall is joined there already or holds a door or window).
- **A click on a wall's side** starts or ends the run at that wall's face, the new wall's end cut along the face (a tee, refused under 15°). The wall met stays as it is, its face line crossing the joint.

A run ends at a wall it joins.

**Limits:**

- Walls of a wall type and plain walls are not yet opened in Vectorworks. Vectorworks sees a wall of a type as a wall with its plan and solids as drawn, not as one of its own wall styles with components.
- No Vectorworks join records are written, and joined walls are untested in Vectorworks.

### Wall types and layers

A wall type is a name and a list of layers from the wall's outside to its inside. Each layer has a name, a material, a thickness, and two offsets: how far its top stops below the wall's top, and how far its bottom starts above the wall's foot. A negative offset runs past: a brick outer leaf with a bottom offset of −150 mm runs 150 mm below the floor, and an inner leaf with a top offset of 225 mm stops under the floor above.

**Building › Wall Types…** lists the drawing's types, each with its layers drawn as bands. **New…**, **Rename…**, **Duplicate** and **Delete** change the list, and **Edit Layers…** opens a type's layers: add, remove and reorder them, pick each one's material, and type its thickness and offsets, with the wall's section drawn beside them. Every wall of a type follows when its layers change, doors and windows staying where they stand. With walls selected, the dialog can also give them the type picked. A drawing starts with eleven types, from Brick Cavity Wall to Glass Partition; its own list is kept in the drawing.

A selected wall's Object Info lists its layers, with:

- **Style**: any wall type, or a wall of the drawing's to copy. A wall holding doors and windows changes type too, and keeps them.
- **Edit Layers…**: this wall's own layers. It becomes a Custom wall, and the drawing's types stay as they are.
- **Flip Sides**: its outside to its other side.
- **Wall Types…**

**Building › Wall Type** and the right-click menu give the selected walls a type. Each wall of a type carries a Rodeo Wall record with its type's name and layers, which a worksheet can list.

### Curved Wall

With the **Curved Wall** tool, click the wall's start, a point it passes through, and its end. The wall follows the arc through the three, in the layers of a wall build-up, the first layer on the left of the way it is drawn.

Object Info sets its build-up or its own layers, its height and bottom, **Flip Sides**, and **Openings**: holes through every layer, typed as rows of "at | width | height | sill" separated by semicolons, where "at" is the distance along the wall's centre line to the opening's middle. An opening with no sill is a doorway, drawn as a gap in plan; one with a sill is a window, drawn with its glass line. Length, radius, angle, thickness, area and volume are shown. The **Reshape** tool and the 3D handles move its three points.

With the **Door** or **Window** tool, a click on the curved wall sets the door or window there: it stands on the arc where you click, turned to the wall's direction, and faces the side you clicked. Its opening is cut through every layer, and it is an object of its own, with its Mark and schedule entry as in a straight wall. The wall's row for it names it (a fifth column, its id), so they stay together: resizing the door moves the opening, dragging it along the arc (by its leaf, swing or tag) moves the row, deleting the door closes the wall up there, moving or reshaping the wall moves its doors with it, and deleting the wall deletes its doors. Undo turns each of these back as one step. The opening has radial sides and the door is drawn straight, so at a 2 m radius a 900 mm door's middle sits about 50 mm inside the centre line, within the wall's thickness.

A curved wall joins the walls it meets, as you draw or move them. Where its end meets a straight wall, at a corner or along its side, the curved end is cut along the straight wall's near face, and at a corner the straight wall's end moves out to the curved wall's corner. A straight wall whose end is drawn or moved onto a curved wall's side is moved so its end touches that face (the curved wall is not cut; the gap left is under 10 mm for a 200 mm wall on a radius of 2 m or more). Two curved walls that meet end to end are mitred along one line, so the corner closes, and a curved wall that ends at another curved wall's face is cut flat against it. An end joins when it lands anywhere on the other wall, or just outside it, as near as the pointer snaps at the zoom you are at. Moving a wall away takes its join back, and Undo turns a join back with the edit that made it.

As the pointer passes over a curved wall with the Door or Window tool, an outline shows where the door will stand; where it couldn't go (past an end, or over another opening) none is shown.

**Limits:** a curved wall whose end lands between another curved wall's two faces is not joined (the cut would leave a notch): end it at the face. A straight wall's end resting on a curved wall is not moved again when the curved wall moves. A door or window in a curved wall needs the wall's Bottom at 0, and can't be flipped by its hinge (Flip Side turns it round). Vectorworks sees it as a plug-in object with its plan and solids as drawn.

### Changing walls and objects in the 3D view

In the 3D view, with the **Select** tool, the selected object shows handles:

- **A straight wall**: a square at each end, dragged across the floor to move that end (<kbd>⇧</kbd> keeps it on the wall's line; it snaps to other walls' ends), and a triangle on its top, dragged up or down to set its height. A wall of a type keeps its layers' offsets.
- **A slab, roof, railing or curved wall**: a square at each corner of its outline or path.
- **Anything with a height** (a column, a stair, a curtain wall): a triangle on its top.
- **Any object**: a round handle that moves it across the floor.

A line from where the handle was shows where it goes and by how much, in fives of a millimetre. Each drag is one undo step. A drag anywhere else turns the view as usual.

The Wall, Curved Wall, Door, Window, Slab, Roof, Stair, Column, Ramp, Railing and the other building tools also draw in the 3D view, on the active layer's floor.

### Changing a wall in Object Info

Selected, a wall's Object Info sets these, one undo step each:

- its start and end
- its length (from the start)
- its bottom and top (both above its layer)
- its height

Each point of its drawing and 3D goes with the end it is at, so its thickness, components and mitred or cut ends keep their shape, and its 3D stretches between its new bottom and top.

Walls joined to it follow:

- A wall mitred to it at a corner where only the two meet follows an end that moves, and every corner of a wall that moves, turns or follows is mitred again along the line through where their faces cross.
- A wall meeting its side at a tee, or a mitred one's, slides its end along its own line, each point there as deep in it as it was, so each of its components stays joined.
- A wall whose end meets the moving end at the same point (three walls or more meeting there, or two cut as Vectorworks cuts its own corners) goes to where that end went, and one butted into the end goes with it as the end went, each keeping its cut.
- Walls stacked on it at other heights stay as they are.
- A joined wall that can't follow (an end through a door) refuses the move.

The doors, windows and symbols set in it, their openings and anything else between its ends keep their place from the end that stays put (the start when both move), turning with it. They keep their height above its bottom as its top moves.

These are refused, saying why:

- an end that would pass through one
- a top that would come down through one
- a wall sloping over its doors and windows
- a wall too short for its cut ends

Its thickness follows its style.

### Wall Join

The **Wall Join** tool joins two walls already drawn. Click a wall on the part to keep, then the other.

- **T Join** (1) runs the first wall's end to the second's face toward the first's other end, cut along it, the second staying as it is.
- **L Join** (2) takes an end of each to where their lines cross and mitres the corner as the Wall tool does.
- **X Join** (3), for walls crossing between their ends, breaks the first where they cross (as [Split](editing.md) does) and runs each part to the second's face toward it, cut along it, as two tees.

Where a wall crosses the other, the part clicked stays; otherwise the end nearer the crossing goes. Joined walls then follow each other as the Wall tool's do. One undo step each.

These are refused, saying why:

- walls that never meet
- an end another wall meets already
- a tee at under 15° or past the wall's end
- ends not cut straight across

**Limits:** the wall met keeps its face lines across the joint: Vectorworks' cleanup there isn't drawn yet.

## Doors and windows

### Door and Window

The **Door** and **Window** tools set a door or window in a straight wall. Click the wall where its middle goes: the side of the wall you click is the side it opens to. The tool's **Preferences** hold what a new one is: a door's configuration (swing, bi-part, pocket, sliding, bi-fold, barn, overhead, revolving, a plain or cased opening), width and height; a window's sash (fixed, casement, awning, hopper, hung, sliding, pivot, louver), width, height and sill height. The drawing needs no door of its own to start from, and the wall can already hold others.

Rodeo cuts the opening through the wall: its plan drawing stops at the jambs, component by component, and its 3D has the hole. Where an opened drawing cuts each component differently (the brick of a cavity wall narrower than what is behind it, so the frame sits behind the brick), moving, copying and deleting the window keep each component's own opening. The door or window is a Vectorworks Door or Window object with Vectorworks' own parameters, so a schedule or a worksheet reads its width and height as it reads any other, and Rodeo draws it from them: the frame, the leaf and its swing, glazing, sashes, sill and trim in plan, and the same as solids in 3D.

One undo step; the new door or window is selected afterwards, and the tool stays active for the next.

A click is refused, saying why, when the opening would reach the wall's end or another door's or window's opening.

### Changing a door or window

Select it (a click with the **Select** tool picks it out of its wall) and **Object Info** lists its parameters: a door's configuration, width, height, leaf, thicknesses, jamb, open angle, threshold, transom, sidelights and trims; a window's sash, width, height, elevation, jamb, sashes, columns and rows, sill and trims. A change draws it again and recuts the opening to the new size.

- **Move it** by dragging, nudging or **Move**: it slides along its wall, the wall closing where it stood and opening where it goes. Dragged onto another straight wall, it goes into that wall, which is cut, and the wall it left closes.
- **Flip it** with Object Info's **Flip Side** (to the wall's other side) and **Flip Hinge** (end for end), **Modify › Flip in Wall**, or Flip Horizontal and Flip Vertical. A half turn does both. Other turns are refused: a door in a wall turns with its wall.
- **Duplicate** copies it along the wall, by the offset or just clear of itself, with an opening of its own.
- **Delete** removes it and closes the wall.
- **Modify › Take Out of Wall** closes the wall and leaves the door or window standing beside it, a free object that can be turned, grouped or put on another layer. Grouping one that is in a wall takes it out first.

Each is one undo step.

Doors, windows and symbols Vectorworks set in walls move, flip, copy and delete the same way. Rodeo reads the opening from the wall as it is drawn, so it closes whatever Vectorworks cut there, finishes wrapped round the jambs included. A door or window Vectorworks drew keeps its drawing until you change one of its parameters; it is then drawn Rodeo's way, which is plainer.

**Limits:**

- Nothing Rodeo writes of this has been opened in Vectorworks. The wall's record is kept in step as far as its layout is known (the opening's entry moves, flips, goes or is added with the door); what Vectorworks does on opening such a wall isn't known.
- Round walls take no doors or windows yet.
- A wall's 3D is rebuilt component by component round the opening. A component Rodeo can't take apart there (its faces lean both along and across the wall, or it differs on the two sides of the opening) stays as it was, and a message says how many did; the plan drawing is right either way. A new door or window is refused when none of the wall's 3D can be cut for it. A deleted one goes anyway, and the wall then keeps the opening in 3D.
- Some components of walls from Vectorworks can't be kept the way Vectorworks keeps them once Rodeo has changed them, and are kept as meshes inside the wall instead. They look the same and move with the wall, but stay as they are if the wall's end is later stretched or joined again.
- Rodeo cuts square holes: a round window moved along its wall gets a square opening.
- Rodeo cuts square: it doesn't wrap finishes round the jambs as Vectorworks can, and closing an opening removes the wraps it had.
- An opening at the very end of a wall (a corner window) closes in 3D but stays open in the plan drawing.
- Symbols set in walls slide and delete, but can't be flipped, copied along the wall or moved to another wall yet.
- In a drawing where no wall has a door, window or symbol yet, a new opening is cut and drawn, but the wall's record gets no entry for it (Rodeo copies an entry from a wall with as many components; it can't yet write one from nothing). Rodeo's own walls keep no such record at all.
- Of a door's and window's several hundred Vectorworks parameters, Rodeo draws from those listed above, with the tag and the materials below. Muntins, shutters, lintels, splays and hardware are kept in the record and not drawn.
- A transom's height uses the door's Top Panel Height field, since the 2023 layout has none of its own.

### Numbers, materials and hardware

Object Info also lists what a schedule needs, under four headings:

- **Identity**: Mark Suffix and **Show Tag**, which draws the tag beside it in plan: a circle for a door, a hexagon for a window, reading the Mark with its prefix and suffix ("D1"). The Mark and Mark Prefix are the first rows above the size.
- **Materials**: a door's leaf and frame material and finish; a window's sash and frame material and finish, and its glazing. The frame and the leaf or sash take their material's colour in 3D.
- **Hardware** (doors): hardware set (Passage, Privacy, Entry and the rest), lock, closer, stop and notes.
- **Specification**: fire rating, manufacturer, model and notes.

Each offers the usual values to pick, and takes anything typed.

A new door or window takes the next free Mark of its kind (1, 2, 3…), with its prefix (D or W) and its tag shown in plan (D1, W1…) unless **Building › Tag New Doors and Windows** is unticked. **Building › Number Doors and Windows…** numbers them all again: the prefixes, the first number and its digits, the order (left to right and top to bottom, or as drawn), and which (all layers, the active layer, or the selection). One undo step.

These are Vectorworks' own Door and Window fields, so **Tools › Reports › Create Schedule…** lists them: the Door Schedule has Mark, Width, Height, Leaf Material, Frame Material, Hardware Set, Lock, Fire Rating and Notes; the Window Schedule has Mark, Width, Height, Sill, Sash Material, Frame Material and Glazing.

**Limits:** a schedule's Mark column is the Mark without its prefix and suffix.

## Building objects

Slabs, roofs, stairs, columns, beams, railings, curved walls, curtain walls, chimneys, kitchen units, sanitary fixtures and furniture are building objects: each is drawn in plan and in 3D from its settings and drawn again when one changes.

- **Building › Building Objects…** shows them all, each with a picture; pick one and **Place**. **Building › Place** lists them by name.
- A tool's **Preferences** hold the settings its next object starts with. Right-click an object and **Use for New …** to take them from it; **Modify › Create Similar Object** does the same and takes up the tool.
- **Object Info** lists an object's settings under headings, with **… Settings…** for all of them in one dialog (a double-click opens it too) and **Edit Layers…** where it is made of layers.
- Materials are picked by name (Oak, Brick Red, Slate, Glass and fifty more), and colour the part in plan and 3D.
- An object is a plug-in object in the drawing, so it saves with the file, takes a class, and a worksheet lists its settings.

**Limits:** Vectorworks has no plug-ins of these names, so it shows each as drawn and can't change its settings.

### Materials and Paint Material

**Building › Materials** opens the Materials palette: every material as a swatch, with a search box and a list of its groups (Masonry, Concrete, Timber, Metal, Glass, Roofing, Finishes, Insulation, Ground). With something selected, click a swatch and the selection takes that material, all of it in one undo step. With nothing selected, the **Paint Material** tool is taken up; then click what to paint, in plan or in the 3D view:

- **A building object**: the part clicked takes the material (a stair's treads, a roof's covering, a slab's top layer). Where the click can't tell which part, as in plan, a menu lists the object's materials to choose from, with All.
- **A wall of a wall type**: the layer clicked takes it, in 3D; in plan a menu lists its layers. The wall becomes a Custom wall and keeps its doors and windows.
- **Anything else**: its fill takes the material's colour.

A search in **Resources** finds these materials too. <kbd>⇧</kbd>-click picks up the material under the pointer instead. <kbd>Esc</kbd> returns to the Select tool. Each paint is one undo step.

Nineteen materials have a photo (the bricks, stone, render, plaster, concrete, oak, cedar, slate, clay tile and more). With **Photo Textures** ticked at the foot of the palette, a part painted in one takes its photo as a texture, which the Textured, Realistic and rendered views show, and which is kept in the drawing as a texture resource named after the material. **Building › Texture Building Materials** puts the photos on every building object and wall layer made of such a material, and turns a Shaded 3D view to Textured; **Building › Remove Material Textures** takes them off.

**Limits:** a photo lies on a part as its texture's default mapping lays it; the Render tab and the Attribute Mapping tool adjust an object's texture, not one layer's.

## Slabs, columns and structure

### Slab

The **Slab** tool draws a floor, deck or flat roof over any outline: drag a rectangle (mode **Rectangle**, key <kbd>1</kbd>), or click each corner (mode **Polygon**, key <kbd>2</kbd>), ending with a double-click, <kbd>Enter</kbd> or a click back on the first corner. It needs nothing in the drawing to copy.

A slab is made of layers that stack down from its top. Object Info sets its **Build-Up** (Concrete Ground Floor, Timber Upper Floor, Concrete Upper Floor, Flat Roof Deck, Terrace, Plain Concrete), its own **Layers** with **Edit Layers…**, its **Top Height** above the layer, an **Edge Offset** that moves its edge out or in from the outline, and a Mark; it shows the thickness, area, perimeter and volume. The **Reshape** tool and the 3D handles move its corners, and **Modify › Clip Surface** cuts a hole in it or takes a piece off its edge. With a stair selected, **Modify › Surfaces › Stair Opening** cuts its opening in the slab it comes up to.

**Building › Slab from Selection** makes a slab over the outside of the selected walls, or over each selected closed shape.

**Limits:** a slab's top is level. Slabs in the drawing's own Vectorworks slab styles are made with **Building › Create Objects from Shapes…**.

### Column

With the **Column** tool, click to place a column, a press dragged turning it. Object Info sets its **Shape** (Rectangular, Round, Steel I-Section, Steel Box, Classical), its sizes, height and bottom, a base and a capital, its material and a Mark, and shows its section area and volume. A classical column has a tapered shaft on a base and plinth, under a capital.

### Beam

With the **Beam** tool, drag a beam from one end to the other. Object Info sets its **Shape** (Timber, Glulam, Steel I-Section, Steel Channel, Steel Box, Concrete, Lintel, Flitch), its section, the height of its underside, a slope, its bearing at each end and its material, and shows its size, volume and weight. It is drawn dashed in plan, as what is overhead is.

### Chimney

With the **Chimney** tool, click to place a chimney stack. Object Info sets its size and height, the number of flues, its cap and pots, flashing where a roof of a given pitch meets it, and a fireplace opening with a hearth at its foot.

### Curtain Wall

With the **Curtain Wall** tool, drag a glazed screen from one end to the other. Object Info sets its **System** (Stick, Frameless Glass, Sliding Doors, Bifold Doors, Shopfront), its length and height, the widest bay, the heights of its transoms, its frame sizes, and **Panels**: the panes that are a door, a solid panel or left open, typed as "bay, row = Door". It shows the bays, the glass area and the frame's length.

### Pilaster

With the **Pilaster** tool, click to put the middle of its shaft on a wall's face, a press dragged turning it along the wall. It draws, as set in Preferences:

- its shaft (rectangular or a half oval)
- its base and capital outlines
- its structural part (concrete, wood or a steel wide flange) at its offsets, with the clearance cut round it
- centre marks and column ID

### Structural Member

With the **Structural Member** tool, click a column's section (steel, concrete or wood), or a linear or polyline member drawn its breadth wide, aligned on its clicks. Its ends are run on, cut back or mitred, with caps and centre marks. Plain objects in plan.

## Stairs, ramps, elevators and escalators

### Stair

With the **Stair** tool, click where the stair's foot goes, a press dragged turning it. The stair is drawn in plan and built in 3D from its settings, which Object Info changes afterwards:

- **Configuration**: Straight, Straight with Landing, L Left, L Right, U Left, U Right.
- **Height** floor to floor, **Width**, the tallest riser allowed, the **Going**, nosing, and tread and riser thicknesses; open risers.
- Where the landing comes and how deep it is.
- **Structure**: Closed Strings, Cut Strings, Central Spine, or Concrete with a waist.
- **Handrails** on either side, their height and size, newel posts, and the infill: spindles no further apart than a gap you set, glass, horizontal bars, or none.
- **Materials** for treads, risers, strings, rails and infill.
- In plan: the height the plan is cut at (treads above it are dashed, past a break line), the arrow and "UP", and riser numbers.

It works out and shows the number of risers, the riser height, the pitch, twice the riser plus the going, and the run, and says whether the stair meets the usual house rules (a riser of 220 mm or less, a going of 220 mm or more, a pitch of 42° or less, twice the riser plus the going between 550 and 700 mm) or which it misses.

### Spiral Stair

The **Spiral Stair** tool places a round stair about a centre column. Object Info sets its diameter, height, the tallest riser, the angle each tread turns, which way it winds, a top landing, the handrail and its spindles, and the materials. It shows the risers, the going on the walking line, the pitch and the turn, and whether it meets the usual spiral stair rules.

### Ramp

With the **Ramp** tool, drag a ramp from its foot up its slope. Object Info sets its length, rise and width, whether it is solid underneath, landings at the top and bottom, kerbs, and handrails on posts on either side. It shows the gradient ("1:12") and the slope, and whether it meets the usual access rules.

### Railing

The **Railing/Fence** tool draws a balustrade or fence along a path: click each corner, ending with a double-click or <kbd>Enter</kbd>. Object Info sets its **Style** (Timber Balustrade, Glass Balustrade, Steel Bars, Cable Rail, Picket Fence), its height and the floor it stands on, posts and their spacing, the top and bottom rails, and the infill with its widest gap. It shows its length and its counts of posts and infill. The **Reshape** tool and the 3D handles move its corners.

### Simple Stair

The **Simple Stair**, **Elevator** and **Escalator** tools all place the same way: click to place one, a press dragged turning it. They draw plain objects in plan, grouped.

Simple Stair runs straight, through a landing, turns left or right at one, or doubles back beside itself. It draws:

- treads (a stair's risers from its height and maximum riser)
- stringers
- rails
- a path-of-travel arrow with each flight's risers and riser height
- a break line where a plan cut 1200 mm up crosses them

### Elevator

**Elevator** draws the hoistway, the cab crossed inside and its doors (single slide, side bi-pass or bi-part) standing open, front and rear.

### Escalator

**Escalator** draws its truss, steps, handrails and balustrades, cut Up or Down at the break, with its pit and the opening the floor above needs.

## Roofs

### Create Roof

**Building › Create Roof** makes a roof over walls or a closed shape, hipped all round with valleys at inward corners, or gabled where you click an edge in the dialog. The eave's cut, thickness and levels are set as in Vectorworks.

The roof stays editable. Selected, its Object Info sets:

- **Form**: Hip, Gable (gables on the two short ends that face each other), or Custom, with **Gables** listing the gable edges by number ("1, 3"). **Show Edge Numbers** writes each edge's number on the plan.
- **Pitch**, **Overhang**, **Thickness**, **Bearing Height** and **Bearing Inset**.
- **Pitches**: a pitch for a side that isn't the Pitch, as rows such as "2: 50, 4: 20" (edge numbers as Show Edge Numbers shows them, 5 to 75 degrees). Every eave stays at the Eave Height; the Bearing Height and overhang are worked out from the main Pitch, so a steeper side's bearing sits differently, and its roof is thinner across the slope, as the thickness is measured down.
- **Dormers**: one row per dormer, as "1 | 5000 | 2000 | 1000 | Gable": the Path edge, its centre in mm along that edge from its first corner, the width, the height of the front wall from the roof at its foot, and the form, Gable or Shed. Optional, in order: the setback (600 mm: how far the front wall stands back from the eave line), the pitch (a Gable takes its slope's, a Shed 10 degrees), the window (yes, the default, or no), the overhang (150 mm: how far the dormer's roof runs out past its front wall and its cheeks; 0 allowed) and the wall thickness (150 mm, for the front wall and the cheeks). The window is 60% of the width, framed and glazed through the front wall. The walls stand on the main slope, the front wall's foot on it at the setback line, and the cheeks' feet follow it. Their tops meet the dormer's roof, a plate 60 mm thick measured down, with its top and underside; the walls and cheeks take the **Dormer Wall Material**, the plate the roof's covering. The main roof is cut open under the dormer, from the front wall's inner face back to where the dormer's underside meets the roof's underside, so the room below is open to it. A dormer sits on one slope, clear of its hips and valleys and under the ridge, and its overhang can't run past the eave; dormers on one slope can't overlap.
- **Eave**: Square, Vertical, Horizontal or Double.
- A gable wall and its material, the roof's covering, and a fascia and gutter along the eaves.

It shows the roof's sloping area (dormer roofs included), its area in plan, and the heights of its ridge and eave. Edge numbers in Pitches and Dormers follow the outline's corners: change the number of corners and they name other edges, as Gables does. The **Reshape** tool and the 3D handles move the corners of the outline it stands on, and the hips, valleys and ridge follow.

The **Roof** tool draws one straight off: drag a rectangle or click the corners of the outline. **Building › Roof from Selection** makes one over the selected walls or closed shapes with the tool's settings.

**Limits:** a dormer is a Gable or a Shed only, and its roof's 60 mm thickness isn't a setting. A dormer has no floor or ceiling of its own: the opening through the main roof is the only room under it. The cut is made through the top and underside of the slope with closed walls. The opening's back can reach a plumb thickness deeper than the dormer's footprint, so a dormer whose opening runs over a hip or valley (near a hip between two pitches, for example) leaves the whole roof uncut, and the dormer is still made. Skylights aren't made. Vectorworks sees the roof as a plug-in object with its plan and solid as drawn.

### Roof Face

**Building › Roof Face** turns a closed shape into one sloping roof plane.

1. Draw the shape the roof covers, select it, and choose **Building › Roof Face**.
2. In the dialog, choose how the slope is given:
   - an **Angle**;
   - a **Rise over Run**;
   - **2nd Click Height**, the height where you'll click.
3. Set the cuts and levels, then click **OK**:
   - the **Eave Cut**: Vertical, Horizontal, Double or Square;
   - the **Hole Cut**: Vertical, Splayed or Square;
   - **Axis Z**, the underside's height at the axis;
   - the **Thickness**.
4. Click the start and end of the roof's axis, or drag along it. An arrow shows which side rises.
5. Click the side that rises. With 2nd Click Height, click where the roof is that high.

Object Info changes the angle, rise and run, levels and cuts, and shows its area. Reshape moves its corners. **Modify › Surfaces › Clip Surface** with a shape on top cuts a hole in it.

**Limits:**

- The eave is each edge facing down the slope; the other edges are cut vertically.
- There are no roof styles, components, dormers or skylights.
- Roof faces can't be joined to each other.
- Vectorworks sees it as a plug-in drawn in plan and 3D, not its own roof face object.

## Spaces and space planning

### Space

A room is a Space object, the same object Vectorworks makes. Rodeo reads the Spaces in a Vectorworks drawing and makes its own with the **Space** tool (the **Building** group, Rooms):

- **Rectangle** and **Polygon** draw the room's boundary.
- **Inner Boundary** makes a room where you click inside walls.
- **Picked Walls** makes one from the walls you click, on Enter.

A room found from walls follows them: move, add or delete a wall round it and the room reshapes in the same undo step, its areas with it. The walls are those on any design layer at the same elevation, so spaces can sit on a layer of their own.

Select a Space and **Object Info** shows its data in groups:

- **Space**: Name, Number, Occupancy, Department, Description, Remarks.
- **Size**: Area and Gross Area, their perimeters and volumes, and the room's dimensions, worked out from the boundary. Net is to the walls' faces, gross to their centre lines.
- **Heights**: Height (floor to ceiling), Floor to Floor Height and Finish Floor Elevation.
- **Finishes**: floor, base, each wall and ceiling, each with a key for a finish schedule.
- **Boundary**: Follow Walls, Show 2D Boundary and the class its fill and pen come from.
- **3D**: Show 3D Volume draws the room's volume in 3D, see-through unless its Volume Class says otherwise.
- **Label**: Show Label, and check boxes for the area, dimensions, occupancy, volume and proposed area. **Label Fields…** adds finishes, keys, department and other fields as lines. The label follows the data.

Everything else Vectorworks keeps on a Space is under Other Parameters. The Reshape tool moves a room's corners; a room reshaped by hand stops following its walls until you turn Follow Walls back on.

**Building › Space Planning** has:

- **Create Spaces from Walls** finds every room, or the gross floor. Run again, it reshapes the rooms already there.
- **Create Spaces from Polys** converts shapes.
- **Create Walls from Spaces** makes exterior and interior walls in the styles you choose.
- **Update Spaces** draws them again from their data.
- **Convert to Space Objects** turns the grouped spaces of drawings made in earlier versions of Rodeo into Space objects, keeping their data and links.
- **Colour Spaces…** colours rooms in plan and 3D by Occupancy, Department, Space Type, Name or a finish, or by one of the drawing's own finish visualisations.

Rooms in a Revit model come in as Space objects, and **Export IFC…** writes each as an IfcSpace with its areas, volume and finishes.

**Limits:**

- Nothing Rodeo writes has been opened in Vectorworks. A new Space has its parameters, boundary and drawing, but not the other records Vectorworks keeps on one.
- A Space made by Vectorworks looks as Vectorworks drew it until you change it. Then Rodeo draws its boundary and volume, and Vectorworks' finish lines and shading go.
- Its areas stay as Vectorworks measured them until its boundary moves.
- A room found from walls stops at the walls' faces. Vectorworks steps into door openings, so its net areas are 1 % to 7 % larger in rooms with doors. Walls standing free in a room, round a shaft or a core, come off its net area; columns don't yet.
- The gross boundary is to wall centre lines only.
- Vectorworks has no Department field on a Space. Rodeo keeps it in the occupant organisation's name.
- Room labels in Vectorworks drawings are separate Data Tags that Rodeo can't tie to their Space, so they don't follow an edit. Turn on Show Label for one that does.
- Label Fields are Rodeo's own: they are kept in a Space Label record, which Vectorworks will show as data but not draw.
- Colour Spaces is a view setting for this session. It isn't saved in the file.
- Curved room edges are straight runs. There are no zones, area modifiers or space styles.

### Adjacency tools

The adjacency tools in the **Building** group (Rooms) are Space Link, Adjacency Score, Adjacency Matrix, Stacking Diagram:

- **Space Link**: link two spaces with a click on each. The stronger the link (1 to 18, in Object Info), the heavier its line.
- **Adjacency Score** adds up each link's length × strength, the lower the better.
- **Adjacency Matrix** lists the spaces in a diamond grid of strengths, ordered by each space's Matrix Order.
- **Stacking Diagram** shows each layer's spaces as wide as their areas, stacked by layer elevation and grouped by Department.

All of them follow the spaces as you move them, in the same undo step, and a link goes when its space does.

### Import Adjacency Matrix…

**Building › Space Planning › Import Adjacency Matrix…** imports a tab- or comma-delimited adjacency spreadsheet and builds the spaces, links, matrix and stacking diagram.

**Limits:**

- Imported spaces are squares in rows.
- Link length is centre to centre.
- The score's unit and Row Spacing 0 files are this app's reading of the help.

## Walls, shapes and hybrids from the Building menu

These commands are in the Building menu.

### Create Objects from Shapes…

**Building › Create Objects from Shapes…** turns the selected lines, rectangles, polygons and polylines into walls or slabs in a style the drawing has, or each closed shape into a Rodeo Slab or Rodeo Roof.

- Walls run along each side from corner to corner, each mitred to the one before, and round a closed shape the last to the first; corners closer than 1 unit merge.
- A slab covers each rectangle square to x and y.
- **Delete Source Shapes** takes the shapes away.

They go on the shape's layer in the active class, in one undo step, and are selected.

**Limits:** polylines with curves, rounded rectangles and circles are refused.

### Create Polys from Walls…

**Building › Create Polys from Walls…** draws a polygon round the outside of the selected walls (Gross Area Polys) or inside each room they close (Net Area (Room) Polys). Each wall is taken as the area its plan drawing covers, with door and window gaps filled.

### Dimension Exterior Walls…

**Building › Dimension Exterior Walls…** dimensions every building the walls on a layer make, on all four sides, each chain further out:

- its doors and windows (edges or centres, and the walls meeting it from inside)
- its corners and jogs
- its overall size

The chains go to the outer faces or the centrelines, with small spans drawn in red.

### Pillar…

**Building › Pillar…** stands the selected shapes up to a height, closed ones as extrudes and open ones as flat screens.

### Create Auto Hybrid

**Building › Create Auto Hybrid** holds the selected 3D objects in an object that 3D views show as they are, and Top/Plan as a plan worked out from them: where a level cut plane goes through them, and the edges below and above it, those out of sight dashed or left out.

2D Appearance sets the cut's height and each part's class, fill and pen. **Modify › Edit Auto Hybrid** opens the objects to change, and leaving them draws the plan again.

## Framing

### Create Joists…

**Building › Framing › Create Joists…** frames the selected closed shape:

- joists the spacing apart along two clicks, cut to the perimeter members round its edge (lapped or mitred)
- headers round openings selected inside it
- a Joist Take-Off worksheet

Each member is a group of its plan and a solid.

### Wall Framer…

**Building › Framing › Wall Framer…** frames the walls on the layers ticked: studs the spacing apart, plates, and king and jack studs, headers, cripples and sills round each door and window, with each wall class's own spacing and lumber. The lumber's **Size** is its short side **by** its long side, across the wall. **Fire Blocking** runs blocks between the studs at the sheet's height, or halfway up a lower wall. The model goes on layers named after it, and framing it again redraws it there.

They're drawn on the framing model's own layers in 3D, in plan and as a diagram of each wall, with take-off and wall info worksheets.

### Roof Framer…

**Building › Framing › Roof Framer…** frames the selected roofs from their 3D faces, each kind in its class, with a Roof Framing Take-Off worksheet:

- rafters down each slope (jacks at the hips and valleys)
- ridges, hips and valleys where slopes meet
- level purlins and plates under the eaves

### Simple Beam Calculator…

**Building › Framing › Simple Beam Calculator…** works out a beam's reactions, end moments, greatest shear and bending moment, bending stress and greatest deflection as the values are typed. It has twelve configurations (simple, fixed at both ends, propped cantilever and cantilever, under a uniform load or concentrated loads), in Imperial or Metric units.
