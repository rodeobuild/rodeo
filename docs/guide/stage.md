# Stage, lighting and rigging

This page covers the Stage menu for lighting and theatre set design, the Event Design and Rigging tools of the **Stage** group, lighting devices and their paperwork, and photometrics and cameras.

## The Stage menu

The Stage menu holds lighting design and theatre set design, from venue to paperwork, kept in the drawing. Its commands and submenus:

- **New Venue…**, **Linesets…** and **Lighting Section…**
- **Sightlines** (**Audience…**, **Seat Coverage Map**, **Masking Solver…**, **Seating Rake Solver…**)
- **Scenes** (a palette of scenes to go to and scrub through with collision warnings, **Shift Plot…**, **Spike Sheet…**)
- **Scene Shop** (**New Flat…**, **New Platform…**, **Cut List…**, **Model Box Cut Sheet…**)
- **Lighting** (**Show Beam Pools**, **Light Coverage Map…**, **Wash Planner…**, **Looks**, **Show Beams in 3D**, **Gel and Paint Matrix…**, **DMX Patch…**)
- **Lighting Paperwork** (**Paperwork…**, **Generate Paperwork…**, **Patch…**, **USITT ASCII and MVR**, **Focus Cards…**, **Magic Sheet…**, and **Inventory and Equipment List…**, which sets the equipment in the drawing against vendors' and venues' inventories)
- **Loads and Power** (**Load Check…**, **Power Balance…**)
- **Visualization**:
  - **Manage Scenes…** saves and recalls every lighting device's color, position and focus with the channel levels.
  - **Animate Scenes…** makes a movie of the fade from one scene to another.
  - **Set Spotlight Rendering Options…** sets the shadows, lit fog, sky and light levels for a lit stage in one place.
- **Show Audit…**

**Limits:** light and load figures are estimates for planning.

### The Theatre tools

The Stage group has **Stage Origin**, **Focus Instrument** and **Spike Mark**.

## Event design

These tools are in the **Stage** group, and the commands in the Stage › Event menu.

### Stage Deck, Stage Plug, Stage Steps, Stage Ramp and Rope and Stanchion

Click to place a deck (its middle on the point) or steps or a ramp (the middle of their top on the point), a press dragged turning them.

- **Stage Deck**: rectangular or round decks with railings on the sides chosen and their legs at the Reference Spacing. A deck is an object with its own settings in Object Info (shape, size, structure, legs, railings, Railing Height, Stage Height and Top Thickness), and its plan and 3D (a block, or the top on its legs, with its railings) are drawn again when one changes. **Legs-Braced** adds crossed braces between the legs, and **Hide Deck** shows the legs and braces alone. The Mode bar sets where the click goes: **Centre** (the middle of the deck), **Corner** (its front-left corner) or **Edge Middle** (the middle of its front edge). **Click** places it on one click, its front toward the drag; **Click and Rotate** places it on the first click and turns it toward the pointer with the second.
- **Stage Plug**: click a plug's outline. It stands to its Stage Height like a deck, and Reshape moves its corners.
- **Stage Steps**: treads up to the Stage Height on a solid flight, stringers or frames, with railings and an UP or DN arrow.
- **Stage Ramp**: a ramp between its Top and Bottom Height, its run from a length, angle, ratio or percent, solid or on legs, with railings.
- **Rope and Stanchion**: click a barrier's path, for stanchions along the path with belts, ropes or chains between: plain objects in plan, grouped.

The others stand in 3D and keep their settings in Object Info, which shows the ones the object uses: change one and its plan and 3D are drawn again.

### Soft Goods, Television, Video Screen and LED Screen

- **Soft Goods**: click a path for a pleated curtain or border (its opening, pipe, track and drape breaks) or a pipe-and-drape run on uprights and base plates: plain objects in plan, grouped.
- **Television**, **Video Screen** and **LED Screen**: click to place a television, a screen with its frame, support and projector, or a row of LED modules on their base structure, a press dragged turning them to face the pointer, with the coverage zone viewers can see a screen from.

Each screen stands in 3D from its Bottom Height, with its stand, legs, tripod or case and its projector and cone, and keeps its settings in Object Info. A Video Screen's Width and Height keep its Aspect unless that is Custom. An LED Screen is a video wall: a box from the Bottom Height up its Height (the 16:9 height of its Array Width when placed).

### Blended Screen

**Blended Screen** places a wide video screen with the projectors that share its image, as many overlapping areas as cover it at their aspect, each projector its throw away with its cone, or the screen alone (key <kbd>1</kbd>). It stands in 3D and is edited in Object Info like a Video Screen.

### Create Stage, Create Stair and Create Screen

