# Studies: sun, moon, tides, ground and climate

This page covers the **Studies** menu: diagrams of a site's sun, moon, tides, ground and climate. Each one is drawn from a few settings, such as a place, a date or a list of ground layers, and is drawn again whenever a setting changes. The same study can be a scientific figure with every measure labelled, a clean presentation diagram, or an abstract picture with no text at all.

## Making and changing a study

### Study Gallery

**Studies › Study Gallery…** opens a window with every kind of study as a small picture. Click one to see it large beside its settings. The picture is drawn from the settings as they stand, so it is what will be placed. **Place** closes the window and waits for a click on the drawing: the study goes there, selected. A double-click on a small picture does the same. If the study is larger than the part of the drawing on screen, the view steps back first so you can see where it is going.

**Studies › Sun**, **Moon and Tide**, **Ground** and **Climate** list the kinds by name and open the gallery on the one chosen.

A new study starts at the place the last one was set to, or the place the Sun Study bar uses when no study has set one. Studies of the moon and tides start on today's date.

### Look, palette and hand-drawn

Under the picture are the three looks, the palettes and **Hand-drawn**. They carry over from one kind to the next while the gallery is open, so a set of studies comes out matching.

- **Scientific**: a figure for a report. Grids, scales, tick values, units and a few lines of notes with the computed numbers under it.
- **Clean**: a presentation diagram. The title, names and a few key values.
- **Abstract**: shapes, fills and weight alone, with no text. The same data as a picture for a board or a poster.

The palettes are Ink, Mono, Solar, Night, Earth, Ocean, Blueprint and Pastel. Night and Blueprint put a dark panel behind the figure. Soils and rock keep their own colours except in Mono and Blueprint, which draw them in the palette's tones.

**Hand-drawn** draws every line, outline, circle and arc again with a slight wobble and overrunning ends. The wobble is the same each time, so a later change does not make the rest of the figure jump.

### Size, text size and title

**Size (mm on paper)** is the figure's main measure: its width, or its diameter for a round one. It is a size on paper, so a study placed on a 1:100 layer is 100 times that large in the drawing and prints at the size given. **Text size (mm)** sets the labels, also on paper. **Title** replaces the study's own title; leave it empty for that.

### Finding a place

Studies that depend on where on Earth they are have **Place name**, **Latitude**, **Longitude** and **Clock ahead of UTC (h)**. **Find a place** searches by name (it needs an internet connection) and fills them in. The clock setting is then a guess from the longitude: check it, and add an hour for summer time where it applies. Clock times in a study are by that clock.

### Editing a study

A study in the drawing is a plug-in object. Select it and **Object Info** lists its settings under the same names; a change draws it again. **Edit Study…** in Object Info, **Studies › Edit Study…**, the right-click menu's **Edit Study…** or a double-click on the study opens its own window, with the picture, looks and settings as in the gallery. Each change there is drawn at once and is one undo step.

### Update Studies

**Studies › Update Studies** draws every study in the drawing again. Use it after changing the 3D model a Shadow Plan reads, or the drawing's north.

### Convert Study to Shapes

**Studies › Convert Study to Shapes** turns the selected study into a group of plain lines, shapes and text, to restyle or rework by hand. It no longer follows its settings after that.

### Place a Set

**Studies › Place a Set** places several studies side by side with one click, each with its starting settings: **Site Analysis** (Sun Path, Sun Chart, Daylight, Wind Rose, Climate Chart), **Moon and Tide** (Moon Phases, Moon Cycle, Tide Chart, Tide Forces, Tide Levels) and **Ground** (Soil Profile, Ground Section, Ground Block, Soil Texture). Edit each one afterwards.

### Animate Study

**Animate…** in the gallery and in a study's own window, **Studies › Animate Study…** and **File › Export › Export Study Animation…** (with a study selected) play a study as an animation and export it. **Animate** picks what runs: the clock through a day, a date through a year or a month, any number the study has, or the study's own way, such as **The shadow through the day** for a Shadow Plan, **Through a lunar month** for the Moon Cycle and Tide Forces, and **Pull apart and back** for a Ground Block. **From**, **To** and **Frames** set the run; **There and back** returns to the start so a loop has no jump. The picture plays as you change them.

