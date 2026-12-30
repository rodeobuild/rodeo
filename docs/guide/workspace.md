# The workspace

This page covers Rodeo's window and how to arrange it: the bars and palettes, moving around the drawing, snapping, preferences, workspaces and view panes, and the Tools, Text and Window menu commands that go with them.

## Layout

### The window

The window is dark by default. **View › Appearance** sets the theme (Dark, Light or System), and its **Dark Canvas** row inverts the drawing's ink and paper. The drawing and the side panels are rounded cards on the window's backdrop, with the top bar above them. What is selected, switched on or has the keyboard's focus shows in blue; the one main button on a screen (Save, a dialog's OK) is orange.

The interface follows the system's settings for reduced motion, more contrast and forced colours (Windows' contrast themes).

Side panels flank the drawing, with one sidebar on the right packed as Vectorworks packs its palettes:

- Object Info (Shape, Data and Render tabs), with Attributes as a tab of it.
- Below it, Navigation (Layers, Classes, Stories, Sheets, Viewports and Saved Views tabs), with Resources and Agents as its tabs.

The left side has the [tool column](#the-tool-column) and no palettes, so the drawing has the rest of the window. **Window › Workspaces › Two Sidebars** puts Navigation back on the left and Attributes under Object Info.

### The tool column

Down the drawing's left edge is a column of tools for the kind of work you do, each with its name and one press away. The first drawing you open brings its own: a lighting plan the Theatre tools, a house the Architecture ones. Click the heading to choose another, which is then kept:

- **Architecture**: walls, doors, windows, slabs, roofs, stairs, rooms and furniture
- **Theatre**: decks, soft goods, seating, lights and their positions, truss and hoists, screens and sound, Paperwork and Load Check
- **Electrical**: outlets, switches and light fixtures, and ConnectCAD's devices, sockets and connections
- **3D Modelling**: boxes, cylinders and spheres, Push/Pull and fillets, and adding and subtracting solids
- **Site**: planting, paving, roads and parking, levels and irrigation
- **Rendering**: materials, lights, cameras, sun studies and the render modes
- **Drafting**: lines and shapes, text and dimensions, and the tools that change them

A tool with others of its kind behind it has a chevron: Wall has Curved Wall, Curtain Wall, Pilaster and Join. Click the chevron, hold the button down or right-click it to choose one, and the button keeps it. Every other tool is still in the top bar's [groups](#the-tool-groups) and in **More**.

The arrow at the column's foot folds it to icons. Right-click its heading for **Show Names** and **Hide Tool Column**; **Window › Tool Column** brings it back. It is part of Rodeo's own layout, not of a Work Like layout.

### An empty drawing

A drawing with nothing in it asks what you are drawing. Choose a kind of work and the tool column is laid out for it, with the tools such a drawing starts with shown as tiles; click one to pick it up. The tiles go away as soon as you pick a tool, draw or click in the drawing.

### Using the keyboard

Every part of the window can be reached without a mouse. <kbd>Tab</kbd> moves between the top bar, the drawing's tabs, the palettes and their tabs; each of those is one stop, and the arrow keys move inside it (<kbd>Home</kbd> and <kbd>End</kbd> jump to its ends). In a menu, <kbd>↑</kbd> and <kbd>↓</kbd> move between rows, <kbd>→</kbd> opens a submenu, <kbd>←</kbd> or <kbd>Esc</kbd> closes it, and a letter jumps to the next row starting with it. A greyed-out row can still be reached, so its reason can be read. A dialog keeps <kbd>Tab</kbd> inside itself and gives the focus back to where it was when it closes.

### The top bar

The top bar holds:

- the Menu button (every menu)
- the file's name
- **2D**, **3D** and **Split**: the plan alone, the 3D view alone, or the plan and the 3D view in panes, as last arranged
- **View options**: one menu with the standard views beside the render modes, and under those Multiple View Panes, Projection, Active Plane, Rotate Plan, Set Plan Rotation… and Quick Preferences
- the tools, in ten named groups (see [The tool groups](#the-tool-groups))
- **More**, which opens **All Tools**: every group, and a field that finds a tool by name
- **Undo** and **Redo**
- **Fit to Window** and the zoom (type a percentage of the 2D plan)
- **Save**, with a caret that holds Save As, Export, Share, Publish and Print

When the right side is full, a palette you open joins the lowest one as a tab instead of squeezing the others.

With the 3D view on screen, View options' button names the look it is drawn in (Shaded, Realistic).

A greyed-out row in a menu says why under it while the pointer rests on it (on a phone, once it is tapped), and its tooltip says the same.

### The tool groups

Every tool is filed once, by what it is for. The top bar has a slot for each of ten groups:

| Group | Its tools |
| --- | --- |
| **Select** | Select, Reshape, Select Similar, Visibility |
| **Navigate** | Pan, Zoom, Flyover, Walkthrough, Translate View |
| **Draw** | lines, shapes, and inserting symbols, plug-in objects and loci |
| **Text** | text and notes (callouts, leaders, data tags, legends), and markup (revision clouds, redlines) |
| **Dimension** | dimensions, the measuring tools, drawing marks (section and detail markers, drawing labels, grid lines, north arrow, scale bar, title block), and tolerances and welds |
| **Modify** | moving and transforming, cutting and joining, and the attribute tools |
| **Building** | walls, doors and windows, floors and roofs, structure, stairs and lifts, rooms, furniture and fixtures, and services (electrical, piping, ducts) |
| **Model** | solids, the tools that shape and refine them, and lights and cameras |
| **Site** | planting, ground, roads and parking, irrigation and survey |
| **Stage** | stage and seating, screens and sound, lighting, rigging, and power and cable |

A slot shows its group's last used tool: click it to pick that tool up. The caret beside it (or the group's name under it) drops the group's tools, each with its icon, name and key, under headings for its parts. A slot's tip names its tool, its key, its group and how to use it.

Where the window is wide enough, each slot has its group's name under it. A narrower window leaves the names out, and a narrower one still leaves out the last slots (Stage first, then Site, Model and Navigate); **More** stays, and its All Tools lists every group.

**All Tools** (the **More** slot) also holds the groups with no slot of their own: **Detailing**, **Machine Parts**, **Fasteners**, **ConnectCAD** and **Bitmap**. Its groups are listed down the left; type in its field and it lists the tools whose names match, from every group. A tool that has a 3D twin (Spur Gear and Spur Gear - 3D) is one row with a **3D** button. **Show Tool Sets Palette** at its foot opens the Tool Sets palette, which keeps Vectorworks' own tool sets for those who know them.

A right-click on the top bar (or **Window › Top Bar**) shows or hides its groups:

- **Menu Bar**: File, Edit, View, Modify … Help in a row over the top bar. A press on a title drops its menu, and moving over the others while one is down switches to theirs, as a native menu bar does. Never on a phone. The **View › Work Like** layouts whose menu bar is their only menu (Vectorworks, Rhino, Archicad, SketchUp, Photoshop, Illustrator) always show it.
- **2D, 3D and Views**
- **Tools**: hiding the tools brings their palettes out.
- **Undo and Redo**
- **Zoom**

### The View bar

The View bar is the end of the strip over the drawing, beside the open drawings' tabs. It holds:

- the active layer and its scale, and the active class, with the layer and class options and visibility lists (see [Layers and classes](layers-classes.md))
- the saved views

The active working plane is in the top bar's **View options › Active Plane**.

**Window › View Bar Options** shows the View bar:

- in its regular size
- compact (tighter, without the layer's scale)
- auto-hidden (a short mark where it is till the pointer comes near), in a Work Like layout, where the bar floats over the drawing

**Show View Bar Group Labels** puts Layer, Class and Views captions in it.

### The foot of the drawing

Under the drawing is the status bar: the Mode bar at its start, then the cursor's position and the snap and grid toggles, whose ⋯ opens the Snapping palette, with the Notification Center's bell at its end. It stays in the 3D view.

### The Mode bar

The Mode bar shows the active tool, its modes, its preferences, the step to take and its keys. Modes include:

- Dimension's linear, chain, baseline, ordinate, radial, diameter and angular
- Offset by distance or through a point
- Fillet and Chamfer alone, splitting or trimming the lines
- Mirror and Rotate on a copy
- Zoom In or Out
- the Eyedropper's Pick Up and Put Down
- Regular Polygon inscribed, circumscribed or by edge
- Split by point or line, or Line Trim
- Connect/Combine's single, dual and combining modes, chosen by number keys
- the Selection tool's rectangle, polygon or lasso marquee and interactive scaling

When the bar is too narrow for it all, the hint's key chips go first, from the last, then the tool's name, and then each group of modes drops from one button. Only then does the step end in an ellipsis. The whole hint is the bar's tooltip.

### Notification Center

The Notification Center's bell holds every alert of the session (notes and errors, each with its time), newest first, a count of those not yet seen (red when one is an error), and Clear All. **Window › Notification Center** opens it too.

### Screen tips

Screen tips work as Vectorworks shows them. Rest the pointer on a tool for its name and key, the group it is in and how to use it (the Mode bar's help, with the keys it takes), or on a mode for its tool and group. Along a row the next tip comes at once, and a press or a key puts it away.

### Right-click menus

Right-click:

- the drawing for what applies to the selection (or, on empty space, paste, select, zoom and grid)
- a layer, class or viewport row for its own commands
- a palette's title to roll it up, close, dock, float or tab it. The Tools and Tool Sets palettes also offer Small Icons, Large Icons or Icons and Names there, and Resources small, medium or large thumbnails or a list.

A greyed-out row in a right-click menu says why under it, as a menu's rows do (see [The top bar](#the-top-bar)).

### Touch screens and phones

On a touch screen a finger is the main pointer, and the bars change to suit it:

- Undo, Redo, Esc, Delete and the Shift and Option latches are the quick keys, a column at the drawing's right edge, not part of the top bar.
- The top bar's microphone is hidden. The round microphone at the drawing's lower right is the one that starts voice commands.
- The tool row has no ‹ and › buttons: a swipe scrolls it, and its faded edges show that more tools lie beyond.
- In a Work Like layout a dock is at least as wide as the top bar's end over it, up to 35% of the window's width (see [Folding and auto-hiding docks](#folding-and-auto-hiding-docks)).

On a phone, a window 560 px wide or less:

- The tools are a bar along the bottom, a slot per group, swiped sideways, with **More** at its end: a menu of every group.
- The top bar holds the Menu, 2D, 3D and Split, **Palettes** and Save. Save's caret is left out, so Save As, Export and Print are in **File**, and crit mode is in **View › Crit Mode**.
- The quick keys lie in a row above the Mode bar at the drawing's lower left, and the round microphone at its lower right.
- The palettes are one bottom sheet. The **Palettes** button lists them by name; pick one and it comes up as the sheet, and its title lists the others to switch to.
- **Split** puts the plan above the 3D view while the phone is upright, and beside it once the phone is turned on its side. Turned, the palettes come as a drawer from the right, as on an upright tablet.

In any upright window, the first **Split** is the plan above the 3D view; after that it is the arrangement you last had.

### Smart Options display

The Smart Options display (<kbd>\`</kbd> (backquote), a middle click that doesn't pan, or **Window › Smart Options**) brings the palettes to the cursor, so the docks can stay folded or hidden. It is a ring around the active tool whose segments open these beside it:

- **Tools**: Basic and every tool set
- **Snaps**: the Snapping palette's toggles
- **View**: zoom, previous and next views, 3D, standard views, rendering and the grid
- **Layers**: the active layer and class

Choosing a tool or command closes it, as do Escape and a click elsewhere. Arrow keys move between the segments.

### Folding palette sections

Inside Object Info, Attributes and Visualization, a click on a section's heading folds the section to its heading (Option-click folds or opens every section of the palette). It stays folded as the selection changes, kept per browser.

### The Agents panel

**Window › Agents** opens the Agents tab beside Navigation. Ask in plain words for anything in the drawing: the agent reads, looks at and changes it while you watch, and hands parts of big jobs to helper agents. Sign in to use it; where the server sells AI credit, it needs some.

While an agent's request or a cloud render runs, some of your credit is set aside for it, and when it ends you are charged what it cost.

The chat follows the newest message as it streams. Scroll up to read back and it stays where you put it; the round arrow at its foot brings you back to the latest.

**It knows where you are.** What you have selected shows as a chip in the message box and goes with your message, with what each object is, so "make this taller" or "what are these?" needs no explaining. The cross on the chip leaves the selection out of that message. The agent is also told what you are looking at: the part of the plan on screen, or where the 3D view stands.

**It can ask you to point.** When the agent can't tell which objects you mean, it asks ("Select the walls to raise") in the chat and over the drawing, and waits. Select them and press **Done**; **Skip** lets it go on with its best guess. When it asks for a place, click it in the drawing.

**You see what it is doing.** A line over the message box says what the agent is doing and for how long, with **Stop**: while it thinks, what it is thinking about. The same line shows as a pill at the top of the drawing, and when the agent finishes the pill says in a few words what it did. Whatever the agent makes or changes is outlined in the drawing for a moment, and the agent moves your view to what it worked on: the 3D view and the plan travel there rather than jump (Edit › Preferences… › Interactive, **Animate view transitions**). Ask it to "take me round the model" and it will.

**A reply folds its work away.** While the agent works, its steps list as it takes them (its thinking, each thing it reads, builds or looks at; click one for its details). When the answer is in they fold into one line, such as "5 steps · 12 s", which opens them again. Pictures it took and files it made stay beside the answer.

**Objects in an answer are chips.** Where an answer names an object of the drawing it shows as a chip: point at it and the object is outlined in the drawing, press it and the object is selected and the view goes to it.

**Undo a whole reply.** Everything one reply changed is one step of undo. **Undo** under the reply takes it back (and **Redo** puts it back), for as long as nothing else has changed the drawing since; Edit › Undo does the same.

**Write ahead.** While the agent works you can write your next message: Enter keeps it as a chip over the message box, and it is sent when the agent is done.

**It carries on.** If the connection drops or Rodeo is updated while the agent works, the line over the message box says **Reconnecting…** and the agent goes on once Rodeo answers again. Each drawing's chat comes back when you reload the page; a reply that a reload or a lost connection cut off part way says **Interrupted**, and **Continue** takes it on from its last finished step.

**Going back to a long chat costs less.** After a break of five minutes, the agent gets the older part of a long chat shortened: everything you and it said, but not every long result and picture. You still see all of it.

**Full Height** (the arrows by the new-chat button) gives the chat its whole side of the window; the palettes it shares the side with come back when you press it again.

Agents model buildings and gardens from parts, and products and machine parts (housings, brackets, lids) as one closed solid each, with their holes, slots and pockets cut, ready to export as STL. Ask "will this print?" and the agent checks for thin walls, overhangs and parts that run into each other (see [3D Print Check](3d-modeling.md#3d-print-check)); ask how something goes together and it shows the [exploded view](3d-view-rendering.md#exploded-view).

Agents paint pictures too: they place a figure and draw a costume on it, paint, select and fill pixels, and run adjustments and filters (see [Agents and pictures](pictures.md#agents-and-pictures)).

Each open drawing has its own chat, so agents can work in several drawings at once. The panel shows the one for the drawing in front. The line under the chat's title names its drawing, and lists the agents at work in your other tabs: click one to bring its drawing to the front. Start an agent in one drawing, switch to another tab and start a second, and both keep going.

An agent behind another tab goes on reading, editing, building, running scripts, looking at the plan and exporting in its own drawing. What needs the window (looking in 3D, rendering, changing the view, running a menu command, importing a file) waits until you bring its drawing to the front; its tab shows an amber pause and a note says so. While an agent is looking in 3D or rendering, its drawing stays in front until it is done (or you stop it). When an agent finishes in a drawing you aren't looking at, a note says so and its tab keeps a spark until you open it. Closing a drawing whose agent is at work asks first, and stops the agent.

An agent can use your other open drawings too. Open the drawings side by side in tabs and ask in one chat: "compare this plan with Site", "copy the room names from Survey into this drawing's spaces", "check these doors against the schedule in Tender". It reads, looks at and changes whichever drawing you name, and copies objects between drawings with their classes, looks and symbols. Each change is one undo step in the drawing it went into. A step in another drawing shows that drawing's name on its card; a step that needs that drawing's window waits until you bring it to the front, and its tab shows the amber pause.

The conversations list names the drawing each one was in.

**Limits:** conversations are kept in this browser only. An agent's edits to a live cloud drawing (one shared with others) wait until that drawing is in front, as its changes go out live from there. Voice commands work in the drawing in front when you speak.

### Connect an Agent

**Window › Connect an Agent…** (also in your account menu) lets Claude, ChatGPT, Claude Code, Cursor or another AI agent work in your open drawing while you watch. The agent uses its own AI account, so it takes none of your Rodeo credit.

**Sign in from your agent.** Give the agent Rodeo's address, `https://rodeo.build/mcp`, and it sends you to Rodeo to sign in:

- **Claude** (claude.ai and the Claude desktop and phone apps): Settings › Connectors › Add custom connector, paste the address and press Connect. Once added, it works in all of them. On a Team or Enterprise plan, an owner adds it first.
- **Claude Code**: run `claude mcp add --transport http --scope user rodeo https://rodeo.build/mcp`, then type `/mcp`, choose rodeo and sign in.
- **Cursor**: add `{"mcpServers":{"rodeo":{"url":"https://rodeo.build/mcp"}}}` to `~/.cursor/mcp.json` and sign in when Cursor asks.
- **ChatGPT**: with developer mode on, create a connector with the address and choose OAuth.

Rodeo's page shows which app is asking, where it will send you back, and what it will be able to do. An app Rodeo can't check is marked **not verified by Rodeo**. An app on your own computer, such as Claude Code, is marked too: allow it only if you just started connecting it. Press **Allow** and you're back in the app.

**Or make a token**, for agents that take a header instead: name it, press **Create Token**, and paste the line the dialog shows into your agent.

The agent works in the drawing in front of the Rodeo tab you used last, or another drawing open there that it names, with the Agents panel's tools: it reads the drawing, looks at the plan and the model, edits, builds in 3D, renders, exports (EPS and EMF among the formats) and runs scripts. Each edit is one undo step. Files it exports are downloaded in your browser; full-size renders wait in the agent menu. It can give Rodeo a small file to import, or open a file in any format Rodeo reads in a tab of its own.

While an agent works, a pill in the top bar names it and says what it is doing; click it for its recent calls and files. **Stop** halts the call in progress and refuses the agent's calls until you press **Resume**.

The dialog lists the apps you connected and your tokens, with when each was last used and by which app. **Remove** one and it loses access at once. Rodeo keeps only fingerprints of tokens, so it can't show one again: make a new one if you lose it. A connected app unused for 60 days is disconnected by itself.

**Limits:** an agent's calls need a Rodeo tab open and signed in, and Rodeo draws only while its tab is on screen, so keep it visible. If you sign in with an emailed link while connecting, open the link in the same browser; on a phone, signing in with Google, Microsoft or GitHub is simplest. Agents can't open files on your computer from Rodeo: they give it files of up to 4 MB.

### Show a CAD file in the chat

**Ask for the viewer.** With Rodeo connected, ask Claude or ChatGPT to show a CAD file. A box opens in the chat: drop a file on it, or choose one. The file is read in your browser and nothing is uploaded.

The file shows as a picture you can turn in 3D, or as its plan. **Save as** writes it in another format and downloads it. The assistant can then answer questions about its layers, objects and size. A Rodeo send, share or gallery link can be given to the viewer instead of a file.

**Limits:** only chats that show the viewer have it. Files over 100 MB are read in Rodeo's editor instead. A chat may block downloads: for a linked file, **Open in Rodeo** opens it in the editor.

## Voice commands

### Talking to Rodeo

Hold <kbd>Space</kbd> still for a moment and a bubble opens by the pointer: say what to do and let go. Rodeo's agent does it: "rotate this 90", "move this door here", "make that wall 200 thicker", "what's on this layer?". The card that follows shows its answer, what the command cost, **Undo**, and **Continue in Agents**, which opens the conversation in the Agents panel; <kbd>⌘Z</kbd> undoes the agent's changes in one step. A follow-up within ten minutes carries on the same conversation. Pressing Space and dragging straight away still pans.

Voice commands need you signed in, and use AI credit as the Agents panel does; without enough credit, holding the key offers a top-up before anything is recorded. The first time, Rodeo says in a line where your speech goes (the whole of it is in **Tools › Voice Commands…**). **Turn on** asks to use the microphone, and **Not now** turns voice off; **Tools › Voice Commands…** turns it on again.

### Pointing while you speak

While you hold the key, a click drops a numbered pin, snapped as the tools snap, labelled with what is under it. "This" and "that" mean the objects under the pins (or the selection), "here" and "there" the places, in the order you clicked: "move this door here", "copy these three times along here, 1200 apart". The bubble marks each pointing word with its pin, and the agent is told what each one points at. A drag still pans (in 3D it orbits). <kbd>Backspace</kbd> takes the last pin away, <kbd>Enter</kbd> sends, <kbd>Esc</kbd> cancels.

### What the agent gets

Your words, the selected objects (their names, classes and layers), the pins and what is under them, and what the view shows. It works as the Agents panel does, on its fast model unless the settings choose the panel's.

### Firefox and Brave

Firefox has no speech recognition of its own, and Brave's often doesn't answer. There Rodeo's server turns your speech into text: the browser records while you hold the key, and when you let go the bubble says "Turning speech into text…" before the agent starts (<kbd>Esc</kbd> stops it). It uses a little AI credit, shown on the card. When Firefox asks for the microphone, tick **Remember this decision**, or it asks each time. In other browsers, **Speech to text** in the settings can choose Rodeo's server too.

### Touch and mouse

With a mouse, the microphone button in the top bar starts listening. On a touch screen that button is hidden, and the round one at the drawing's lower right does the job. Tap the drawing to drop pins and tap the microphone again to send, or press and hold it while you speak.

### Voice settings

**Tools › Voice Commands…** turns voice on or off and sets the key to hold (Space, the right Option or Alt key, or only the microphone button), the language, the speech to text (automatic, the browser's, or Rodeo's server), the agent's model (fast, or the Agents panel's) and, in Chrome where it can, speech recognised on this computer so no audio leaves it.

**Limits:** every command goes to the agent, so it takes a few seconds and needs a sign-in and AI credit. Chrome sends speech to Google, Edge to Microsoft and Safari to Apple unless it is recognised on the computer; Rodeo gets only the words. With Rodeo's speech to text the words show only after you let go, a command is at most 30 seconds, and the recording is passed to the speech model once and not kept. A pause before a pan opens the microphone briefly; nothing is sent when nothing is said.

## Navigating: zoom, pan and undo

### Zoom

The **Zoom** tool (<kbd>⇧Z</kbd>): click to zoom in, Option-click to zoom out, or drag a box.

The zoom field at the top bar's right end sets the 2D plan's zoom as a percentage. It is greyed out while only the 3D view shows, and its tooltip says so.

### Undo/redo

Undo/redo works for every edit to the drawing; it does not step a pan, a zoom or a fit (the button's tooltip says so). Its buttons are at the right of the top bar's tools (on a touch screen, on the quick keys). To go back to an earlier view, use **View › Previous View** and **Next View**, which step back and forth through the views shown (a zoom or pan counts once it has settled).

### Fitting the view

- **View › Fit to Objects** (<kbd>⌘6</kbd>) fits the selection, or everything when nothing is selected, in the plan or the 3D view. An arc counts by the part it draws, so a long shallow arc doesn't widen the fit to its whole circle.
- **View › Fit to Page Area** fits a sheet's page in the window.
- **Normal Scale** shows the 2D plan as large as it prints at the active layer's scale.

### Line thickness on screen

Line weights keep their width on screen at any zoom. **View › Zoom Line Thickness** draws them at their size on paper instead, so they thicken as the drawing is zoomed in (as printed at actual size). This browser keeps the choice; exports are unaffected.

## Snapping, grid and rulers

### Snap points

Rodeo snaps to endpoints, midpoints, centres, quadrants (the top, bottom and sides of a circle or arc), intersections, points on objects and the grid, with a label at the cursor. **Centres** in the Snapping palette turns quadrants on and off too.

While a line, polyline, polygon, double line, dimension or measurement is drawn from a point, the points where it would touch a circle or arc (tangent) or meet a straight edge square (perpendicular) snap too.

Shift constrains angles to 15°.

### Smart points

Rest the cursor on a point snap for a moment to acquire it (a small cross marks the last four). Then, away from objects, the cursor lines up with it horizontally or vertically along a dashed guide, or runs on along the extension of a slanted edge that ends there.

**Smart Point Settings** (right-click the Snapping palette's Smart points button, or **Tools › Smart Point Settings…**) set how long a rest acquires a smart point or sets a datum, and a datum offset whose points along the datum's extensions snap.

### The Snapping palette

Each kind of snap turns on and off in the Snapping palette, whose **Snap Settings…** button sets the snap radius and a fixed grid spacing (or one that follows the zoom).

### The data bar

The data bar shows live coordinates, length and angle. Once a shape is started, type a number for its length or width; <kbd>Tab</kbd> goes to the next value and <kbd>Enter</kbd> places it.

Drawn by eye, a corner lands a round distance from the one before (3500 mm, not 3487), to a step that follows the zoom. Snaps come first.

**Window › Data Bar Options** has:

- **Use Floating Data Bar Only When Tab Key Is Pressed**, a toggle: ticked, the bar shows only once Tab is pressed
- **Show Floating Data Bar Above SmartCursor Cues**, a toggle: off, the bar shows below the cursor
- Whether a number typed while the bar shows starts its first field, without <kbd>Tab</kbd>: **Instant Data Bar Activation Once a Shape Is Started** (the default: any number key, after a shape's first point), **Allow Only Numeric Keypad Entry for Instant Data Bar Activation**, **Allow Numeric Keypad Entry for Instant Data Bar Activation** (the main keys too, at any time), **Do Not Allow Numeric Keypad Entry for Instant Data Bar Activation** (the main keys only) or **Do Not Allow Instant Data Bar Activation** (neither). A Work Like layout leaves out the first, since its main keys are its program's: there the default is the keypad only, and laid out as Vectorworks it is neither. Keypad numbers are values only once a tool has its first point and asks for a length or a size. Before that, and with no tool drawing, they pick [3D views](3d-view-rendering.md)
- **Show Only Primary Fields on Data Bar**, **Show Primary and Secondary Fields on Data Bar** or **Show Primary, Secondary, and Cursor Location Fields on Data Bar**: which fields it shows
- **Auto Cycle to Non-Displayed Fields When Tabbing Past Last Field**, a toggle, on at first
- **Show Floating Data Bar After Datum Creation**, a toggle, off at first

It shows each tool's own fields (length and angle, ΔX and ΔY, or the radius), those and ΔX and ΔY, or those and the point's X and Y too. Tab past the last one shown brings out the rest unless turned off.

A typed X or Y places the point there, else a typed ΔX or ΔY, else the tool's own fields.

While the Selection tool moves things, the data bar shows how far, and where the dragged point is from the datum.

### Ortho

**View › Ortho** (F8 in the Rhino and AutoCAD looks) keeps a tool's next point level or upright from its last one: at 0, 90, 180 or 270 degrees. An object snap still wins, and holding Shift lets go of Ortho for that moment. It works in the tools that draw from a point, in Move by Points, and when you drag a selection with the Selection tool; Duplicate doesn't follow it. The setting is kept for the next visit.

### Snap Loupe

The Snap Loupe, as Vectorworks keys it: <kbd>Z</kbd> over the drawing opens a round window magnifying it 4× at the pointer (<kbd>Z</kbd> again doubles it, up to 64×), where snap points too close to pick come apart.

With the pointer in it, the tools get the point under it there, snapped as finely, a click acting on it and closing the window. Escape, a click outside or a zoom or pan closes it without acting.

### SmartCursor datum

<kbd>G</kbd> over the drawing sets a SmartCursor datum, as Vectorworks keys it: a temporary origin, marked with a small circle, that the data bar's and status bar's X and Y are measured from (typed ones too) and the cursor lines up with. <kbd>G</kbd> over it releases it.

Data Bar Options can bring the bar out, ready to type, as a datum is set.

### Grid

Show or hide the grid from the grid button at the foot of the drawing or with <kbd>⌘'</kbd>. <kbd>⇧⌘'</kbd> toggles snapping to it.

### Rulers

**View › Rulers** shows rulers along the top and left of the drawing, marked in the document's units at the zoom (feet and inches in feet or inches, the other units as plain numbers in the unit), with a mark on each following the pointer. The bars over the drawing move clear of them. This browser keeps the choice.

**Limits:** not in 3D or in exports.

## Hiding and naming objects

### Hiding objects

The View menu has:

- **Hide Selected Objects**
- **Show Selected Objects Only**
- **Unhide Objects**
- **Object Visibility…**: show, show only or hide the objects meeting criteria, as Custom Selection sets them.

Hidden objects aren't drawn, selected or snapped to, in plan, 3D or viewports, nor exported or printed, until **Unhide Objects** or the button the drawing shows. They stay hidden while the drawing is open, not in the saved file.

### Locking objects

**Modify › Lock** locks the selected objects and **Modify › Unlock** unlocks them all, as Rhino's Lock and Unlock (Ctrl+L and Ctrl+Alt+L in the Rhino look) and Revit's Pin and Unpin (PN and UP) do. A locked object is still drawn, grey in plan, but a click, a marquee, Select All, Select Similar and Invert Selection pass it by, so it can't be moved, edited or deleted; object snaps still find it.

**Limits:** objects stay locked while the drawing is open, not in the saved file.

### Naming objects

Object Info names any object. Names are unique in a drawing; emptied, the object has none.

## Preferences

### Language

Rodeo's interface comes in English, Bahasa Indonesia, Deutsch, Español, Français, Italiano, Nederlands, Polski, Português (Brasil), Tiếng Việt, Türkçe, Русский, Українська, 日本語, 简体中文, 繁體中文 and 한국어. It starts in your browser's language when it has it, and otherwise in English. To change it, use the globe at the end of the start screen's footer, or the Language list in **Edit › Preferences…** › General. The globe changes it at once; the Preferences list changes it when you click OK. Either way the open drawing stays as it is, and the choice is remembered in this browser; the gallery and the converter follow it.

Menus, tools, palettes, dialogs, messages (the server's too), What's New and the converter and gallery pages are translated, and the agents in the Agents panel reply in the interface's language. Your drawing's own text (layer, class and resource names, record fields, worksheets, text objects) stays as it was written, and files you save or export are the same whatever the interface's language.

**Limits:** the translations were made with AI and not every language has been read through by a native speaker yet; corrections are welcome (see "Translating Rodeo" in CONTRIBUTING.md). Right-to-left languages (Arabic, Hebrew, Persian) aren't offered yet. Text added since a language was last updated shows in English until it is translated. Messages put together from several parts sometimes read stiffly.

### The Preferences dialog

**Edit › Preferences…** (<kbd>⌘,</kbd>) has Vectorworks 2026's panes beside a list, kept in the browser:

- **General**: the interface theme, the language, a black background.
- **Edit**: whether Duplicate offsets its copies a grid step or leaves them on the originals; whether the mouse wheel zooms or scrolls the drawing, Shift scrolling sideways and ⌘ or Ctrl zooming (a pinch always zooms).
- **Display**: zoomed line thickness; Show other objects while in editing modes, which while a group is edited draws the rest of the drawing grayed, or without it neither draws nor snaps to it.
- **Session**: tool help in the Mode bar.
- **3D**: the 3D conversion resolution, how finely circles and ellipses in extrude and sweep profiles become faces, from Low to Very High; whether the 3D view opens with the render mode and projection last used; a [3D mouse](3d-view-rendering.md#3d-mouse), where the browser can read one.
- **Autosave**.
- **Interactive**: a full-screen cursor; the selection box, which sets how near a click picks, and the snap box, the snap radius, each shown at the pointer if wished; pre-selection highlighting, the Selection tool outlining what a click would pick once the pointer rests; animated view transitions, Fit, Zoom to Selection, saved views and Previous and Next View easing there over the time and with the motion chosen, any pan or zoom by hand stopping one. The 3D view travels the same way to a standard view, Fit, Fit to Objects, the view cube's faces and a camera: the eye swings round the model to where it is going (a wide swing takes a little longer), and a press or the wheel stops it where it is.
- **Appearance**, Vectorworks' Interactive Appearance Settings: the colours of the selection (its outline, handles, the tools' previews and its highlight in the 3D view), pre-selection, the snap indicators (markers, their names, smart points and the snap box) and the cursor (crosshairs and the selection box, else dark on white and light on black), with Restore Defaults.

### Quick Preferences

The top bar's **View options › Quick Preferences** lists the preferences turned on and off most, each checked while on. At first these are:

- **Black Background**
- **Zoom Line Thickness**
- **Show Grid**
- **Snap to Grid**
- **Full-Screen Cursor**
- **Offset Duplicates**
- **Pre-selection Highlighting**

Its **Customize…** picks from those, Snap to Objects, the selection and snap boxes, animated views, wheel zooming, showing other objects while editing, tool help, keeping the 3D render mode, autosave and Compact Interface, kept in the browser and with workspaces. **Preferences…** opens the dialog.

## Arranging palettes

### Moving and docking palettes

Panels stay configurable. Drag a palette by its title to another place in a side panel, to the other side or out to float, or onto another palette so that the docking guide's **tab** square (see below) makes it a tab there (dropped on a title instead, it stacks above or below; drag a tab out to separate it). Roll it up, close it, resize the side panels and split the height between palettes.

As in Vectorworks, a docking guide shows while a palette is dragged:

- Over a docked palette, squares put it above, below, as a tab, or in a new column to its left or right. The side panel widens by the palette's width, a blue band showing where. A handle between columns resizes them, and a column left empty goes, the panel narrowing again.
- A square at each side of the drawing docks it at the end of that side's panel.
- Option or Ctrl held keeps it floating.

### Palette tabs

As in Vectorworks 2027, a tab of Object Info (Shape, Data, Render) or Navigation (Layers, Classes and the rest) dragged off its strip comes out as a palette of its own, to float or dock anywhere. A palette's title bar menu also undocks any of its tabs into a floating palette of its own.

Tabs out of the same palette connect into one, and go back when dropped on it, closed, or docked back from its title bar menu ("Dock Data here", "Dock all tabs here").

A tab dragged along the strip moves along it, and "Lock tabs" in that menu holds them where they are. Its Tab Style shows a palette's tabs as icons, names, or both (icons alone fit Navigation's six tabs in half the width). A tab with no room left goes to a ⋯ **More Tabs** menu at the strip's end, so no tab is cut short.

### Docking bars at the top and bottom

Vectorworks 2027's docking bars run along the drawing's top and bottom too. A palette dragged to that edge (or sent there from its title bar menu's Send to) stands in the bar beside the others there, the drawing making room.

A handle between two palettes shares the width out, the bar's inner edge sets its height, and rolled up, the bar is just its palettes' titles.

A palette that wide (or floating or docked wider than two columns of fields) lays its sections side by side, so Object Info or Visualization in a short bar shows what a sidebar stacks.

### Floating palettes

Floating palettes dock to each other too. Drag one over another and the docking guide's top or bottom square puts it above or below, the two then one floating card that moves by its top palette's title. **Window › Palette Options › Floating Palettes Can Dock to Each Other** turns this off.

### Dock rails

Along each dock's window edge runs a rail of icons, one for each palette of that side that is open, used every day, or has been opened before:

- The left rail has Tools and Tool Sets.
- The right rail has Object Info, Attributes, Navigation, Resources, Snapping, Visualization, Working Planes and Agents, with any others opened before.

Resources and Agents are tabs of Navigation, and each has an icon of its own. The other palettes, the cloud ones among them, wait behind the ⋯ **More Palettes** button under the icons until they are opened once. A right-click on the icon of a palette that isn't used every day offers **Move to More Palettes**, which takes its icon off the rail again.

A click on an icon opens a closed palette, brings a rolled-up one or a tab behind another into view, or closes one in view, and a right-click offers its title bar's menu. A dot marks the open ones out of view. A dock with every palette closed is just its rail.

### Folding and auto-hiding docks

The rail's fold button, **Window › Fold Left Dock** and **Fold Right Dock**, or a double-click on a dock's inner edge or the rail's empty part fold a dock to its rail (36 px). An icon then opens its palette beside the rail, over the drawing, until the next click elsewhere or Escape.

Of a 1440 × 900 window, the drawing gets:

| Docks | Drawing area |
| --- | --- |
| As it starts (one sidebar) | 1108 × 844 px |
| Two sidebars open | 864 × 844 px |
| Both folded | 1352 × 844 px |

Auto-hiding a dock (the pin on its rail, **Window › Auto-Hide Left Dock** or **Auto-Hide Right Dock**, or a title bar's menu) folds it the same way, but a palette slides out while the pointer rests on its icon and back once the pointer leaves it, so the drawing keeps the whole width until a palette is wanted.

**Window › Palette Options › Auto-Hide Docked Palettes** does it to both docks at once, and **Auto-Hide Floating Palettes** rolls each floating palette up to its title bar while the pointer is elsewhere, unrolling it as the pointer comes back.

In a Work Like layout a dock is at least as wide as the top bar's end over it (on a touch screen up to 35% of the window's width), so that their edges line up. In Rodeo's own layout a dock drags down to 160 px.

### Showing and hiding palettes

The Window menu shows each palette again (including Tools and Tool Sets, Vectorworks' grids of tool buttons), hides them all, rolls them up, toggles the View, Mode and Snapping bars and resets the arrangement, which is kept per browser.

**Window › Palettes** lists every palette by its Vectorworks name, each tab of Object Info, Navigation and Visualization too (Shape, Data, Render, Design Layers, Classes, Sheet Layers, Saved Views, Lights, Cameras…). Choosing one brings it to the front, or closes it when it is in view. Object Info is also ⌘I, which shows or hides it.

A window narrower than 900 px starts with the palettes put away, the docks' rails with them, for that visit only. Showing a palette from the Window menu brings the rails back. Widening the window, or the next wide visit, brings back the saved arrangement.

**Hide Enabled Palettes** (<kbd>⇧⌘P</kbd>) puts them all away and back.

**Activate Object Info Palette** (also in the drawing's right-click menu) brings Object Info up with its first field taking the keyboard.

### Moving the bars over the drawing

In Rodeo's own layout the View bar and the status bar are fixed strips round the drawing, so the drawing has all the room between them. In a Work Like layout and on a phone they float over the drawing, where they move and roll up too:

- Drag a bar's grip (its dots) to put it anywhere over the drawing.
- Click the grip to roll the bar up to its name (the Mode bar to its tool's icon).
- Double-click it to put the bar back.
- Or use the arrow keys on it.

**Window › Reset Bars** puts them all back.

## Workspaces

### Built-in workspaces

- **Window › Workspaces › Standard** goes back to the one sidebar.
- **Window › Workspaces › Two Sidebars** goes to Spline's two.
- **Window › Workspaces › Classic** puts the tools in the Tools and Tool Sets palettes down the left, as Vectorworks keeps them, instead of the top bar, with the menu titles over it.
- **Window › Workspaces › Dense** arranges everything as Compact Interface does at once: compact rows, narrower docks, the menu bar's row of titles and the smaller palettes as tabs (Resources with Navigation; Attributes, Snapping and Visualization together with Object Info) for 1146 × 838 px (860 without the menu titles).

### Compact Interface and full screen

**Window › Compact Interface** packs the top bar, palette titles, rows and fields as tightly as Vectorworks does.

**Window › Use Full Screen** gives the window the whole screen, without the browser's bars.

### Saving and sharing workspaces

**Window › Workspaces** saves the palette arrangement, the view panes and the Quick Preferences list under a name and switches between them. It exports the current arrangement and tool and menu shortcuts as a workspace file, and imports one (kept as a workspace and switched to).

**Window › Palettes › Save Palette Positions** keeps the arrangement in the saved workspace in use (with a built-in one, it asks for a new workspace's name).

### Menus and tool sets

**Window › Workspaces › Menus…** rearranges the menu bar: new menus, names, order, commands or submenus moved between menus or taken out (still running from their shortcuts). Workspaces keep it.

**Window › Workspaces › Tool Sets…** rearranges the Tool Sets palette: new sets, names, order, which tools each holds. Workspaces keep them. The top bar's groups stay as they are.

A layout that Menus… has arranged shows the menus as they are built, without the headings and columns of Rodeo's own arrangement (see [Menus at a glance](#menus-at-a-glance)).

### Shortcuts

**Window › Workspaces › Tool Shortcuts…** sets the key of every tool (a letter, or Shift and a letter).

**Menu Shortcuts…** sets the combination of every menu command, pressed with ⌘, and ⇧ or ⌥ if wanted. The menus, tooltips and **Help › Keyboard Shortcuts** follow it. Shortcuts follow the letters on your keyboard, so ⌘Z is undo on AZERTY and QWERTZ too, and the number row works without Shift on AZERTY; the arrows and the number pad stay where they are. In a Work Like layout the layout's own keys come first: a combination it uses runs its command, and shows there.

## Work Like

### Choosing an application

**View › Work Like** lays Rodeo out the way another application is laid out, so you can work in the one you know: **Archicad**, **AutoCAD**, **Illustrator**, **Photoshop**, **Revit**, **Rhino**, **SketchUp** or **Vectorworks**. **Rodeo** goes back to Rodeo's own layout. The choice is kept for the next visit.

The Start tab's page has the same choice as pictures, under **Work like the app you know**: a click on a layout's picture puts it on, and the editor changes round the page. And the first time you open another application's file (a Revit project, an AutoCAD drawing, a SketchUp, Rhino, Archicad or Vectorworks file) without ever having picked a layout, a card over the foot of the drawing asks **Used to Revit?** (or whichever it is) and offers **Work Like Revit**. It is offered once; **Not now** or its × closes it for good, and **View › Work Like** is always there.

A look changes:

- the menu bar: the application's menus in its order, each holding the Rodeo commands that do what its commands do. Commands it has no place for go at the end of the nearest menu, after a line, so nothing is lost.
- its words: Object Info is Properties in Revit and Illustrator, Entity Info in SketchUp; symbols are blocks in AutoCAD, families in Revit, components in SketchUp; classes are layers in Archicad, tags in SketchUp. Menus, palette titles, tabs and labels show them.
- the rows round the drawing: Revit's and AutoCAD's ribbon and Quick Access Toolbar, Rhino's command line, tabbed toolbars, OSnap panel and viewport tabs, Illustrator's toolbar with Fill and Stroke at its foot, SketchUp's Getting Started toolbar, Large Tool Set and Default Tray, Archicad's Standard toolbar, Toolbox and Info Box, Revit's View Control Bar, Archicad's Quick Options, AutoCAD's viewport controls, navigation bar, Model and layout tabs, and each application's status bar.
- where the palettes sit, what they are called and what they show: a layer table in Rhino (Layers), AutoCAD (Layer Properties) and SketchUp (Tags), Revit's Project Browser and Archicad's Project Map (see below).
- the drawing area: Rhino's grey viewports, Top and Perspective above Front and Right as Rhino's 4View lays them out, each with its construction plane's grid and a red X and a green Y axis; SketchUp's single 3D view in perspective, with its red, green and blue axes, dotted on their negative side, its blue sky and grey ground; no grid in Revit, Archicad or SketchUp; no view cube where the application has none.
- its keys: Vectorworks' tool keys (X Selection, 2 Line, 4 Rectangle, 9 Wall, the number pad for the standard views), SketchUp's, Illustrator's and Photoshop's single letters (L, R, P, M, Q…), Revit's two-letter shortcuts (WA, DR, VV, ZE, PN…), AutoCAD's and Rhino's function keys (F8 is Ortho), and each application's Ctrl and Alt keys (Rhino's Ctrl+L locks, Ctrl+H hides; AutoCAD's Ctrl+1 shows Properties; Archicad's Ctrl+D moves). Where an application picks its tools by single keys, only its keys do in its layout, and Rodeo's own letters are off. The menus, the tools' tips and **Help › Keyboard Shortcuts…** show the layout's keys. On a Mac, ⌘ works as Ctrl. A browser keeps Ctrl+T, Ctrl+W and Ctrl+N for its tabs and windows (and macOS keeps ⌘H and ⌘M), so those never reach Rodeo.
- how the mouse moves the 3D view: SketchUp orbits with the wheel pressed, Rhino with a right drag, the others pan with the wheel pressed; Shift swaps orbit and pan.
- the colours: light chrome for most, AutoCAD's dark one with its dark model space, Illustrator's dark one with a white artboard on a dark canvas, Rhino's grey viewports and four view panes.

Every button, key and typed command runs Rodeo's own tool or menu command. The buttons of the Archicad, AutoCAD, Revit, Rhino and SketchUp looks have coloured icons, one picture per command, painted in each application's colours; they are drawn for Rodeo, not copied from the applications. The Illustrator and Vectorworks looks keep Rodeo's line icons, one colour as Illustrator's are. Where Rodeo has nothing that does what an application's command does, the look leaves that command out rather than run something else. On a phone Rodeo keeps its touch layout, whatever the look.

The Vectorworks look follows View › Appearance: light is its start, and Dark (or System on a dark computer) gives its chrome, palettes and menus Vectorworks' dark greys. The drawing stays white paper unless Dark Canvas is on.

### When a layout differs from its application

A layout's controls are meant to be its application's: the menus and where each command sits, the words, the keys, the mouse, the typed commands and the small habits, such as Vectorworks' X pressed twice to deselect. One that does something else in Rodeo is a bug: **Help › Report a Bug…** tells us. The tools behind them are Rodeo's and the same in every layout, so something the application can do that Rodeo can't do at all is a feature: **Help › Request a Feature…**. Once built, it is there in every layout. The keys the browser keeps (above) are the one difference on purpose.

The [Work Like ledger](../worklike/README.md) lists each application's default keys, from its maker's own list, with what its layout does with each one.

### Rodeo's corner in every look

A look hides Rodeo's top bar, so the end of its menu bar (in Revit and AutoCAD, of its title bar) keeps Rodeo's own things, the same in every look and in the look's colours:

- **The layout switcher**, named for the look on now. A click drops all eight layouts as pictures; click one to put it on. Its foot goes back to the layout before. Rodeo's own top bar has the same switcher as an icon.
- **Ask**: Search Everything with the agents in it. Type a command's name to find it, or a question or request ("how do I add a door?", "make these walls 200 thick") and choose **Ask the agent**: the agent of the drawing in front gets it, and Agents opens. A question (three words or more, or ending in ?) puts **Ask the agent** first; otherwise it comes after what matched.
- **Agents** shows or closes the Agents panel. A dot on it pulses while an agent works and is amber while one waits for its drawing to come to the front. It turns green when an agent finishes while the panel is closed or its drawing is behind another tab (red when one there stopped with an error), until you look.
- **The microphone**, for voice commands (**Tools › Voice Commands…**).
- **Your account**: a person in a circle to sign in, or your picture.
- **?** in Revit's and AutoCAD's title bars: Rodeo's Help menu (the user guide, the tutorials, the keyboard shortcuts, What's New). The other looks have a Help menu of their own.

Rodeo's own things also sit where each application keeps what its add-ons bring:

- AutoCAD: the **Rodeo** panel on the **Add-ins** tab (Agents, Ask, Render Studio, Studies, Tutorials).
- Revit: the **Rodeo** panel on the **Add-Ins** tab, with the same buttons.
- SketchUp: the **Extensions** menu (Agents, Voice Commands…, Render Studio and the Studies menu). Choosing Agents rolls its section of the Default Tray out and scrolls to it.
- Rhino: a **Rodeo** menu before Help (Agents, Voice Commands… and the Studies menu). Render Studio is in Rhino's **Render** menu.
- Archicad: a **Rodeo** menu after Teamwork (Agents, Voice Commands…, Render Studio and the Studies menu).
- Illustrator: the foot of the **Window** menu, with its panels (Agents, Voice Commands…, Render Studio and the Studies menu).
- Vectorworks: Rodeo's own menus.

Each look's Help menu has Tutorials and What's New. The agent is told which layout you use and answers in that application's words: blocks in AutoCAD, families in Revit, components in SketchUp.

### The command line

In the Rhino and AutoCAD looks, typing over the drawing goes to the command line: a command's name or its short name (L for Line, CO for Copy in AutoCAD; M for Move in Rhino), then Enter or Space. Rhino's `_Line`, `-Layer` and `'Zoom` forms work too, and so does the start of a name when only one command begins with it. As you type, the commands that match show under it (↑ and ↓ go through them, Tab completes). Enter or Space on an empty line runs the last command again; ↑ and ↓ then go back through the commands you ran. A name the look doesn't know says so and runs nothing. When several names begin with what you typed, Enter takes the one you ran last, else the everyday one the application lists first (Rhino's `L` is Line).

While a command runs, the line asks for its next step in the application's words (Start of line, Specify first point:) and lists its options: Rhino's in brackets, `( All Extents Selected … )`, AutoCAD's as `[All/Extents/Previous/Window/Object] <real time>`. Click an option, or type its name or its underlined letters, then Enter. **Zoom** works this way: `zoom`, Enter, `e`, Enter zooms to everything; Enter on its own takes the default. While a drawing tool runs, its modes (Rodeo's Mode bar, which these looks hide) are the options.

Type points and distances as you would there: `10,20` is a point, `@5,0` (or Rhino's `r5,0`) is from the last point, `10<45` is a length at an angle, and a single number is the first value the step asks for (a circle's radius, a line's length). Commands that work on objects (Move, Copy, Rotate, Join, Boolean Union, Explode…) ask you to select them when nothing is selected: click the objects, then Enter. Move and Copy then ask for a base point and a second point; Copy (COPY) goes on placing a copy at each point you click, from the same base point, until Enter. Escape ends a command.

A sentence typed there goes to the agent. Space after a word that is no command types a space instead of running it, the list under the line offers **Ask the agent**, and Enter sends the line to the agent of the drawing in front, opening Agents. `line` and Space still start Line.

### SketchUp: drawing in 3D

The SketchUp look opens a drawing as SketchUp does, in one 3D view in perspective, looking across the ground at the sky. Its tools draw there on the ground (the active design layer's plane): press L for Line, R for Rectangle, C for Circle or A for Arc and click on the ground, then P for Push/Pull to raise a shape into a solid. Orbit with the middle button, pan with Shift and the middle button, and zoom with the wheel. The plan is a key away: 3 goes to it and back. The same tools draw in the 3D view in every look, Rodeo's too: see [Drawing in the 3D view](3d-view-rendering.md#drawing-in-the-3d-view).

### Each application's frame

The Rhino look's sidebar is four tools across, and its OSnap panel under it, a list of check boxes, turns object snapping on and off (its points are Rodeo's own snaps). The command area keeps two lines of history above the Command prompt. Each viewport's title is a tab, blue while that viewport is active, and the tabs under the views (Perspective, Top, Front, Right) make that view active or show it. The status bar has the CPlane coordinates (X, Y and Z, from the origin until the pointer first goes over the drawing; Z is 0 on the plan's construction plane), the units, the current layer with its colour, and Grid Snap, Ortho and Osnap; Planar, SmartTrack, Gumball, Record History and Filter are greyed, as Rodeo has none of them.

The Rhino look's right-hand side is Rhino 8's panel container: **Properties**, **Layers**, **Display**, **Help**, **Layouts**, **Rendering** and **Named Views** as tabs down its edge. Its gear menu has Horizontal, Vertical, Show Panels… and Close, and **+** shows the panels it leaves out. With nothing selected, Properties shows the active viewport (its title, size, projection and display mode, and in a 3D viewport its camera: lens, location and target) or, on a layout, the layout's title and paper size. A selected detail shows its title, its scale ("1 mm on layout = 48 mm in model") and its projection.

- **Layers** is Rhino's layer table: sublayers under their parents, a material column, search, and a right-click menu.
- **Layouts** lists the layouts (Rodeo's sheet layers) with their number and paper size. Its buttons make a new layout, copy, delete, rename and reorder them, and **Print** sends the picked layouts (or the one on screen) to **File › Publish…** as one PDF, a page each. **New Layout** asks for a name, a paper size (ISO, ANSI and Arch sizes, or your own), the orientation and 1 to 4 details, and lays them out as Rhino does: Top, Front, Right and Perspective.
- **Named Views** saves the view on screen and restores, renames, deletes and reorders the views. They are Rodeo's saved views, so they are in the Navigation palette too.
- **Display** picks the display mode (Wireframe, Shaded, Rendered as Realistic, Technical as Hidden Line, Pen as Sketch, Raytraced as Path Traced; Ghosted, X-Ray, Artistic, Arctic and Monochrome are greyed, as Rodeo has none) and the view's background, grid and axes.
- **Rendering** picks the renderer, the camera, the image size and quality, the sun and sky, and starts a render or opens Render Studio.
- **Help** looks up a typed command and runs it; with **Dynamic Help** on, it shows the running tool and its prompt.

The tabs under the views list the four viewports, then a tab per layout, then **Layouts…**. A layout's tab shows its page alone, fitted, as Rhino does; a viewport tab puts the four viewports back. Making a layout current any other way (the Layouts panel, New Layout, the Layers palette) does the same. A right-click on a layout's tab renames, copies, deletes or prints it. Each viewport's title opens Rhino's viewport menu: Pan and Zoom, Set View, Set Display Mode, Viewport Properties, Maximize and Restore, Split, Close and Grid. A maximized viewport keeps its title, so its menu can restore the four.

The AutoCAD look opens, as AutoCAD does, with no palettes: Ctrl+1 (or PROPERTIES) shows Properties and LA the Layer Properties. Its Home tab is laid out as AutoCAD's: Modify in AutoCAD's columns (Move, Copy, Stretch; Rotate, Mirror, Scale; Trim, Fillet, Array; then Erase, Explode and Offset as icons), Rectangle, Ellipse and Hatch as icons beside Draw's large buttons, and Linear's drop-down holding the other kinds of dimension. A panel title with a caret, **Draw ▾** or **Modify ▾**, drops the panel's other tools below it (Point, Spline, Revision Cloud; Join, Break, Align) until you run one, click elsewhere or press Escape; the arrow in the Properties panel's corner shows Properties. The `[-][Top][2D Wireframe]` words at the top left of the drawing drop lists of view arrangements, views and visual styles; the navigation bar at the right pans, zooms to everything, orbits and zooms to a window. The status bar shows MODEL, Grid, Snap Mode, Ortho Mode and Object Snap; Polar Tracking, Isometric Drafting and Object Snap Tracking are greyed. With no command running the line waits with "Type a command". The buttons before it close the command line (Ctrl+9 brings it back), customize it (AutoComplete on or off, one, three or five lines of history) and list the recent commands to run again. The tabs over the drawing start with **Start**, which shows Rodeo's home screen.

The Archicad look's Toolbox starts with Arrow and Marquee (the selection's lasso), then Design, Document and More, each a band that a click folds away and back (More starts folded); the folds are kept in this browser. Its toolbar has Archicad 28's buttons: Undo and Redo, Pick Up and Inject Parameters (the Eyedropper picking up and putting down), Grids, Measure and Group with their names, then Split, Adjust, Trim, Intersect, Fillet, Offset and Resize.

The SketchUp look's Default Tray holds Entity Info, Materials, Components, Tags, Shadows and Scenes (the saved views), each folding open and shut from its title. The × on a section closes it and the × on the tray's title bar closes the tray; a right-click on the tray's title bar lists the sections, to bring one back. SketchUp's pin, which slides the tray away, is left out, as Rodeo's side panels don't slide away.

The Illustrator look is Illustrator's dark window: its menus (File, Edit, Object, Type, Select, Effect, View, Window, Help), a single column of tools down the left sorted as its Getting Started toolbar sorts them (select, draw, type, paint, modify, navigate), Properties with Layers and Libraries as its tabs on the right and Appearance (the Attributes palette) under it. A small triangle at a tool's corner means more tools behind it: click the triangle to list them (Rectangle holds Rounded Rectangle, Ellipse and Polygon; Pen holds the anchor point tools). The **…** at the foot opens All Tools, every tool with its name and key. Above it, Fill and Stroke show the colours of the selection, or of what you draw next: X brings the other square to the front, Shift+X swaps the two colours, D puts back a white fill and a black stroke, and Color, Gradient and None (, . /) act on the square in front. Its keys are Illustrator's: V Selection, A Direct Selection, P Pen, M Rectangle, L Ellipse, T Type, R Rotate, O Reflect, Ctrl+G Group, Ctrl+Shift+G Ungroup, Ctrl+2 Lock, Ctrl+3 Hide, Ctrl+] and Ctrl+[ to bring forward and send backward, Ctrl+0 to fit the artboard and Ctrl+1 for actual size. The tool's options sit in a row under the menus, where Illustrator's Control panel goes. Sheet layers are its artboards: a sheet layer's page shows white on the dark canvas, and the status bar at the foot has the zoom (type a percentage or pick one), the view's rotation, arrows and a list to go from artboard to artboard, a New Artboard button (a new sheet layer, made the active one), the current tool and what to do next. The Layers panel lists Rodeo's classes, as Illustrator's layers hold its objects. Illustrator's Pen draws Rodeo's Bezier polyline and the Curvature tool its cubic spline; Paintbrush and Pencil both draw freehand (smoother with the Paintbrush); Eraser is Rodeo's Clip tool and Scissors and Knife its Split tool.

The Photoshop look is Photoshop's Essentials workspace in its dark theme, for editing pictures: its menus, the options bar, a two-column toolbox with the foreground and background colours at its foot, Color, Properties and Layers on the right, and Photoshop's keys. Its tools paint, retouch and select the pixels of the pictures in the drawing, and its Layers panel lists them as Photoshop's layers. See [Pictures](pictures.md#work-like-photoshop).

Revit, Archicad and SketchUp have no Mode bar. Revit's Options Bar, under the ribbon, shows the tool's modes as labelled drop-downs (Marquee: Rectangle) and its status bar says what to do next. Archicad's Info Box shows them as captioned panels: Main (Default Settings, or how many objects are selected and how many of them can be changed, with the tool's settings button), then each of the tool's choices as a row of buttons; its status bar at the foot of the window says what to do next. SketchUp's status bar has the Geo-location button (it imports the site context), Credits and Sign in (greyed), and the Instructor (the user guide), then what to do next in sentences, and the Measurements box at the right; a tool's modes are its keys, said there, or its own buttons (Lasso beside Select).

Revit's and Archicad's status bars use the applications' own words where Rodeo has the same step: Revit's "Click to select, TAB for alternates, CTRL adds, SHIFT unselects." with nothing running, its wall, line, move and door prompts; Archicad's "Click an element or draw a selection area." and "Enter first node of PolyWall". Other steps show Rodeo's words, written as sentences in Archicad's.

### Each application's words in your language

With Rodeo in another language, a look shows the words that application uses in that language where they are known: AutoCAD's command-line prompts and status bar in the words of its own German, French, Spanish, Italian, Japanese, Korean, Polish, Portuguese, Russian and Chinese versions (French "Choix des objets:", Spanish "Designe objetos:", Japanese "基点を指定:"), Revit's ribbon (German "Erstellen", "Ändern") and SketchUp's tools and status bar (German "Hand", "Rotieren", "Abmessungen"), Rhino's status bar and OSnap panel (German "Konstruktionsebene", "Ofang", "Punkt"; Japanese "作業平面", "端点"), taken from each company's help in that language. The ribbons, toolboxes, tools and menus follow too: AutoCAD's and Revit's ribbon tabs, panels and buttons (German AutoCAD **Start**, **Zeichnen**, **Linie**; Japanese **ホーム**, **作成**, **線分**; German Revit **Architektur**, **Ingenieurbau**, **Geschossdecke**), AutoCAD's viewport label (**[2D-Drahtkörper]**), Archicad's Toolbox and menus (Japanese **壁**, **スラブ**, **ドア**), SketchUp's tools and menus (German **Radiergummi**, **Funktionen**) and Rhino's commands and menus (French **Polyligne**, **Solide**). Rhino's toolbar tabs, menus and commands (German **Kurven**, **KEbenen**, **Verrunden**, **Analysieren**), Revit's building-systems words (German **Luftkanal**, **Rohr**, **HLK**), AutoCAD's status bar (German **Raster**, **Fangmodus**) and Archicad's menus and Toolbox (German **Planung**, **Werkzeugkasten**, **Träger**) come from the same help. Where one English word is two things, each keeps its own word: Japanese AutoCAD's View tab is **表示** and its View panel **ビュー**; German Rhino's Curve Tools tab is **Kurven**. Words not found there are Rodeo's own translation. Where the application isn't made in your language (Revit, SketchUp and AutoCAD in Dutch, Turkish, Ukrainian, Indonesian or Vietnamese; Archicad in Indonesian or Vietnamese), its look keeps the English words, as the English version people there use; Rodeo's own features in it keep their translation. Rodeo's own look keeps Rodeo's words.

### Reports in the command line

AutoCAD's **AREA** and **LIST** and Rhino's **Area**, **Length** and **What** print what they find in the command line, beside it over the drawing until the next command or Escape: the area and perimeter of each closed object (and the total), the length of each curve, and what each object is, its layer and class and where it lies. **REGEN** and **Redraw** draw everything again.

### The ribbon

In the Revit and AutoCAD looks the ribbon's tabs hold the commands in panels. The coloured tab at the start (and the button at the top left) opens the File menu, which ends with **Work Like**. Revit's **Modify | …** tab shows while something is selected, named for what it is (Modify | Walls). Double-click a tab to fold the ribbon to its tabs; a tab then drops its panels over the drawing until you click elsewhere. Double-click again to unfold it.

### Layers, browsers and view bars

In the Rhino, AutoCAD and SketchUp looks the Navigation palette is a layer table: Rodeo's classes, each a row with its name, whether it is current, shown and locked, its colour, line type and line weight (SketchUp: shown, name, dashes and colour). Click a row's cells to make it current, turn it off or on, or lock it; double-click a name to rename it; the buttons above add and delete layers, and the field filters them. Rodeo's None class is Default in Rhino, 0 in AutoCAD and Untagged in SketchUp.

The Revit look's Project Browser lists the views: Floor Plans (each design layer), 3D Views, Elevations, Sheets (each sheet layer), Families (the symbols) and saved views. Click a plan to open it, {3D} for the 3D view; double-click a family to place it. The Archicad look's Project Map lists the Stories, numbered from the lowest, the 3D views, the elevations and, under Project Indexes, the layouts. Arrow keys move through both, and Enter opens.

Under the drawing, Revit's View Control Bar sets the scale and the visual style and hides or isolates what is selected; Archicad's Quick Options show the zoom and the scale, with the model view and the zoom buttons. AutoCAD's Model tab and a tab for each sheet layer sit beside its status bar; **+** adds a sheet layer.

### Arranging a look and going back

Palettes you move, open or close, the theme and the view panes are kept for each look, so switching away and back finds it as you left it. **View › Work Like › Reset … Layout** puts the look on now back as it starts.

**View › Work Like › Previous Layout** (<kbd>⌥⌘G</kbd>) goes back to the layout you had before, from any layout, also while you type in the command line or the Agents box; press it again to come back. A look with none before it goes to Rodeo's own.

The Revit look's **View › Windows › User Interface** button and the AutoCAD look's workspace gear (at the right of its status bar) drop the Work Like list too.

**Limits:** in the AutoCAD and Rhino looks Space is the command line's Enter, so holding Space to talk doesn't work there: use the microphone in the corner. In the desktop app, Ask and the Agents panel ask you to sign in first. The corner doesn't show who else is in a shared drawing.

## View panes

### Splitting the drawing area

**View › Multiple View Panes** (or **View options › Multiple View Panes**) splits the drawing area into two, three or four panes, all drawn at once and kept up to date as the drawing is edited, each a plan or a 3D view.

A new arrangement has the plan in the first and a 3D view in each of the others (Front, Right and an isometric view to start with):

- Two panes put the plan beside the 3D view or above it.
- With three or four, the plan's pane is the large one, on the left, the right, the top or below, and the small panes share the other side evenly.
- **Four Panes** alone are two by two.

The menu pictures each arrangement. Other commands:

- **Split Horizontally** and **Split Vertically** cut the active pane in two (the new half showing what it showed).
- **Close Active View Pane** gives its room to its neighbours.
- **Enable Multiple View Panes** goes to one pane and back to the last arrangement of several.
- **Single Pane** goes back to the one view.
- **Reset Multiple View Panes** goes back to Four Panes, the dividers halfway and each pane in its standard view, and closes the floating panes.

**Use Same Visibilities in All Panes** is greyed out: every pane shows the same layers, classes and clip cube.

Each pane has a chip in its top-left corner: "Plan", or "3D" with the standard view its camera is in ("3D · Right Isometric"), "3D" alone once the camera has left it. Its menu has **Show Plan Here**, **Show 3D Here**, the standard views (for a 3D pane) and **Close Pane**.

### The active pane

The active pane is ringed in the accent. The render mode, the zoom and Fit act on it. Top/Plan, 3D View (or the 3 key) and the standard views make the active pane one of their kind, a plan pane or a 3D pane, and only when no pane is of that kind does the active pane turn into one. A chip's **Show Plan Here** or **Show 3D Here** turns its pane into one or the other, so two plans can show the drawing at different zooms, or every pane a 3D view. The top bar's 2D and 3D buttons show one view alone and leave the split; **Split** brings the panes back as last arranged.

A click in a pane showing a picture makes it the active one, and does nothing else. A click in the other live pane, the plan or the 3D view, makes it active and then does what a click there does.

The live plan, for drawing and editing, is in the plan pane last made active, and the live 3D view, for orbiting, picking and walking, in the 3D pane last made active. Every other pane shows the drawing from its own view, kept as it was left and drawn again as the drawing or the look changes.

### Render modes in panes

Each 3D pane keeps its own render mode and projection. The top bar's **View options** menu and **View › Rendering** make the live 3D pane active, then set its render mode, and **View options › Projection** sets the live pane's projection. The pane the live view moves to takes its own back (a new arrangement starts every pane in the one shown). A pane's picture doesn't show the selection; the live 3D view does.

A Realistic pane without the live 3D view shows the render feature's picture through its own camera, Shaded until that has loaded.

A Path Traced one refines a path-traced picture of its own, a sample a frame up to the Render palette's preview samples (**Output › Live view**, 512 at most), on a renderer the panes share, so the live view isn't drawn again meanwhile. The panes refine one at a time, each showing a Realistic picture until its turn, and start over as their camera, size, the model or the settings change.

### Resizing panes

The dividers drag (each pane keeps at least 15%), and a double-click on one shares the area evenly. The arrangement, what each pane shows included, is kept in this browser and with saved and exported workspaces.

### Floating view panes

**View › Multiple View Panes › Create Floating View Pane** opens another view of the drawing in a window of its own over the drawing area, showing what the active view shows (the plan, or the model from where the live 3D view looks).

- Its view button or right-click menu turns it into Top/Plan or any standard 3D view.
- A drag pans the plan or orbits the model (Shift- or middle-drag pans the model), and the wheel zooms.
- A double-click or **Show in Main View** gives its view to the live plan or 3D view.
- Its title bar moves it, its corner resizes it, and its buttons fit the drawing in it, roll it up and close it.

The 3D ones are drawn in **View › Rendering**'s mode (Path Traced as a still Realistic picture), and their model is kept up to date with the 3D view hidden.

A Renderworks camera's right-click menu has **Open Camera View in New Pane**: a floating pane looking through the camera, its picture the camera's shape, in its projection, following the camera as it is moved or re-aimed until the pane's own view is turned.

**Limits:** nothing is drawn or picked in a floating pane; the panes close with their drawing and aren't saved.

## Menus at a glance

Rodeo's menus are File, Edit, View, Modify and Text, which every drawing uses; Building, Model, Site, Stage and Studies, one for each kind of work, in the order of the top bar's tool groups; and Tools, Plug-ins, Window and Help. The menus' shortcuts are the usual Vectorworks ones (⌘K, ⌘[, ⌘6…). The tools' single keys in Rodeo's own layout are Rodeo's letters (V Selection, L Line, R Rectangle); **View › Work Like › Vectorworks** gives the tools Vectorworks' keys instead.

The long menus (View, Modify, Building, Window, and File's Import and Export) are laid out in columns under headings, so each reads as a few short lists: View has Zoom, Views, Render, Visibility, Grid and Snapping, Viewports and Interface. Import and Export list their formats by kind: drawings and pictures, buildings, 3D models, solids, site and survey, and data.

A Work Like layout keeps its own application's menus. There, and in a workspace file or a shortcut, a command goes by the menu it was built in, so Building and Site are one menu, AEC, and the scripts, the plug-in manager and the script palettes are under Tools › Plug-ins and Window.

This section covers the Tools and Text menu commands not described elsewhere on this page; **Tools › Organization…** and the other layer and class commands are in [Layers and classes](layers-classes.md).

### Quick Search

<kbd>F</kbd> opens Quick Search (Tools menu), as Vectorworks keys it: Search Everything, which finds the menus' commands, the tools and the Quick Preferences (set in place there) with the drawing's layers, classes, views, symbols and objects. An everyday word finds the tool it means: *socket* finds Power Outlet, *breaker* finds Distributor. A command that can't run yet (one that needs a selection) is listed greyed with what makes it work, and picking it says so.

What you type is matched as a whole name first ("wall" gives the Wall tool), then as the start of a word, then as the first letters of words ("dl" gives Double Line and Design Layers). The five closest results are listed first under Best Match, tools before commands of the same name, with the rest under their kinds.

Fillet's key is <kbd>⇧F</kbd> and Connect/Combine's <kbd>⇧J</kbd>, leaving <kbd>F</kbd> and <kbd>J</kbd> to Vectorworks' uses.

### Find and Modify

**Tools › Find and Modify…** finds objects with Custom Selection's criteria and changes every one found at once, as one undo step. It changes:

- class
- fill or pen colour
- line weight
- opacity
- the symbol shown
- or the layer

### Custom Modification

**Tools › Custom Modification…** is Find and Modify with Vectorworks' **Execute** choice:

- **Execute Immediately** changes the objects found now, as Find and Modify does.
- **Create VectorScript** or **Create Python Script** writes a script that finds the objects and makes the changes. It's named and kept in a script palette, so a double-click there does it again on whatever meets the criteria then.

A script can change the class, fill and pen colour, line weight and opacity. Changing the symbol shown or the layer is Execute Immediately only.

### Check File Health

**Tools › Check File Health…** runs the tests of Vectorworks' File Health Check that Rodeo can, each at a limit kept in this browser, and lists what fails:

- objects far from the origin
- outlying objects
- polygons with many vertices
- transparent symbols
- groups of 3D polygons
- hatch levels
- texture sizes
- the colour count
- Class Options at Show Others

The issues ticked are located, deleted or resolved (Simplify Polys on the polygons), and show as resolved when the dialog reopens.

### Compress Images

**Tools › Compress Images…** saves the selected bitmap images, or all of them, again as JPEGs to make the file smaller, leaving those that are JPEGs already or wouldn't get smaller. A picture with clear parts can't be a JPEG, so it is saved as a smaller PNG instead, scaled down to its drawn size (150 dpi on paper) or with its colours cut to 256, and the message says which.

### Text menu

The Text menu sets the selected text's:

- **font**: the file's own, or a common one, added to the file's font list
- **size**: **Text › Size › Set Size…** types any size in points
- **style**: plain, bold, italic, underline
- **justification** and **vertical alignment**
- or a **text style** from the file (its font, size and alignment), or the one the text's class names (Class Text Style)

**Convert Text to Polylines** turns each selected text into a group of filled polylines tracing its characters as the drawing shows them.

**Text Along Path…** sets a single-line text's letters along a selected line, polyline, arc or circle (as they are, or stretched to the path's length; above or below it), grouped with the path.

**Find-Replace Text** finds the next text object, record field or worksheet cell holding a string (selecting and zooming to it, on its layer) or replaces it there:

- in the selected objects or everywhere
- on the active, visible or every layer
- case-sensitive, whole words

Each replace is one undo step, and its settings are kept.

**Check Spelling** steps through the words a British or American English dictionary doesn't know, with suggestions, to ignore, change (here or everywhere) or add to the browser's own word list, and makes the changes as one undo step.

## Utilities

### Purge

**Tools › Utilities › Purge…** removes these, each kind with its count, as one undo step:

- symbol definitions placed nowhere (or only inside other unused ones)
- classes nothing uses (with those only the purged definitions used)
- coincident duplicates (an unnamed object identical to an earlier one in the same layer or group)

A name a plug-in, worksheet or data visualization holds as text keeps its symbol or class, and so does any class a style might use.

### Batch Rename

**Tools › Utilities › Batch Rename…** renames many classes, design layers, sheet layers (numbers or titles), stories or resources at once, with:

- find and replace
- case
- a prefix and suffix
- a running number (before, after or instead of the name, as wide as the start is typed)

The new names are previewed row by row with clashes marked, and applied to the ticked rows as one undo step. Names can swap, and story levels follow their layers' new names.

### Replace Font

**Tools › Utilities › Replace Font…** swaps one font for another in every text object on the drawing's layers and every text style (the list shows what each font is used by), as one undo step.

### Reset All Plug-Ins

**Tools › Utilities › Reset All Plug-Ins** draws every plug-in object again from its parameters with its plug-in's current script (installed Vectorworks plug-ins and Hyperlinks), then reports how many were reset, failed or left.

**Limits:** Vectorworks' own plug-ins stay as they were last drawn.

### Change Symbol Attrs

**Tools › Utilities › Change Symbol Attrs…** puts the objects of the symbol definitions in a folder (with its subfolders), in no folder or in all of them in one class, taking the class's fill, pen colour, line style, line weight and opacity as chosen, the rest kept or set to the Attributes palette's for new objects.

Every instance follows, after a confirmation naming how many definitions change, as one undo step (a mesh's faces go with it).

### Create Color Chart

**Tools › Utilities › Create Color Chart…** draws the drawing's colour palette on the active layer as a grouped chart of swatches sixteen to a row, each palette index under its swatch when asked, sized on paper as text is, in one undo step.

### Color Palette Manager

**Tools › Utilities › Color Palette Manager…** (also at the foot of every colour picker) keeps palettes of your own beside the drawing's colours.

- Tick a palette's **Active** box to offer it in the colour pickers. **Colors in Active Document**, the drawing's own colours, is always there.
- **New Palette…**, **Edit…**, **Duplicate** and **Delete** manage the custom palettes. **Cancel** undoes all of it.

Editing a palette, you can:

- Name it, and add or edit colours with **New Color…** and **Edit…**.
- Take colours from another palette with **Get…**, or from another file Rodeo opens, in any format, with **Import…**.
- **Lighten** or **Darken** the colours picked.
- Make up to 1000 colours between two picked with **RGB Blend…** or **HSV Blend…**.
- Sort the list by **Color** or **Name**, or drag colours into another order.

In a colour picker, choose an active palette above the swatches. A colour taken from it is added to the drawing's colours and applied in one undo step.

**Limits:**

- Palettes are kept in this browser, not in the drawing or your account.
- Vectorworks' standard palettes aren't included.
- **Purge Unused** isn't offered.

### List Symbols

**Tools › Utilities › List Symbols…** saves a text file of the symbol folders, each with its definitions or the folders alone, indented a tab a level.

## Origin

### Locate Internal Origin

**Tools › Origin › Locate Internal Origin** brings the window to the internal origin (0, 0) in Top/Plan, zoomed out as far as the drawing needs to stay in sight, and marks it for a few seconds.

### Center Drawing on Internal Origin

**Tools › Origin › Center Drawing on Internal Origin…** says how far the farthest object is from it and will be. It then moves every object on the design layers, hidden ones too, so the drawing's middle is on it, in one undo step. The sheets' plan viewports go on showing the same parts, and the window moves with it. The drawing's georeferencing, its place on the map, saved views and working planes go with it, and come back when you undo.

It refuses, saying why, while the drawing has elevation, section or 3D viewports or design-layer viewports (how their views would follow isn't known) or objects that can't be moved yet.

**Limits:** a user origin isn't read or kept, so coordinates change, and saved views stay where they were.