- **Stage › Event › Create Stage**: lay a selected shape with standard stage decks, the pieces its edge cuts as smaller decks or stage plugs. Each is the object the Stage Deck or Stage Plug tool places, with fewer legs where neighbours meet; untick Minimize Leg Count in Object Info to give a piece all of its legs.
- **Create Stair**: click where steps meet the stage and the way they come down, for Stage Steps fitted to the stage's height.
- **Create Screen**: pick a projection screen, LED screen or television and click it in place, as the object its own tool places.

### Create Lectern

1. Choose **Stage › Event › Create Lectern** and pick one of five lecterns in a dialog that shows it from the front, the side and above.
2. Click where it stands.
3. Click the way it faces the audience.

It's a hybrid symbol of the lectern's name, made once and placed again. Custom Attributes makes a new symbol coloured by a class or with its own fill, pen and texture. Over a stage built in 3D (as Create Stage builds one) it stands on the stage's top.

### Create Room and Create Views

- **Stage › Event › Create Room**: walls round a selected shape (the room's inside), plain or in one of the drawing's wall styles, mitred at the corners, on a floor.
- **Create Views** then makes a Plan View sheet with a plan viewport and a Rendered View sheet with a Shaded isometric picture of the model (taken when the command runs).

### Speaker Array

With **Speaker Array**, click to place a bumper with up to three kinds of line-array box hung under it, each splayed down from the one above; a press dragged turns it. It shows:

- its Column ID
- rigging guides for one or two hoists
- the widest spread's dispersion lines
- a tick where each box aims at the listening plane, and the coverage they share there

Plain objects in plan, grouped.

### Rack Ruler

With **Rack Ruler**, click beside an equipment rack and toward its top for a ruler numbered in rack units, a tick at each, with their heights in the drawing's units every five. Plain objects, grouped.

## Rigging

These tools are in the **Stage** group (Rigging).

### Truss, pipes, rigging points and hoists

- **Straight Truss**: drag a box, triangle or ladder truss in its sections (a short last one red). In 3D it hangs with its underside at its Height (6000 mm by default), its chords, bars and lacing as tubes.
- **Curved Truss**: place a curved one round a point, in 3D at its Height too.
- **Lighting Pipe**: click a pipe's path with its end markers and tick marks. In 3D it is a tube its diameter across at its Height.
- **Truss Junction**: place a 2-way corner, 3-way tee, 4-way cross or 6-way cube block, as wide as the truss, with its chords out along each way.
- **Base Plate** and **Truss Tower**: a plate on the layer, and a tower of the truss's section standing on it to its Height, with bars and lacing.
- **Lighting Pipe Ladder**: drag a ladder flat or standing.
- **House Rigging Point** and **Hoist**: place a rigging point or a hoist with its ID and X/Y label.

A truss, pipe, rigging point or hoist is one object: Object Info edits its height, size and weight afterwards, and **Load Check** reads it. Junctions, plates, towers and pipe ladders are plain grouped objects.

### Hoist Origin

With **Hoist Origin**, click to place a named hoist origin. A hoist whose Origin names it measures its X/Y label from it.

### Bridle and Mother Grid

- **Bridle**: click a two leg, three leg or reversed bridle's connection and legs, each leg labelled with its length and angle from the bridle's heights.
- **Mother Grid**: click a mother grid's truss between two hoists, a third hoist at its connection.

Plain objects in plan, grouped.

### Rigging Load

With **Rigging Load**, click where a point load hangs, a drag along the rigging turning its label across or 45° to it, or click a distributed load's path.

Weights are in lb or kg; a distributed load takes its weight per foot or metre (500/10 spreads 500 over 10 units) or its total. It's labelled with its weights and length. Object Info edits it afterwards.

### Load Check

**Stage › Loads and Power › Load Check…** lists every truss and pipe you have drawn, with what hangs on it, its own weight, its hoists and a status. For a straight one it works out the load on each hoist, the biggest bending moment and the biggest shear. A curved truss or a bent pipe is only weighed. Straight lighting pipes in a Vectorworks file are read too, with the weight they hold.

A light hangs on the truss or pipe its Position names. With no such name it takes the nearest one within reach, and where two cross, the one at its height. Rigging Loads and hoists go on the one they are drawn over.

- **Click a row** to select the truss in the drawing and see it to scale, with its lights, loads and hoists, its shear and its bending.
- **Hoist Loads** lists each hoist: where it is, what it holds, its own weight, the total on its point and its capacity. **Export CSV** saves the list, and **Add to Drawing** makes a worksheet of it.
- The status says what is wrong, such as **H2 over by 40 kg**, **H2 lifts off**, **Over max point load**, **Over max spread load** or **Not balanced on one hoist**. It also says what it doesn't know, such as **2 things on it have no weight** or **No capacity set**.

Set a truss's weight and limits, and a hoist's capacity, in the tool's Preferences or in Object Info. Weights are in the drawing's units unless you type kg or lb after them.

Positions with no truss or pipe drawn are listed underneath, with the hoists and the **Pipe weight** you type.

This is a planning check, not an engineer's calculation: it leaves out cable, shackles, bridles and moving loads. A qualified rigger must sign off the hang.

### Cable Path and Cable

Click a **Cable Path**'s corners, sharp or rounded by its fillet radius. A **Cable** clicked onto a path:

- follows it to the point nearest the next click
- is sized into the fewest stock cable parts, with a connector mark where each meets the next
- is labelled with its run ID and length

Plain objects in plan, the cable grouped.

### Distributor and Electrical Component

- **Distributor**: click a power distributor's rectangle with its outputs numbered along it, its ID counting on and an optional output length circle.
- **Electrical Component**: a power source, input, overcurrent protector, output or consumer glyph.

Plain objects, grouped.

## Lighting devices

The tools here are in the **Stage** group (Rigging), and the commands in **Stage › Lighting**.

### Lighting Device

With the **Lighting Device** tool, click where one of 22 generic instruments hangs, then where it focuses. Its channel, unit number, colour and purpose are labelled round it; Automatic Numbering counts unit numbers and channels on by their increments.

It shows generic outlines in plan, and a generic body in 3D: a yoke and can, or a moving head on its yoke, hung by its yoke from its Height (when you place it on a truss, a pipe or a hanging position, that one's height, and its name as the light's Position), turned as its beam is and tilted to its focus. Below 1 m it stands on its yoke instead, as on a floor stand. Either, or any symbol in the drawing (Symbol in Object Info), rather than library symbols. It's a plug-in object that Object Info edits and the Stage menu reads.

In Object Info, Color shows its gel's name and colour (type part of either to find one), and Universe and Address say **Not patched** until they are set.

Once it has a focus it lights the 3D view and the renders: a spot from its lens at its focus, in its Color's gel colour, as wide as its Field Angle and Beam Angle, and as bright as its channel's level in the look being shown (full when no look is). **Stage › Lighting › Dark Stage** puts the sun out and fills the air with haze, so the beams show.

**Limits:** an instrument with no focus gives no light. Its light is switched and coloured through its channel and Color, not from the Visualization palette.

### Convert To Lighting Device and Replace Lighting Devices

- **Stage › Lighting › Convert To Lighting Device** turns selected symbols into lighting devices that show them, aimed as they were turned.
- **Stage › Lighting › Replace Lighting Devices** swaps selected devices, or all of them, for another generic type or one of the drawing's symbols, keeping their data.

### Hanging Position

**Hanging Position** is both a Rigging tool and a Stage › Lighting command. Select pipes, trusses or any geometry and use **Convert to Hanging Position**, or place a position showing a symbol with the tool.

It's named, and its devices take the name. Object Info:

- renames them
- sets their trim
- numbers them with Auto Number
- inserts a summary of what hangs on it

The Lighting Device tool outlines the position it's over and hangs a new device on it. **Stage › Lighting › Auto Number Positions** numbers them all.

**Limits:** moving a position doesn't carry its devices, but **Select Lighting Devices** picks them to move together.

### A lighting device's right-click menu

- select the devices of its type, at its position, or its hanging position
- take it off its position
- swap two selected devices: each takes the other's place, unit number and position, and its circuit, dimmer and patch unless they're ticked to move with it
- **Refresh Lighting Devices** (<kbd>⌘/</kbd>)

A hanging position's right-click menu selects the devices on it.

### Lighting Accessory

With **Lighting Accessory**, click a lighting device to add barn doors, a top hat, a color scroller or one of 9 other generic accessories, or use Apply to Selection for all the selected devices. The device draws it in plan and carries its weight; Remove takes it off.

### Focus Point

With **Focus Point**, a click names and places a focus point, an octagon or locus with its name. Plain objects in plan.

### Focus Lighting Devices Along Path

With the **Focus Lighting Devices Along Path** tool, select some lighting devices, then click a shape or draw a path. Each beam lands on the closest point or is spaced evenly along it, previewed as you go. Preferences can mark each spot with a focus point.

### Ganging

With **Ganging**, click two or more lighting devices, the last with a double-click or <kbd>Enter</kbd>, then where the two-fer's label goes. It draws a line from each device to one joining line, square, rounded or curved at its outer corners, labelled with the shared channel, dimmer or circuit, in a circle if wanted. Plain objects, grouped.

### Align and Distribute

With the **Align and Distribute** tool and lighting devices or other objects selected, click a guide line and they move onto it:

- aligned square onto it
- distributed evenly between its ends
- evenly inside them
- at an interval from its start

### Label legends

In **Stage › Lighting**, **Label Legend Manager** and **Assign Legend to Lighting Devices** handle label legends. A legend picks:

- which fields a device shows (15 of them)
- where round it
- in which container
- right-reading or turning with it
- at what size

The active one goes on new devices, and Use Legend in Object Info changes one device's. **Create Label Legend from Lighting Device** makes a new legend from one device's labels.

## Lighting paperwork and data

### Generate Paperwork

**Stage › Lighting Paperwork › Generate Paperwork…** writes the electrician's paperwork into the drawing as worksheets, which you'll find in the Resource Manager and can place on a sheet:

- **Schedules:** the **Instrument Schedule** (by position and unit), **Channel Hookup** (by channel) and **Dimmer Hookup** (by dimmer), one row per lighting device.
- **Reports:** the **Shop Order** (each type's count, wattage and weight) and the **Gobo Pull**.
- **Color Cut List:** each gel and frame size with its cuts and the gel sheets they take, for each position if you tick **Break Down by Position**.
- **Magic Sheets:** a magic sheet on a new design layer, **Magic Sheet-Color** or **Magic Sheet-Area** (Setup… chooses which).

**Setup…** beside the schedules opens **Schedule Formatting**:

1. Pick a schedule.
2. Give it a **Printed Name**.
3. Move fields between **Available Fields** and **Schedule Columns** with **Move >** and **Move <**, and order them with **Move Up** and **Move Down**.
4. Make each column **Wide**, **Medium** or **Narrow**.

**Header Configuration** puts the **Designer**, **Event Name** or **Date** at the left, centre and right of each page's header line. The columns share the **Page Width**, and each **Page Height** of rows starts again with the header, title and column heads.

Generating again replaces the worksheets made before. One undo takes the whole lot away. The worksheets don't follow later changes to the lighting devices, so generate again after editing.

### Spotlight Numbering

**Spotlight Numbering**, in **Stage › Lighting**, numbers lighting devices, or any plug-in object or record, in one or more fields at once: unit numbers, channels, DMX addresses by footprint into the next universe, with prefixes, letters, steps and limits.

Selected objects are numbered left to right, top to bottom or zigzag; with none selected, click them one by one.

### Equipment Summary Key

With the **Equipment Summary Key** tool (the **Stage** group, Rigging), click to place a table of the lighting devices and plug-in objects in the drawing with their counts, and if you like the gels, gobos and circuits in use. Filter it to one position in Object Info, choose what it lists with Items and Elements, and click Refresh after changes.

### Lighting device data

**File › Export › Export Lighting Device Data…** writes every instrument's fields as tab-delimited text for Lightwright or a spreadsheet, UID first, choosing the fields with All, User, None and saved sets.

**File › Import › Import Lighting Device Data…** reads such a file (or CSV, or an Excel sheet) back:

1. Pick the Unique ID Field.
2. AutoLink or link the columns.

The matched instruments update in one undo step. Rows that match none come in as new instruments below the drawing.

### Export ASCII Patch

**File › Export › Export ASCII Patch…** writes the patch as a USITT ASCII file that lighting consoles import. Choose whether the console clears its existing patch first.

Each device goes from its channel to its Dimmer, or to its DMX address when the Dimmer isn't a number. A device of several channels is patched one after another: channel 6 on dimmer 20 with 4 channels patches 6 to 20, 7 to 21, 8 to 22 and 9 to 23. Devices with no channel number are left out, and the message names them.

## Photometrics and cameras

### Photometer and Photometric Grid

With **Photometer** and **Photometric Grid** (the **Stage** group, Lighting), click where the light should be read, or three clicks for a grid. Each point shows its footcandles or lux from every instrument, coloured by thresholds you set. A grid can tilt for a raked stage. Click Refresh after moving a light.

**Limits:** it uses Rodeo's own beam model, not photometric files, so treat the numbers as estimates.

### Video Camera

With **Video Camera** (the **Model** group, Lights and Cameras), click where it stands and click the way it faces. Object Info sets:

- its lens and focal length (or angle of view)
- camera body
- format
- pan, tilt and roll
- stand and height
- how its field of view shows in plan

Activate Camera (or a double-click) looks through it in 3D; Aim Camera pans it toward your next click.

**Limits:** its lenses and bodies are Rodeo's generic ones.