**Export** writes an animated GIF, a video (MP4, or WebM where the browser can't make one), or the frames as PNG or SVG files in a zip, at the **Width** and **Frames a second** given. **Label each frame** writes the frame's time or date under the figure. Every frame is fitted to the same box, so the figure holds still while its parts move.

**Limits:** an animation has at most 240 frames, and a date steps by whole days. A video is recorded as it plays, so it takes as long to make as it lasts. Animating a Shadow Plan on a large model draws the shadows again for every frame, which can take a while.

### Studies and agents

An agent in the **Agents** panel can list the kinds of study, place one with settings and change one, so "draw a moon calendar for June in the night palette" works as a request.

**Limits:** the text in a study is in English whatever the interface language. A study opens in Vectorworks as a plug-in object holding its drawing, but Vectorworks cannot redraw it from its settings. Patterns for soils and rock are drawn as strokes, not as Vectorworks hatches.

## Sun

### Sun Path

The sky over a place in plan: the zenith at the centre and the horizon the outer circle, with the sun's path across it on the solstices and equinoxes, on the 21st of each month, or on one date. Solar hour lines cross the paths, and the sun is marked at a date and clock time. North follows the drawing's north, so the diagram reads onto the plan beside it. **Projection** is stereographic, equidistant or orthographic.

### Sun Chart

The same paths on a rectangular chart: the sun's bearing across, its altitude up. South is at the centre in the northern hemisphere and north in the southern. **Skyline** takes pairs of bearing and altitude, such as `90:8, 120:15, 180:12`, and draws what blocks the sky, so you can see when hills or neighbouring buildings hide the sun.

### Sun Section

A section through a room and its window wall, with the sun's rays at a clock time on the summer solstice, the equinox, the winter solstice and a marked date. It shows how far the sun reaches across the floor on each day and how much of the window an overhang shades. The settings are the bearing the window faces, the room's depth and ceiling height, the sill and head heights and the overhang's depth. A day on which the overhang shades the whole window is drawn as a dashed ray that stops at the overhang.

### Shadow Plan

The shadows the drawing's 3D model casts on the ground, in plan. It reads everything the 3D view shows (walls, extrudes, solids, meshes) and lays the shadows where they fall, so it lies on the model wherever it is placed: **Place** needs no click.

- **The shadow at each time** draws the shadow at each step from **From** to **To**, laid over one another and coloured from morning to afternoon, with the path the highest point's shadow walks.
- **Hours of sun on the ground** maps how many hours of direct sun each part of the open ground gets between the two times, in bands, and says what share of it gets two hours or more.

**Ground level** is the height of the plane the shadows fall on. Choose **Studies › Update Studies** after the model changes.

**Limits:** shadows fall on one level plane, so ground that rises and falls is not followed. Shadow edges are worked out on a fine grid and are true to within about a thousandth of the study's extent. The sun lower than 4° above the horizon is left out.

### Daylight

How day, twilight and night share each day of a year at a place: sunrise and sunset through the year with the civil, nautical and astronomical twilight bands, the solstices and equinoxes, and a marked date with its times. **Form** is a chart (the year across, the clock up) or a ring (the year round a circle). **Summer time** moves the clock an hour from late March to late October.

## Moon and Tide

### Moon Phases

A calendar of the moon's face: one month as a calendar grid or a single row, or a whole year as twelve rows. The new moon, quarters and full moon are ringed and named with their times; the scientific look adds each day's lit share and marks perigee and apogee. **Seen from the southern hemisphere** turns the faces as they look from there.

### Moon Cycle

Why the moon has phases: the Earth from above its north pole with sunlight from one side, the moon at eight places round its orbit, each always half lit, and beside each how it looks from Earth, with its name and day of the cycle. The moon's real place on a date and time is marked.

### Moon Path

The moon's path across the night sky of a date, on the same sky dome as Sun Path: its track from rising to setting, heavy while the sky is dark, with the hours along it, its face at its highest point, and the sun's path that day for comparison. **Compare** adds the paths of other nights of the month, or of the full moons nearest each solstice and equinox, which shows the winter full moon riding high and the summer one low.

### Moon Year

A year's full moons against the seasons: how high each full moon stands at its highest, set against the sun's noon height, which it mirrors. A second panel shows the moon's distance through the year, with perigees, apogees and each full moon on the curve; a full moon nearer than 361,000 km is marked as a supermoon.

### Tide Chart

The sea's height over 1 to 60 days with the moon's phases above it, so the link shows: springs after new and full moon, neaps after the quarters, bigger tides when the moon is near. Set the **Spring range** and **Neap range** for your shore, the hours from the moon's passage to high water, and the days from new and full moon to the biggest tides. **Unequal tides in a day** gives a mixed tide. The mean levels (MHWS, MHWN, MSL, MLWN, MLWS) are drawn across it. Up to three days, each high and low water is labelled with its time and height.

**Limits:** this is a model tide worked out from where the moon and the sun are, scaled to the ranges you give. It shows how tides behave; it is not a prediction for a port. Real tides depend on the shape of each sea, so use published tide tables for times and heights, and never use it for navigation.

### Tide Forces

How the moon and the sun pull the sea into tides: the Earth from above with the sea's bulge much exaggerated, the moon on its orbit, the sun to one side, and their pulls as arrows. On a date it shows the real angle between them and how big the tides are as a share of the biggest springs. **Springs and neaps side by side** shows the two cases together.

### Tide Levels

A section through a shore with its tide levels: a sloping beach, a sea wall, or a mudflat and saltmarsh, with mean high and low water at springs and neaps, mean sea level and chart datum, the spring and neap ranges, and the zones of the shore. **Storm surge allowance** and **Sea level rise allowance** add a design level above mean high water springs. A flat shore is drawn with its heights exaggerated, and says by how much.

**Limits:** the levels follow from the ranges you give. Check them against the local tide tables.

## Ground

Ground studies share a list of **Layers**, top first: a name, a material and a thickness in metres for each. The study's window edits them as rows and offers ready-made grounds (soil horizons, London basin, chalk downland, sandy coast, peat bog, urban site, tundra). In Object Info the list is one line of text, such as `Topsoil | topsoil | 0.3; London Clay | clay | 9`. Each material has its own colour and the marks geologists draw it with.

### Soil Profile

The ground as a column, like a soil pit's face or a borehole log: the layers in their colours and marks, a depth scale, each layer named with its depths and thickness, and the water table. **Depth scale** fits the whole depth to the study's size or draws it at the layer's scale. **Uneven boundaries** sets how much the layers' edges wander.

### Ground Section

A cross-section across a site: the surface rising and falling, the strata following it with a dip and unevenness you set, the water table, a scale bar and the layers named. **Foundations** adds a building on shallow footings, a basement or piles to a depth you give, and says which layer it bears on. **Variation** gives a different shape from the same settings.

**Limits:** the section is indicative. It is drawn from the layer thicknesses given, not from a survey or borehole records.

### Ground Block

A block cut out of the ground, drawn as an isometric with its layers stacked or pulled apart (**Pull the layers apart**) so each can be seen. **Make › 3D solids in the model** makes a real box for each layer at its true thickness below the layer's level, to see in the 3D view and renders.

### Soil Texture

The USDA soil texture triangle with a soil sample plotted on it and named by its class (loam, sandy clay, silt loam and so on) from its sand and clay percentages; silt is the rest. **More samples** adds others as `name sand clay; …`.

## Climate

These two are drawn from figures you type, with ready-made examples to start from. Rodeo does not fetch weather records.

### Wind Rose

Where the wind blows from and how often: a petal for each of 8 or 16 compass directions, the strong winds marked at the petals' ends, the calm share at the centre and the prevailing wind marked. It turns with the drawing's north. Type the share for each direction, north first and clockwise, or start from an example climate.

### Climate Chart

A year by month: rainfall as bars, the mean daily high and low temperatures as a band, a comfort band, and sunshine hours underneath. Type twelve figures for each, or start from an example city.

**Limits:** the examples are rounded figures of the kind published for each climate, not measurements. Type your own from local records.
