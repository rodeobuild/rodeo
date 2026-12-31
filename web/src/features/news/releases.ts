// The release log that ships with the editor: what each batch of work on main added, newest
// first, in the same shape as the announcements an admin posts (news.ts shows both). A body's
// first lines are its summary and its "- " lines the list of changes, both in the What's new
// window. Each release is dated noon UTC on the day it went to
// main, so it falls on that day in every time zone, with the minutes keeping a day's order. Its
// art names the line drawing at its head (banners.ts). Add a release at the top when a batch of
// work goes live.

import type { Announcement } from "../../platform/protocol.ts";
import type { Art } from "./banners.ts";

type Release = Announcement & { readonly art: Art };

const release = (date: string, id: string, title: string, body: string, art: Art): Release => ({
  id: `release-${date.slice(0, 10)}-${id}`,
  title,
  body,
  url: null,
  date,
  art,
});

export const RELEASES: readonly Release[] = [
  release(
    "2026-12-31T10:00:00Z",
    "nurbs-surfaces",
    "Move NURBS surfaces",
    `NURBS surfaces from Vectorworks can be edited.
- Move, turn, mirror, scale and copy them.
- Surfaces with no saved 3D shape are drawn too.`,
    "solids",
  ),
  release(
    "2026-12-30T23:00:00Z",
    "solids-in-plan",
    "Solids show in the 2D plan",
    `More of a Vectorworks drawing shows in the plan.
- Solids show their edges from above.
- So do symbols made of solids.`,
    "solids",
  ),
  release(
    "2026-12-30T22:00:00Z",
    "vectorworks-colours",
    "Colours kept in Vectorworks",
    `Drawings saved for Vectorworks look there as they do in Rodeo.
- Solids are filled, not just outlined.
- Each layer of a wall has its own colour.
- Hatched shapes keep their hatch.`,
    "building",
  ),
  release(
    "2026-12-30T12:08:00Z",
    "archicad-roofs-layouts",
    "Archicad roofs, floors and layouts",
    `Archicad projects look more as they do in Archicad, and so do their sheets when you save them for Vectorworks.
- Walls stop at the roof above them.
- Floors no longer show through the outside of a wall.
- Each layout has its own page size.
- A sheet's drawings stay cropped in Vectorworks.
- A window in a cavity wall moves with each layer's own opening.`,
    "building",
  ),
  release(
    "2026-12-30T12:07:00Z",
    "stage-deck-railings-3d",
    "Stage deck railings in 3D",
    `A stage deck's railings stand on it in 3D, on the sides you choose.
- Railing Height sets how high they stand.
- A toe board runs along the edge between the posts.
- Legs-Braced decks show their braces, and Hide Deck leaves only the legs and braces.`,
    "rig",
  ),
  release(
    "2026-12-30T12:06:00Z",
    "stage-steps-screens-3d",
    "Stage steps, ramps and screens in 3D",
    `Stage steps, ramps, plugs, televisions and screens stand in 3D as you place them, and Object Info changes them afterwards.
- Steps have their treads, stringers and railings, and a ramp its slope.
- Screens and televisions stand at the height you set, on legs, a tripod or a stand.
- Create Stage, Create Stair and Create Screen place the same objects.`,
    "rig",
  ),
  release(
    "2026-12-30T12:05:00Z",
    "select-in-3d",
    "Select in 3D",
    `Drag a box over the 3D view to select several objects, and right-click one for its menu. Hold Shift to drag the box, or just drag in the Vectorworks layout.
- A click in the gaps of a truss or a railing selects it.
- Shift-click adds objects on other layers without letting go of the rest.
- Group puts objects from several layers on the active one.
- An object you drag snaps to its neighbours by its own corners.`,
    "marquee",
  ),
  release(
    "2026-12-30T12:04:00Z",
    "stage-decks-video-walls-3d",
    "Stage decks and video walls in 3D",
    `Stage decks and LED walls stand in 3D as you place them, and Object Info changes their size, height, legs and railings.
- Place a deck by its centre, a corner or the middle of an edge.
- Click once to place it, or click again to turn it.`,
    "rig",
  ),
  release(
    "2026-12-30T12:03:00Z",
    "vectorworks-textures-plan",
    "Textures and plans from Vectorworks",
    `Textures in Vectorworks drawings show in colour where only their bump picture did.
- Cut-out people and trees show their picture once, at its real size.
- Window and door glass takes its class's texture.
- Shapes last seen in a 3D view are in their place in plan.
- A symbol you place keeps the data that comes with it.`,
    "paint",
  ),
  release(
    "2026-12-30T12:02:00Z",
    "vectorworks-saves-closer",
    "Saves closer to Vectorworks' own",
    `Drawings saved as Vectorworks files keep their parts the way Vectorworks writes them.
- Walls are saved joined, with their fill and textures.
- Doors, windows, slabs and cameras are saved with their own settings.
- Shapes, text and extrudes are saved in the layer's plane.
- Closed shapes from Vectorworks draw their last side.`,
    "walls",
  ),
  release(
    "2026-12-30T12:01:00Z",
    "vectorworks-2021-text",
    "Text in Vectorworks 2021 files",
    `Text in drawings saved by Vectorworks 2021 shows at its real size. It was too small to see.
- Drawings saved for Vectorworks 2021 keep their text sizes too.`,
    "filecheck",
  ),
  release(
    "2026-12-30T12:00:00Z",
    "archicad-corners-and-stairs",
    "Archicad corners and stairs",
    `Walls meet at corners the way Archicad joins them, and stop under a sloping beam where Archicad cuts them.
- Stairs show only the parts they are built from.
- Curtain walls and skylights have their frames and bars in place.
- Kitchen cabinets and the parts a project keeps in its own library are drawn.
- Copies of an object each face the way they were placed.
- What the renovation filter hides stays hidden.`,
    "building",
  ),
  release(
    "2026-12-29T12:02:00Z",
    "vectorworks-over-2-gb",
    "Vectorworks files over 2 GB open",
    `Vectorworks drawings of 2 GB and more open, and say so when one was cut short in a download.
- Textures laid on a plane sit where Vectorworks puts them, and images wrapped round a wall line up with its top.
- Glass is as see-through as its texture says.
- Two solids in the same place no longer flicker through each other.`,
    "filecheck",
  ),
  release(
    "2026-12-29T12:01:00Z",
    "dwg-every-layout",
    "Every layout in a DWG",
    `DWG layouts that never had a page size set come in as sheets, with their viewports.
- Text keeps its own height when its style sets another.
- A very big 3D model keeps every solid, with the heaviest ones simplified.
- Text in a Rhino model comes in at its real size.`,
    "sheet",
  ),
  release(
    "2026-12-29T12:00:00Z",
    "shortcuts-any-keyboard",
    "Shortcuts for every keyboard",
    `Shortcuts follow the letters on your keys, so they work on AZERTY, QWERTZ and other layouts.
- Characters typed with AltGr no longer set off a shortcut.`,
    "workspace",
  ),
  release(
    "2026-12-28T12:20:00Z",
    "dwg-text-and-sheets",
    "AutoCAD sheets and notes as drawn",
    `Notes keep their masks and angles, and stacked dimension text stacks.
- Viewports keep the shape they were cropped to, and ones switched off stay hidden.
- A drawing opens on the layer it was saved on.
- Text in a mirrored block reads the right way round.
- Dotted lines stay dotted at small scales.`,
    "layers",
  ),
  release(
    "2026-12-28T12:19:00Z",
    "viewports-fit",
    "Viewports that fit the sheet",
    `Create Multiple Viewports picks the largest scale that fits the page, and a new viewport takes a free spot on it.
- Click a door or window in 3D to pick it.`,
    "sheet",
  ),
  release(
    "2026-12-28T12:18:00Z",
    "ifc-grid-lines",
    "IFC grids and axis lines",
    `Grid lines go into the IFC you export, with their labels.
- Railings, pipes and coverings that a file draws by their axis come in as lines.`,
    "grid",
  ),
  release(
    "2026-12-28T12:17:00Z",
    "pdf-scripts",
    "PDFs in more scripts",
    `Text in Thai, Hebrew, Arabic, Devanagari, Georgian and Armenian shows in the PDFs you export, and so do emoji.
- Hebrew and Arabic text comes in from a PDF in reading order.`,
    "language",
  ),
  release(
    "2026-12-28T12:16:00Z",
    "map-coordinates",
    "Models in map coordinates stay exact",
    `A model far from the origin is brought near it, so its shape stays exact. An IFC or DXF you export puts it back in its place.
- Files from the same map line up.
- Center Drawing on Internal Origin keeps the place on the map, the views and the working planes.`,
    "site",
  ),
  release(
    "2026-12-28T12:15:00Z",
    "ptx-scans",
    "PTX, PTS and XYZ scans open",
    `Laser scans saved as PTX, PTS or XYZ open as point clouds, in their own colours.
- Scans show in the PDF and SVG files you export.`,
    "sphere",
  ),
  release(
    "2026-12-28T12:14:00Z",
    "more-3d-models",
    "More 3D models open as they should",
    `Compressed glTF models open with their pictures. So do glTF 1.0, older FBX and compressed DirectX files.
- Models meant to look smooth come in smooth, from FBX, USD, Alembic, Blender, LightWave, DXF and DWG.
- The files beside a model, in a textures folder or in the same zip, are found.
- The converter keeps a model's textures.`,
    "shapes",
  ),
  release(
    "2026-12-28T12:13:00Z",
    "match-photo",
    "Match the 3D view to a photo",
    `View › Match Photo stands the 3D view where a photo was taken, with the photo behind your model.
- Drag two lines along X and two along Y, and give one length you know.`,
    "camera",
  ),
  release(
    "2026-12-28T12:12:00Z",
    "openscad",
    "OpenSCAD files open",
    `Drop an .scad file on the window, or use File › Import › Import OpenSCAD, and it comes in as solids.
- The converter takes them too.`,
    "code",
  ),
  release(
    "2026-12-28T12:11:00Z",
    "align-scatter-stair-opening",
    "Align, Scatter and Stair Opening",
    `Move by Points has Align: line an object up by two pairs of points, to scale if you like.
- Duplicate Array has Scatter: copies over an area, turned at random.
- Modify › Surfaces › Stair Opening cuts the hole a stair needs in the slab above it.
- Compose keeps arcs as arcs, and Decompose gives them back.
- Cutting a hollow solid again, or solids that touch, gives the right shape.
- A new title block takes the size of its sheet.`,
    "shapes",
  ),
  release(
    "2026-12-28T12:10:00Z",
    "views-kept",
    "Files keep your views",
    `A Rodeo file keeps its saved views, working planes, georeferencing and render settings.
- A saved view keeps the clip cube.
- A SketchUp section plane lying flat comes in as a section on its own sheet.
- The converter keeps the property sets of an IFC file.`,
    "viewcube",
  ),
  release(
    "2026-12-28T12:09:00Z",
    "dxf-keeps-more",
    "DXF files keep more",
    `Saved views and see-through objects go into the DXF you export, and curves stay smooth in DXF, PDF, SVG and Rhino.
- Hatches whose outlines cross fill as AutoCAD fills them.
- Every copy of a clipped block is cut, with its pictures.
- Text after an accented letter comes in whole.
- A sheet viewport set to hidden line or shaded shows the model from where it looks.`,
    "sheet",
  ),
  release(
    "2026-12-28T12:08:00Z",
    "path-traced-specks",
    "Cleaner Path Traced pictures",
    `Scenes lit by glowing objects come out without white specks.`,
    "sphere",
  ),
  release(
    "2026-12-28T12:07:00Z",
    "rooms-lift-shafts",
    "Room areas leave out lift shafts",
    `A Space's net area leaves out walls standing free in the room, like those round a lift shaft.
- Click inside the lift shaft to make it a Space of its own.`,
    "building",
  ),
  release(
    "2026-12-28T12:06:00Z",
    "dxf-dwg-as-drawn",
    "DXF and DWG files as drawn",
    `Texts wrap, indent and space their lines as AutoCAD does, and hatches fill the parts they should.
- Turned viewports and ones with their own shape come in as drawn on the sheet.
- A survey's spot heights and contours keep their heights, ready for a site model.
- Leaders have their arrowheads.
- Drawings from Release 10 to 12 open with their layouts.
- Dimensions show even when the file left out how they were drawn.
- A cropped viewport keeps its shape in a DXF you export.`,
    "sheet",
  ),
  release(
    "2026-12-28T12:05:00Z",
    "circles-fillets-offsets",
    "Circles, fillets and offsets",
    `Draw a circle that touches three objects, or two with a radius you type.
- Fillet rounds a corner of a polyline, one after another.
- Trim, Split, Connect and Offset work on ellipses.
- Quadrants are a snap of their own, on arcs and rounded corners too.
- A dimension you copy, flip or turn with its object stays with it.
- An object you trim, fillet or reshape keeps its name and data.
- Click anywhere on a thick line to pick it.
- In 3D, Fit to Objects frames 2D objects too.`,
    "snap",
  ),
  release(
    "2026-12-28T12:04:00Z",
    "revit-as-revit-draws",
    "Revit files look like Revit",
    `Walls, railings, trees and reinforcement come in with the shapes Revit gives them.
- Glass is see-through.`,
    "building",
  ),
  release(
    "2026-12-28T12:03:00Z",
    "hatch-and-line-files",
    "Bring in .pat and .lin files",
    `File › Import Resources takes hatch patterns and line types made for AutoCAD or Revit. Tick the ones you want.
- Or drop the file on the drawing.`,
    "sheet",
  ),
  release(
    "2026-12-28T12:02:00Z",
    "more-solids",
    "Parasolid, Shapr3D and Plasticity files open",
    `They come in as solids, through File › Import or by dropping them on the window.
- SketchUp 3, 4 and 5 files open, and SketchUp 2017 files keep every group.
- Cutting a mesh leaves no open seams.
- A .zip with one drawing in it opens that drawing.
- A .ply scan without colours shows its intensity.`,
    "solids",
  ),
  release(
    "2026-12-28T12:01:00Z",
    "comments-as-bcf",
    "Comments go out as BCF",
    `File › Export › Export BCF writes a cloud drawing's comments as issues that other BIM programs open.`,
    "records",
  ),
  release(
    "2026-12-28T12:00:00Z",
    "saving-safely",
    "Safer saving",
    `Rodeo asks before it writes over a file another program changed.
- A save that fails leaves your old file as it was.`,
    "filecheck",
  ),
  release(
    "2026-12-27T12:06:00Z",
    "load-check-drawn-rig",
    "Load Check reads your trusses",
    `Stage › Loads and Power › Load Check works out what each hoist holds from the trusses, pipes, lights and loads you have drawn.
- Set a truss's weight and limits, and a hoist's capacity, in Object Info.
- Click a row to see that truss with its shear and bending.
- Hoist Loads lists every hoist, for a CSV file or a worksheet in the drawing.
- A light placed on a truss or pipe takes its name and height.
- It is a planning check, so a qualified rigger still signs off the hang.`,
    "loads",
  ),
  release(
    "2026-12-27T12:05:00Z",
    "mvr-whole-rig",
    "MVR files open as the whole rig",
    `Trusses, stage and scenery come in with the lights, on the file's own layers.
- Open or drop an .mvr file, or add one to a drawing with Stage › Lighting Paperwork › Import MVR.
- Lights keep their place, unit number, address and aim.
- The viewer at rodeo.build/viewer/mvr shows a rig on a web page.`,
    "rig",
  ),
  release(
    "2026-12-27T12:04:00Z",
    "vectorworks-layout-dark",
    "The Vectorworks layout in the dark",
    `With View › Work Like › Vectorworks on, View › Appearance › Dark turns all of it dark.`,
    "workspace",
  ),
  release(
    "2026-12-27T12:03:00Z",
    "vectorworks-saves-whole",
    "Better files for Vectorworks",
    `A drawing you save for Vectorworks 2021 to 2027 now holds the parts Vectorworks puts in its own files. Some were missing before.
- To bring a drawing you saved here earlier up to date, open it and save it again.
- It opens in Vectorworks on the layer you were on here.
- Walls are laid out for the year you save for, from 2023 on.`,
    "filecheck",
  ),
  release(
    "2026-12-27T12:02:00Z",
    "vectorworks-files-as-drawn",
    "Vectorworks files come in as drawn",
    `Symbols, sheets and solids look the way they do in Vectorworks.
- Scaled symbols are the right size.
- PDF pages placed in a drawing show.
- A file opens on the layer or sheet it was saved on, with its model in 3D.
- Curved solids keep all their faces.
- Meshes show in Wireframe, Hidden Line and Sketch.
- Graphics on panels read the right way round, in the right tint.
- Wall, slab and roof styles come in from 2018 and 2019 files.`,
    "solids",
  ),
  release(
    "2026-12-27T12:01:00Z",
    "archicad-roofs-and-surfaces",
    "Archicad walls stop at the roof",
    `Walls no longer stick up through the roofs they are trimmed to, and roof edges no longer flicker.
- Beams, columns, doors and windows sit where Archicad draws them.
- Skylights cut their roofs.
- Surfaces and curtain walls look as they do in Archicad.
- Archicad 21 projects open with their lines, texts and dimensions.
- Layers of helper objects start hidden.
- A project that was cut short while copying says so.`,
    "building",
  ),
  release(
    "2026-12-27T12:00:00Z",
    "very-big-files",
    "Very big files",
    `Files of hundreds of megabytes open and export whole.
- Rhino files over 400 MB open.
- Very big drawings export to DXF, IFC and SketchUp.
- Path tracing works in older versions of Edge and Chrome.`,
    "speed",
  ),
  release(
    "2026-12-25T02:31:00Z",
    "archicad-layouts-whole",
    "Whole Archicad layouts",
    `More of what you placed on an Archicad layout now comes in, as Archicad last drew it.
- Door, window and other schedules, and indexes, each also as a worksheet with its rows and columns.
- 3D views, and the pictures, PDFs and DWGs placed on layouts.
- Pasted pictures from Archicad 29 and 30 projects.
- Texts are the size they are in Archicad, and sit where Archicad puts them. They came in about a quarter too small.
- Title blocks show more of an Archicad 30 project's Project Info.
- Ellipses keep their proportions.`,
    "sheet",
  ),
  release(
    "2026-12-25T02:30:00Z",
    "vectorworks-2020-files",
    "Vectorworks 2020 files open right",
    `Rectangles, texts, components and 3D parts of files saved by Vectorworks 2020 come in as they were drawn.
- The first save asks where to write, so your 2020 file stays as it was.`,
    "filecheck",
  ),
  release(
    "2026-12-24T01:03:00Z",
    "tools-for-your-work",
    "Tools for the work you do",
    `A new column beside the drawing holds the tools for your kind of work, by name.
- Choose Architecture, Theatre, Electrical, 3D Modelling, Site, Rendering or Drafting. Every other tool is still in the top bar and in More.
- Select something and Object Info offers what usually comes next: a door for a wall, a fillet for a solid, a focus for a light.
- With nothing selected, Object Info shows the drawing's own settings.
- Search finds tools and commands by everyday words.
- A command that can't run says why, on its key too.`,
    "workspace",
  ),
  release(
    "2026-12-24T01:02:00Z",
    "draw-to-size",
    "Easier to draw to size",
    `What you draw by eye comes out at round sizes, and you can type an exact one at any time.
- Start a wall or a box and type its length. Tab goes to the next size.
- Undo while drawing takes back the last point. Esc puts the tool down and keeps what you drew selected.
- The 3D view has a grid on the ground, and going between plan and 3D is one movement.
- Click a material with something selected to paint it.`,
    "snap",
  ),
  release(
    "2026-12-24T01:01:00Z",
    "calmer-panels",
    "Clearer panels and dialogs",
    `Panels open on their lists, and long dialogs are grouped with their fields in line.
- Layers and classes are one tidy list, with the rest in each row's menu.
- A light shows its gel's name and colour beside its number, and says when it isn't patched.
- A menu that opens from a wide one, such as Modify › Align, is in front of it, with every row.
- Rows slide to their new place, and menus and dialogs fade away when they close. Reduce Motion turns that off.`,
    "layers",
  ),
  release(
    "2026-12-23T12:07:00Z",
    "house-stage-gearbox",
    "A house, a stage and a gearbox",
    `The front page and the start screen now play three projects, each from plan to model to render.
- A different one comes first on the start screen each day.
- On the front page you can pick one, see it as Plan, Model or Render, and drag to turn it.`,
    "gears",
  ),
  release(
    "2026-12-23T12:06:00Z",
    "files-open-as-their-own",
    "Double-click a file, get a tab",
    `In the desktop app, a file opened from the Finder or Explorer gets a tab of its own, whatever is open.
- Select several files and they all open.
- Drop several files on a drawing and they all come into it.
- A file that is open already comes to the front.`,
    "desktop",
  ),
  release(
    "2026-12-23T12:00:00Z",
    "archicad-roofs-and-memory",
    "Archicad roofs, and several big projects at once",
    `From posts on the forum.
- Archicad walls trimmed to a roof stop under it.
- Archicad's photo trees, bushes and people show their photo, cut out.
- The desktop app keeps your drawings when its window is left behind others: big ones you haven't changed go to sleep, and a click opens them again.
- If the desktop app does run out of memory, your drawings come back in their tabs, unsaved changes too.
- The number pad types a length while you are drawing and picks a 3D view when you aren't, with no Tab.
- On the number pad, + and − zoom, . fits the selection, * changes the projection, and Ctrl looks from below.
- Zoom In and Zoom Out work in 3D.`,
    "building",
  ),
  release(
    "2026-12-22T12:06:00Z",
    "opening-and-saving",
    "Opening and saving, more reliable",
    `More files open, and a save gets through a bad connection.
- Some Revit files opened with levels but no walls, floors or doors. More of them now open in full, and one that still comes in empty says so and can be sent to us.
- A file with the wrong extension opens as what it really is. A damaged one says what is wrong with it.
- Saving to your account tries again after a dropped connection.
- The number pad picks the 3D view in every layout: 5 is the top, the keys around it the sides and corners.
- Path Traced changes to Realistic on a graphics card that draws it black.
- Large image exports use less memory, and say the highest dpi your browser can draw.`,
    "shapes",
  ),
  release(
    "2026-12-22T12:05:00Z",
    "smoother-big-models",
    "Smoother with big models",
    `Exports and edits hold the page up less.
- Export STEP and Export IGES no longer freeze the page while they write.
- A worksheet made with the 3D open shows up to ten times sooner.
- Big soft brushes keep up with the pointer.`,
    "shapes",
  ),
  release(
    "2026-12-22T12:04:00Z",
    "textured-models-upright",
    "Textured models at their true size",
    `Some glTF, OBJ and 3MF models with textures came into the editor lying on their side and far too small. They now stand upright at the size the file gives. A model already brought in needs importing again.`,
    "shapes",
  ),
  release(
    "2026-12-22T12:03:00Z",
    "faster-converting",
    "Faster converting",
    `The converter, the viewer in Claude and ChatGPT, and the command line now run on Rodeo's compiled code.
- Vectorworks files save about twice as fast, and PDFs too.
- DXFs of large buildings save in under half the time.
- Previews of very large models are ready sooner.
- Rhino files with big meshes open in two thirds of the time, MicroStation files in half, and DXFs save twice as fast.
- Large Revit projects open in about two thirds of the time, on less memory.
- Moving one part of a very big model no longer pauses the drawing.
- Moving or recolouring part of an imported DWG, DXF or PDF shows up to three times sooner.
- Undo and redo in big drawings are up to six times faster, and deleting, hiding layers, reordering and adding classes two to three times.
- Edits to Revit projects show in under half the time.
- In 3D, moving, recolouring, hiding, undoing and deleting on big models take a fraction of the time, and drawing in plan no longer restarts a Path Traced picture.
- Big exports (SketchUp, DXF, IFC, Rhino, PDF and most others) are written in the background, so you can keep drawing meanwhile.
- Undo takes far less memory after moving big models.
- Changing a class's colour or texture updates a big 3D model up to ten times faster.
- A layer with a very big model on it can be duplicated, and Purge finds what to remove up to ten times faster.
- Bring to Front with objects inside and outside a group no longer doubles what the group holds.
- Converting to 3D polygons and to meshes, and cutting 3D sections, take about half the time or less.
- Moving the pointer over a busy drawing no longer redraws all of it.
- OBJ and Sweet Home 3D files open up to twice as fast.
- Models with many textures open in under two thirds of the time.
- IFC buildings open in the editor about 15% sooner.
- USDZ models open about a third sooner.
- The editor stays usable while a big Rhino file or a laser scan is read.
- Autosaving a big drawing no longer makes it pause.
- An edit shows in the 3D view about four times sooner in most drawings, and big meshes are redrawn faster.
- Moving big imported models again and again no longer fills the browser’s memory.
- Closing a drawing gives its memory back, up to 1 GB for a big model in 3D, and an open one left alone uses up to 500 MB less.
- Copying and pasting many objects of a big model takes a third of the time.
- The page stays live while a model is read: SketchUp, IFC, STEP, Blender, 3MF and most others.
- The converter page fetches a third of what it did before its first file.
- Simplify Mesh is up to a third faster, and works on meshes of hundreds of thousands of faces, where it stopped with an error.`,
    "speed",
  ),
  release(
    "2026-12-22T12:02:00Z",
    "archicad-schedule-pictures",
    "Lighter Archicad projects",
    `Archicad projects whose schedules show pictures open faster and save smaller.
- The pictures no longer come in as one pile on an "Elevation Dimensions" layer.
- Interior elevations have their Archicad ID and name.`,
    "speed",
  ),
  release(
    "2026-12-22T12:01:00Z",
    "cloud-drawings-keep-your-changes",
    "Cloud drawings hold on to your changes",
    `Drawing in the cloud now carries on through lost connections and Rodeo updates.
- Keep drawing while the connection is down: your changes go out once it's back.
- When someone saves a version from outside the live session, it opens for everyone in it, on the view you were on.
- Changes that can't be sent are kept in File › Recover Drawings….
- Reloading for an update no longer says changes were left behind when none were.`,
    "cloud",
  ),
  release(
    "2026-12-22T12:00:00Z",
    "archicad-layouts-drawn",
    "Archicad layouts come in drawn",
    `Archicad layouts now show the plans, sections and elevations placed on them.
- Each placed drawing is a viewport on its sheet, at its own scale.
- Sections and elevations have the colours they have in Archicad.
- Cut walls, slabs and ground show their hatches, with insulation across the full width of its layer.`,
    "sheet",
  ),
  release(
    "2026-12-21T17:59:00Z",
    "drag-to-crop-viewports",
    "Drag to crop a viewport",
    `Viewports crop right on their sheet, and layers, classes and title blocks take fewer clicks.
- Select a viewport and drag its corners or sides to crop it. Edit Crop starts from a shape to reshape, over the whole drawing.
- Crop Visible in Object Info draws the crop's outline on the sheet, in the line you give it. It's off until you tick it.
- With several layers or classes picked, one click on a visibility icon changes them all.
- Text set to Link Value follows its value straight away.
- Double-click a design layer or sheet to rename it, or right-click it and choose Rename.`,
    "sheet",
  ),
  release(
    "2026-12-21T17:58:00Z",
    "archicad-opens-faster",
    "Big Archicad projects open faster",
    `Large Archicad projects take less time to come in, with the same result.
- Projects with sections and elevations are read faster.
- Projects with many lamps no longer slow down while the lights are placed.
- In the converter, a second big project is as quick as the first.`,
    "speed",
  ),
  release(
    "2026-12-21T17:57:00Z",
    "clearer-3d-view",
    "A clearer 3D view",
    `Shaded and Textured show the shape of things better.
- Walls that meet are different tones, so you can see the corner between them.
- Rooms, furniture and buildings darken softly where they touch.
- Imported models with no edges get a fine line along their corners.`,
    "building",
  ),
  release(
    "2026-12-21T17:56:00Z",
    "print-check-exploded",
    "Will it print, and how does it go together?",
    `Two new ways to look over a model in 3D.
- Model › 3D Print Check finds walls too thin to print, faces that hang out over nothing and parts that run into each other. Click one to go to it.
- View › Exploded View moves the parts apart, with a slider for how far. The drawing stays as it is.
- Agents do both: ask "will this print?" or "show me how it goes together".`,
    "solids",
  ),
  release(
    "2026-12-21T17:55:00Z",
    "agents-opus-5-6",
    "Agents on Opus 5.6",
    `The Agents panel now runs on Claude Opus 5.6, with Sonnet 5.6 to choose too.
- While an agent thinks, the line over the message box says what it's thinking about.
- It looks at a model from several sides at once, and takes fewer steps.
- Going back to a long chat after a break uses less credit.`,
    "agent",
  ),
  release(
    "2026-12-21T17:26:00Z",
    "archicad-projects-whole",
    "More of your Archicad projects",
    `Archicad projects come in with much more of what Archicad shows.
- Roofs and other elements cut the walls, slabs and terrain they're set to cut.
- Archicad 23 hatches, splines and morphs come in, and terrain shows earth on its sides and in its cuts.
- Sections and elevations show Archicad's own drawing of each element.
- Layouts show their master's title block, filled in with the project's details and the layout's number.
- Logos and photos placed in drawings come in, and lamps light the model.
- Doors and windows whose library part isn't in the project come in as plain doors and windows, not boxes.
- A project opens on its building, even when a few things lie far off.`,
    "building",
  ),
  release(
    "2026-12-21T17:50:00Z",
    "pdf-lines-thin",
    "PDF lines as thin as on the page",
    `Lines from a PDF, EMF or WMF keep the weight they have on the page.
- A converted 3D model's PDF picture shows its plan, not a black square.
- PDFs turned into SVG or DXF in the converter no longer come out with lines 100 times too thick.`,
    "sheet",
  ),
  release(
    "2026-12-21T17:45:00Z",
    "dwg-solid-symbols",
    "Every copy of a block's 3D solid",
    `A 3D solid in a DWG or DXF block that's placed many times, as in an array, now comes in once as a symbol, with a copy wherever the drawing places it. Before, only the first copies came in.
- Placed thousands of times, the copies show with less detail in 3D.
- A drawing can hold twice as many different 3D solids as before: 2 million triangles.
- A big array of solids takes less memory with every copy in than it did with only the first ones.`,
    "solids",
  ),
  release(
    "2026-12-21T17:40:00Z",
    "point-clouds-whole",
    "Point clouds come in whole",
    `A laser scan comes in with every point, up to 40 million, in its own colours: each LAS class is one point cloud you select, move and hide as one object.
- LAS, LAZ, E57, PLY, Rhino, Houdini, 3D Tiles and glTF points all come in this way, drawn in 3D and in plan.
- Object Info colours a cloud by the scan, intensity, height or class, and sets its point size.
- Export LAS writes them back at the scan's own coordinates. PLY and glTF exports take them too.`,
    "scan",
  ),
  release(
    "2026-12-21T17:25:00Z",
    "account-corner",
    "Your picture stays in the corner",
    `Your picture at the top right no longer goes missing.
- In a layout with many menus, the menus that don't fit go under », so your picture, Ask and the layout switcher stay in the window.
- When your picture won't load, your initials show instead.
- Not signed in, a thin bar along the top has Sign in. Signing in hides it.
- Companies can ask about sponsoring Rodeo from a short form inside Rodeo.`,
    "workspace",
  ),
  release(
    "2026-12-21T16:52:00Z",
    "work-like-makers-lists",
    "AutoCAD's aliases, Archicad's and Rhino 8's keys",
    `In View › Work Like, AutoCAD, Archicad and Rhino now follow their makers' own lists.
- AutoCAD's typed aliases are Autodesk's: REV revolves, BH hatches, RR renders, V opens the saved views, and the rest Rodeo has.
- Archicad has Graphisoft's keys: F5 and Ctrl+F5 for the 3D view, Ctrl+R to turn by 90°, Ctrl+Shift+D to drag a copy (⌘⌥D on a Mac), M to measure.
- Rhino's keys are Rhino 8's.
- An alias Rodeo doesn't have yet says Unknown command with the application's name, instead of running a different command.`,
    "workspace",
  ),
  release(
    "2026-12-21T16:34:00Z",
    "big-models-whole",
    "Big models, drawn whole",
    `The converter's preview of a big 3D model shows every object. Past 4 million triangles it draws them with less detail, where before it left the last ones out.
- A part placed many times keeps its full detail up to 4 million triangles across its copies, twice as many as before.
- Selecting all of a model of up to 4 million triangles highlights it in 3D.
- While a drawing tool is chosen, up to 20,000 2D objects show in 3D, up from 5,000.`,
    "furniture",
  ),
  release(
    "2026-12-21T16:33:00Z",
    "work-like-vectorworks-keys",
    "Vectorworks' own keys",
    `With View › Work Like › Vectorworks on, the keys are Vectorworks': X for Selection and X twice to deselect, the number keys for the drawing tools, C for Zoom, the number pad for the standard views.
- U, I, O and P go round a tool's modes.
- AutoCAD, Revit, Rhino, SketchUp, Illustrator and Photoshop have more of their own keys, checked against each maker's list.
- In SketchUp, Illustrator, Photoshop and Vectorworks only the application's keys pick tools.
- The menus, the tools' tips and Help › Keyboard Shortcuts… show the keys of the layout you're in.`,
    "workspace",
  ),
  release(
    "2026-12-21T12:55:00Z",
    "report-files-get-there",
    "Files sent with a report get there",
    `A file sent with a report keeps going after its form closes, with a card at the foot of the window showing how far it has got.
- Rodeo asks before it closes while a file is still sending. A file that stops part way can be sent again from where it got to.
- Send file and Report a Bug work in the Mac app when you aren't signed in.
- When a file looks right, Rodeo asks for a copy so we can check every part of it comes in.`,
    "filecheck",
  ),
  release(
    "2026-12-21T12:50:00Z",
    "archicad-22-24",
    "Archicad 22, 23 and 24 projects",
    `Projects saved by Archicad 23 and 24 now open, with their walls, slabs, openings, beams, columns, objects and drafting.
- Archicad 22 projects open with their walls, slabs, openings, beams, objects and drafting. Some of their columns aren't read yet.
- A project saved by a trial copy of Archicad says so when it won't open: Archicad locks those to the computer that saved them.`,
    "building",
  ),
  release(
    "2026-12-21T12:46:00Z",
    "agents-chat-carries-on",
    "AI chats that carry on",
    `The Agents chat rides out a lost connection or a Rodeo update: it says Reconnecting… and goes on by itself.
- Each drawing's chat comes back after a reload, and a reply cut off part way offers Continue.
- Lawns the agent builds sit just under the floor, and flat faces seen from far off in 3D no longer flicker.`,
    "agent",
  ),
  release(
    "2026-12-21T12:45:00Z",
    "start-page-art",
    "A new Start page",
    `The Start page opens with a short animation: a plan is drawn, rises into a model and is rendered.
- Open file, New drawing and From template sit beside it.
- It has fewer words and links. Recent drawings, the free account and What's new are under it.`,
    "start",
  ),
  release(
    "2026-12-21T12:41:00Z",
    "vectorworks-2008-2010",
    "Vectorworks 2008 and 2010",
    `Files saved by Vectorworks 2008 open, with their 2D on its layers and classes.
- Export Vectorworks writes 2010 and 2008 too, so a drawing can go back to Vectorworks 2008 or newer.
- Deleting or renaming the None class is refused in drawings from a Vectorworks in another language.`,
    "filecheck",
  ),
  release(
    "2026-12-21T12:40:00Z",
    "rhino-texture-mapping",
    "Rhino textures sit where Rhino puts them",
    `An image laid on an object with its own texture mapping (Box, Cylinder, Sphere or Planar in Rhino's Properties) now lands in the same place as in Rhino.
- It stays put on an object that was moved, turned or scaled after its mapping was set.`,
    "sphere",
  ),
  release(
    "2026-12-21T12:30:00Z",
    "older-vectorworks",
    "Save for older Vectorworks, back to 2013",
    `Export Vectorworks now writes files for Vectorworks 2022, 2021, 2019, 2018, 2017, 2016 and 2013, as well as 2023 to 2026.
- A 2019 file opens in Vectorworks 2020, and a 2013 file in 2014 and 2015.
- The older the year, the more turns into plain lines and shapes or is left out: a note after the export says so.`,
    "filecheck",
  ),
  release(
    "2026-12-21T12:00:00Z",
    "sheets-classes-title-blocks",
    "Title blocks, project info and class overrides",
    `Sheets, classes and title blocks work more like you'd expect from Vectorworks.
- File > Project Info sets the project's name, client, date and address. Any text can be linked to project or sheet data in Object Info and follows when it changes.
- Title blocks stay editable: right-click one and choose Edit Title Block Layout, and every sheet's block follows.
- A sheet viewport can draw a class in its own fill, pen, line weight and opacity (Style beside the class in Object Info), on screen and in PDF and SVG.
- A selected viewport shows its crop, and its layer and class names have more room.
- Classes named with hyphens show as a tree. Right-click a class for Edit Class, or a sheet for Page Setup, and pick several to change them together.
- Line types in Vectorworks 2019 files come in, and Inter and your installed fonts are in the font lists.
- The first wall of a brick type now shows its brick texture like the rest.`,
    "sheet",
  ),
  release(
    "2026-12-20T12:07:00Z",
    "start-tab",
    "Start is a tab",
    `Rodeo's start screen is now a tab beside the drawings, not a card over the editor.
- The Start tab is first in the strip over the drawing. A click shows its page, a drawing's tab goes back, and every drawing stays open.
- Pick a layout under Work like the app you know and the editor changes round the page.
- The Start tab in Work Like AutoCAD works the same way.`,
    "start",
  ),
  release(
    "2026-12-20T12:06:00Z",
    "agents-chat-follows",
    "An AI chat that follows what you do",
    `The Agents chat knows what you have selected, shows over the drawing what the agent is doing, and moves the view smoothly.
- What you select shows as a chip in the message box and goes with your message, so "make this taller" works. The agent can ask you to select objects or click a place, and waits while you do.
- A line at the top of the drawing says what the agent is doing, with Stop, and what it did when it finishes. What it makes or changes is outlined for a moment.
- Objects an answer names are chips: point at one to see it in the drawing, press it to go there.
- Undo under a reply takes back everything that reply changed.
- Write your next message while the agent works: it is sent when the agent is done.
- The 3D view travels to standard views, Fit and cameras rather than jumping, and the agent can take you round a model.
- Full Height gives the chat its whole side of the window.`,
    "agent",
  ),
  release(
    "2026-12-20T12:05:00Z",
    "privacy-page",
    "A privacy page",
    `rodeo.build/privacy says in plain words what Rodeo keeps about you, who else sees it, and how to have it deleted.
- What stays in your browser, how visits are counted without cookies, and what an account, cloud drawings, the agents, cloud renders, Send a file, the forum and payments keep, and for how long.
- How to delete your account, and what stays after it, is at rodeo.build/privacy#delete.
- Open it from Help > Privacy…, or from the sign-in, Account, AI Credit and Rodeo Plus dialogs. In the apps it opens in your browser.
- Deleting an account now also clears its cloud renders' pictures from the server.`,
    "browser",
  ),
  release(
    "2026-12-20T12:03:00Z",
    "faster-site-gif-panorama",
    "Faster site models, timelapses and panoramas",
    `More of the editor now runs as compiled code, with the same results.
- Site models redraw nearly three times faster.
- Timelapse GIFs save about three times faster and use less memory.
- 360° panoramas unroll three times faster.
- Dimensions, Push/Pull, Solid Edit, scene transitions, magic sheets, DMX patch sums and the sun and moon studies run in compiled code.`,
    "speed",
  ),
  release(
    "2026-12-20T12:02:00Z",
    "more-room",
    "More room for the drawing",
    `Rodeo's own layout is tighter: the panels sit flush against the drawing and nothing floats over it.
- The layer and class controls moved up beside the drawing's tabs, and the tool's modes, the cursor position and snapping are one status bar along the bottom.
- Bars, panels, menus and dialogs share one set of sizes and spacing, on a phone too.
- The side panels drag down much narrower than before.
- Talk to Rodeo's first card and about 250 notes are shorter.`,
    "workspace",
  ),
  release(
    "2026-12-20T12:01:00Z",
    "classes-any-language",
    "Classes in drawings from any language",
    `Drawings saved by Vectorworks in Spanish, Japanese and other languages now take new classes, renamed and deleted classes and copied layers.
- DWG files with thousands of copies of the same 3D solid open, where before they ran out of memory.
- Photoshop files open and save faster.
- Fasteners, ConnectCAD schematics, curved walls, dormers and the shop cut list redraw in compiled code.`,
    "language",
  ),
  release(
    "2026-12-20T12:00:00Z",
    "rust-engine",
    "A faster engine under big drawings",
    `Much of Rodeo's drawing and file maths now runs as compiled code in your browser, with the same results to the last digit.
- Big drawings snap, trim and hover faster: a 10,000-object layer answers each mouse move in a fraction of the time.
- Large 3D scenes, terrain, surface booleans and hidden-line views build faster.
- Exports of big drawings to PDF, SVG and DXF are quicker.
- Opening files reads more of them in compiled code, so large files open sooner.`,
    "speed",
  ),
  release(
    "2026-12-19T12:02:00Z",
    "less-to-read",
    "Less to read",
    `Notes, messages and hints across Rodeo are shorter, and the ones that only explained are gone.
- Preferences, tool settings and the Agents panel show their controls without a paragraph under each.
- On a phone, Split puts the plan above the 3D view, and beside it when the phone is turned.
- A phone held on its side keeps the drawing clear: the palettes come as a drawer.`,
    "phone",
  ),
  release(
    "2026-12-19T12:01:00Z",
    "interface-in-your-language",
    "Nearly all of Rodeo in your language",
    `Tools, messages and pages added since November now read in each of Rodeo's languages, where they had stayed in English.
- About 4,100 texts are new in every language: the building objects, the studies, the converter's pages, what the importers say, and What's new itself.
- Change the language in Preferences, or at the foot of the start screen.`,
    "language",
  ),
  release(
    "2026-12-19T12:00:00Z",
    "tools-in-groups",
    "Tools in named groups, and menus that read at a glance",
    `The top bar and the menus are regrouped, so a tool or a command is easier to find.
- The top bar's tools are ten named groups: Select, Navigate, Draw, Text, Dimension, Modify, Building, Model, Site and Stage. Each drops its tools under headings, and none wait behind a scrolling row.
- More opens All Tools: every group, and a field that finds a tool by name.
- The long menus (View, Modify, Building, Window, and File's Import and Export) are laid out in columns under headings.
- AEC is now two menus, Building and Site, and scripts and plug-ins have one menu, Plug-ins.
- One View options menu in the top bar holds the standard views, the render modes and the view panes.
- Shortcuts are as they were, and a Work Like layout keeps its own menus and tools.`,
    "workspace",
  ),
  release(
    "2026-12-13T12:12:00Z",
    "plus-with-credit",
    "Rodeo Plus now comes with AI credit",
    `Rodeo Plus is now £8 a month or £80 a year, and £5 of AI and render credit comes with it every month.
- The credit is added on the day you join and on that day each month. It doesn't expire.
- Everything Plus already had stays: more room in the cloud, every version kept, no ad on the start screen.
- If you joined before today, your price stays as it was. To get the credit, switch plans from your account menu.`,
    "agent",
  ),
  release(
    "2026-12-13T12:11:00Z",
    "front-page-german",
    "The front page in German",
    `rodeo.build/de is the front page in German.
- Every section is in German, and each page's footer links to the other language.`,
    "language",
  ),
  release(
    "2026-12-13T12:10:00Z",
    "send-a-file",
    "Send a file: a link anyone can open",
    `Send a drawing or a model to someone who doesn't have the program it was made in.
- Drop the file at rodeo.build/send and you get a link. Nobody needs an account.
- Whoever opens the link sees the file's picture, name and size, and can open it in Rodeo or download the original.
- "Open as" opens it laid out like the program they know: Archicad, AutoCAD, Revit, Rhino, SketchUp, Vectorworks and the rest.
- A guest's link lasts 7 days and takes files up to 100 MB. With a free account it's 30 days and 250 MB. Rodeo Plus keeps links a year, takes bigger files, and adds a password, a list of when the link was opened, and your own logo on the page.
- PDFs and SVGs aren't sent this way.`,
    "cloud",
  ),
  release(
    "2026-12-13T12:03:00Z",
    "dormers-open-joins-forgiving",
    "Dormers open the roof, walls join wherever they land, drag by the label",
    `Finishing the house tools.
- A dormer is built of walls, with its window an opening through the front one and its roof overhanging, and the main roof is cut open beneath it.
- A curved wall joins another wall when its end lands anywhere on it, not only at a snap, and a curved wall can end against the side of another curved wall.
- The Door and Window tools show where the door will stand on a curved wall before you click.
- Drag a door, window, stair, column, slab or roof by its label and it moves. A quick click and drag on a label used to open its text or its settings.`,
    "building",
  ),
  release(
    "2026-12-13T12:02:00Z",
    "curved-walls-join-dormers",
    "Curved walls take doors and join, roofs get dormers and a pitch per side",
    `More for drawing a house.
- The Door and Window tools set a door or window in a curved wall: click the wall and it stands there, turned to the wall, with its opening cut and its number and schedule entry. Drag it along the wall and the opening follows.
- Curved walls join the walls they meet, as you draw: a corner or a tee with a straight wall, a straight wall ending on a curved one, and two curved walls end to end.
- Roofs: Pitches gives a side its own pitch, and Dormers adds gable or shed dormers, each with a window, on any slope.
- Stairs: on L and U stairs and stairs with a landing, the handrails end at newels, the landing is guarded all round, and a U stair's two flights run side by side from the landing's edge.
- Desktop app 0.3.3 has all of this.`,
    "building",
  ),
  release(
    "2026-12-13T12:01:00Z",
    "viewport-crop-design-layer",
    "Edit a viewport's crop and design layer, picture fills, Vectorworks 2010 pages",
    `More from your reports.
- Right-click a sheet viewport for Edit Crop and Edit Design Layer, beside Edit Annotations. Edit Crop opens the crop over what the viewport shows: draw or reshape one closed shape and leave, and the viewport is cropped to it. Edit Design Layer takes you to the layer the viewport shows, with the viewport's layers and classes showing, and Return to Viewport brings you back.
- The Clip tool crops a viewport: with Inclusion, a rectangle keeps the part of the viewport inside it.
- Picture fills (plaster, timber, stone) draw their picture, repeated at its size and turned or mirrored as Vectorworks has it, where they were one flat colour.
- Vectorworks 2010 drawings open as their page: layers at different scales sit where Vectorworks lays them out, so a plan and its title block are side by side. Dashed line styles and each text's font come in. Click a layer to work on it.
- Files from Vectorworks 2009, 2011 and 2012 open when they are laid out as 2010's are, and otherwise say what differs.
- Converting a 3D model (Rhino, SketchUp and others) to PDF or SVG draws the model from above. A model with a curve or a label among its objects came out as that curve alone.
- Desktop app 0.3.2 is out with all of this, and with layers reordering by dragging on Windows. It updates from inside the app.`,
    "sheet",
  ),
  release(
    "2026-12-13T12:00:00Z",
    "feedback-open-arcs-2010",
    "Open works again in Chrome, arcs at their size, Vectorworks 2010",
    `Fixes from your reports.
- File › Open works again in Chrome and Edge: for a few days it failed with "Could not open the file".
- Arcs from Vectorworks files come in at their true radius. A quarter arc came in at half its size and a half circle as half an oval, so arches and door swings sat in the wrong place.
- Vectorworks 2010 files open: their 2D with its colours and line weights. Dashed lines come in solid, and arrowheads and dimensions aren't read yet.
- Shapes filled with a picture (plaster, timber, stone) are drawn in the picture's colour, where some came in solid black.
- With several objects selected, Object Info shows their total area, perimeter and length.
- A SketchUp model painted on the inside of its faces comes in with its outside colour, not the inside one.
- Vectorworks to DXF: a drawing whose design layers are hidden and shown through sheets no longer comes out empty, and the converter's previews show its plans.
- SketchUp export no longer fails on a very large swept or extruded object.
- Save As with a name that has no extension asks which format to save in.
- Layers, palette colours and rack columns reorder by dragging in the Windows desktop app too (from its next version).
- Taps from assistive and automation tools on iPhone no longer raise an error.`,
    "filecheck",
  ),
  release(
    "2026-12-08T13:00:00Z",
    "solids-any-size",
    "Solid cuts of any size, faster",
    `Add Solids, Subtract Solids, Intersect Solids and the tools that cut solids now run on WebAssembly built from Rust: 4 to 6 times faster, in a third of the memory, and with no limit on triangles (it was 300,000).
- A wall of a million triangles joins a beam through it with Add Solids in about ten seconds. Before, Add Solids on meshes this big could freeze for minutes while it checked they were closed.`,
    "solids",
  ),
  release(
    "2026-12-08T12:30:00Z",
    "format-packages-npm",
    "Rodeo's file formats, for any program",
    `The readers and writers behind every file Rodeo opens and saves are packages any program can use: on npm as @rodeo.build/<name>, under MIT or Apache-2.0.
- Archicad objects drawn by their GDL scripts show their whole shape again: cut planes, sweeps and some other script commands went missing in an earlier update today.`,
    "code",
  ),
  release(
    "2026-12-08T12:00:00Z",
    "more-formats-open",
    "Many more kinds of file open",
    `Rodeo now opens MicroStation, SVG, HPGL plot files, DWF and DWFx sheets, Navisworks models, Maya scenes, 3ds Max scenes, Tekla models, LAS and E57 point clouds, VRML and X3D, AMF, LandXML, CityGML, gbXML, GeoJSON and KML files, AutoCAD drawings back to AutoCAD 2.10 (1985), and reads much more of the formats it already knew.
- MicroStation DGN files open and import with their lines, shapes, arcs and text: V7 files, and V8 files (MicroStation 2004 on, V8i and CONNECT) with their named levels.
- AutoCAD Release 9, 10, 11 and 12 DWG files open, as well as R13 to 2018, with their closed polylines and aligned dimensions' points; binary DXF files open too, and DXF and DWG text keeps its TrueType font. Things drawn on a tilted plane sit where AutoCAD shows them in plan.
- Rays, construction lines, multilines, tolerance frames and custom objects' proxy graphics (with their own colours, layers, line types and text) come in from DXF and DWG; a DXF's images come in as pictures, cropped to their clips, when dropped with their picture files, and wipeouts and clipped images sit where AutoCAD shows them.
- SVG drawings open and import (File › Import › Import SVG…) as lines, shapes, fills and text, each Inkscape or Illustrator layer a class.
- HP-GL and HP-GL/2 plot files (.plt, .hpgl) open and import with each pen a class.
- Autodesk DWF and DWFx sheet sets open and import (File › Import › Import DWF…), each sheet a sheet layer with its lines, fills, text and colours.
- Navisworks .nwc and .nwd models open and import (File › Import › Import Navisworks…) with their model tree, colours and properties.
- Maya scenes (.ma and .mb) open and import (File › Import › Import Maya…): polygon meshes placed by their transforms and instances, in their shading colours, with Maya's primitives made from their settings.
- JT 8, 9.5 and 10 models open and import (File › Import › Import JT…) as their assembly, placed, named and coloured.
- 3ds Max scenes (.max) open and import (File › Import › Import 3ds Max…): Editable Poly and Editable Mesh objects and standard primitives placed where they sit in the scene, and lines and text as 2D curves.
- Tekla Structures 2020 models (.db1) open and import (File › Import › Import Tekla…) as their steel members, with exact standard sections, their end offsets and their contour plates.
- The 3D model inside a PDF, and U3D files, import (File › Import › Import 3D PDF or U3D…) as coloured meshes.
- Cinema 4D scenes (.c4d) open and import (File › Import › Import Cinema 4D…): polygon objects and the standard primitives, R12 to 2026.
- More Cinema 4D scenes open whole (the reader now steps over many more kinds of data), and an object whose texture tag names a standard material takes its colour.
- 3D Tiles (.b3dm, .i3dm, .pnts, .cmpt, and tilesets) import (File › Import › Import 3D Tiles…), placed by their tileset and stood up where they are on the globe.
- OpenCascade BREP shapes (.brep, and FreeCAD's .brp) open and import (File › Import › Import OpenCascade BREP…), meshed as STEP files are.
- Esri scene layer packages (.slpk) open and import (File › Import › Import Scene Layer Package…): 3D object layers and integrated meshes from ArcGIS, moved to the origin or stood up where they are.
- Alembic archives (.abc) open and import (File › Import › Import Alembic…): polygon meshes and subdivision cages at their first frame, placed by their transforms.
- LightWave objects (.lwo) open and import (File › Import › Import LightWave…) with their layers, surface colours and UV-mapped pictures.
- AC3D (.ac), DirectX (.x), MilkShape 3D (.ms3d) and OFF (.off) models open and import, with their materials' colours and textures; MagicaVoxel models (.vox) come in as coloured voxel meshes, placed as in their scene.
- Houdini geometry (.geo, .bgeo) opens and imports (File › Import › Import Houdini…): polygons and polygon soups by material or group with their colours, packed geometry placed by its transform, curves as 3D polylines and particles as 3D loci on their point group's class, from Houdini 13 on.
- AVEVA plant models (.rvm, from PDMS, E3D and Review) open and import (File › Import › Import AVEVA RVM…): groups by name, every primitive kind and facet group in its material colour.
- BCF issue files (.bcf, .bcfzip; 2.0, 2.1 and 3.0) import (File › Import › Import BCF…): each issue's view becomes a saved view that opens where it was raised on the IFC model, and the issues and their comments are listed in a worksheet.
- AutoCAD 1.4 drawings (1983) open: lines, points, circles, arcs, traces, solids, text and block inserts.
- IFC spaces list their second-level space boundaries apart from the first level, IFC4's first-level boundaries are no longer missed, and boundaries drawn as face sets are measured too.
- An imported IFC model keeps each element's GlobalId and class (in Object Info), and exporting it as IFC writes each element back with its own id and class, not the whole model as one object.
- STEP AP242 tolerances and dimensions show in Object Info a line each: a tolerance read like a feature control frame (kind, value in millimetres, modifiers such as Ⓜ, datums), a dimension with its value and ± limits; the filled text of drawn PMI comes in with its lines.
- Targa (.tga) pictures picked with an OBJ, Collada, DirectX, AC3D, MilkShape, LightWave, PLY or VRML model now show as its textures, and a .dae picked with its pictures takes them.
- Sweet Home 3D homes (.sh3d) open and import (File › Import › Import Sweet Home 3D…) with their walls, floors, ceilings, furniture, doors, windows and lights, each level at its height; doors and windows cut through their walls.
- Collada morphs come in as their blended shape, where before they drew nothing.
- LAS and E57 laser scans import as points, a class per LAS classification, in the unit their coordinate system gives.
- VRML and X3D scenes, AMF 3D printing files, LandXML surveys and roads, CityGML city models and gbXML energy models import as 3D models. A survey or city model far from 0 is moved to the origin, and the message says from where.
- GeoJSON, KML and KMZ placemarks import as GIS data through Import Shapefile…, or by dropping them on the window.
- FBX 6.1 files open, and FBX models bring their embedded textures, see-through materials, hidden objects and NURBS surfaces; USDZ packages bring their textures and see-through materials, and USD files their selected variants, first animation frame and references inside the package.
- glTF models come in with their morph targets' shapes, and meshopt-compressed normals and rotations; a glTF's cameras become saved views.
- DXF and DWG polylines that taper come in as filled shapes, and multiline text that changes colour or size part way comes in run by run.
- Korean DXF text in the Johab code page comes in as written, symbols and hanja included, and DXF text with colour or size changes keeps AutoCAD's line spacing.
- STEP and IGES colours come in as the file gives them; they came in darker before.
- Export Collada keeps textures, and Collada 1.5.0 files from Khronos' test suite open.
- IFC elements show their materials, wall and slab layers and classification codes in Object Info, and IFC 2x files open.
- IGES files come in at their own size even when OpenCascade misreads the unit, and IGES 4.0 files open.
- FBX curves and lines come in, and Maya models that don't inherit their parent's scale sit where Maya puts them.
- SVG pictures come in, embedded or picked with the file; exported SVGs keep gradients, fonts and their size in millimetres.
- Export OBJ keeps textures: a textured model downloads as a zip of the .obj, its .mtl and pictures.
- OBJ curves come in as lines.
- Rhino's solid hatches come in filled, holes and all.
- Allplan drawing files bring their 2D arcs and texts, the texts at their own size and alignment.
- DXF named views become saved views and DXF drawings keep AutoCAD's draw order; DWG wipeouts hide what is under them, DXF custom objects come in as their proxy graphics, wide polylines come in as filled bands, and Release 9 to 12 text keeps its text style.
- Vectorworks sweeps with a start angle or a pitch show in 3D, the pitched ones as helixes, and a part sweep turns the way Vectorworks turns it.
- PDF import reads text in OpenType and named CFF fonts, converts CMYK colours through the file's ICC profile, fills shapes a gradient is clipped to, and opens files whose page list is broken.
- 3DS files bring Targa pictures, their textures' tiling and offset, and their cameras as saved views.
- Blender files bring packed textures on their UV maps, see-through materials, shape keys at their current values, and Bézier and poly curves.
- Extrudes and solids from Vectorworks files have every face turned outward, so they export to STL, glTF and other mesh formats as whole solids (a stair's or column's faces came out partly inside out).
- DWG named views become saved views, DWG drawings keep AutoCAD's draw order, and Release 9 to 12 dimensions come in drawn.
- DXF and DWG lines, circles and polylines with a thickness stand up in 3D, and a DXF's groups, lights and extended data come in as groups, lights and data records. DXF transparency and SVG opacity come in as the objects' opacity.
- Rhino files bring their lights and their dashed linetypes, and dashed lines from DXF, DWG, Rhino and PDF files keep their dashes in a new drawing too.
- IFC property ranges, lists, enumerations and tables come in as text, a type's property sets merge with the element's own, and an element with no 3D body is counted in what was left out; IFC export writes faces with holes as one polygon and net wall areas and volumes.
- DWG objects keep their transparency, Release 9 to 12 inserts bring their attribute values and turned text in those drawings comes in turned, and R13 to 2000 drawings draw in AutoCAD's order.
- PDF text in Japanese fonts keeps its characters, and CMYK colours match the PDF's own colour profile more closely.
- Metafiles bring their pictures, dashed lines, hatch brushes, gradients and clipping, and their text in its own font, bold and italic. Older .wmf metafiles import too, and so do files written only in EMF+; Export Metafile keeps PNG pictures.
- Rhino patterned hatches come in with their pattern's lines, and Rhino curves keep their plot weights.
- Blender files bring their NURBS curves as Blender draws them, their lamps as lights, and shape keys weighted by their vertex groups; Opaque materials stay solid.
- glTF, Collada, FBX, 3DS and USD models bring their lights: point lights, spots and directional lights where the model has them, in their colour.
- glTF textures with see-through pixels, such as leaves and fences, are cut out by them, in the 3D view and in the saved file.
- Encrypted PDFs that open without a password, such as files locked against printing or copying, now import, with their inline pictures.
- IFC export writes types for walls, slabs, doors, windows, columns and beams, and quantities for slabs, columns, beams, doors and windows, so BIM tools list and measure them.
- Rhino files keep their draw order and print colours, and their objects' user text shows in Object Info.
- DXF and DWG layouts come in as sheets, with their title blocks and their viewports onto the model at their scale.
- IFC grids come in on their own class with their labels at both ends, and IFC annotations bring their texts and filled areas, each on a class named for its type; space boundaries and wall connections show in Object Info.
- Export Worksheet keeps codes such as 007 as text in Excel, DIF and SYLK files, where before the leading zero was dropped, and a damaged .rodeo file is refused with the name of the part that is damaged.
- Import Worksheet brings an Excel workbook's merged cells and several sheets at once, marks hidden sheets, and reads UTF-16 text files and SYLK bold, alignment and widths; Export Worksheet writes bold, alignment and merged cells to Excel.
- FBX textures keep their placement (moved, turned and scaled as the file says), skinned FBX meshes come in at their bind pose, and Export Collada writes names every Collada reader takes, keeping the drawing's own names for Rodeo.
- Blender files bring their cameras as saved views, their hidden objects on a class of their own, objects' custom properties in Object Info, loose edges as lines and colour attributes as face colours.
- DWG files bring their groups, the extended data programs attach to objects (shown in Object Info as DXF's is), their lights and sun, and their pictures when you drop the DWG together with the picture file.
- STEP AP242 files of triangulated parts open, where before they were refused; their dimensions and tolerances come in as lines on a PMI class, a group for each view, and a part's validation properties and tolerances show in Object Info.
- SVG files show only what lies inside a symbol's or a nested drawing's frame, read sizes in em and ex from their text size, style rules by attribute, paint-order and transform-origin; Export SVG writes a picture used several times once; and Convert Files keeps the PNG and JPEG pictures of SVG, DXF and DWG files.
- glTF files bring their lines and points, vertex colours as face colours, older specular-glossiness materials' colours and pictures, and each part's node extras and material values in Object Info.
- VRML and X3D files bring their line and point sets, prototypes, textures and Inline scenes (pick or drop the files with the scene), and VRML 1.0 scenes keep their clockwise faces the right way out.
- IGES files bring their own lines, arcs, splines, points and notes beside their solids, each on a class for its level, and a file of curves alone opens, where before it was refused.
- Compressed LAZ and COPC point clouds open, as LAS files do.
- Shapefiles bring MultiPatch 3D surfaces as meshes, read heights, measures, Visual FoxPro fields and memo files, and keep going past a damaged record; Export Shapefile writes eastings and northings with a .prj for a drawing placed in UTM or Web Mercator.
- USD files bring their curves as lines, points as points, PointInstancers as symbols placed at every instance, capsules and planes, and a material's roughness, metallic and other inputs in Object Info.
- DXF and DWG custom objects bring the filled areas, 3D faces and Unicode texts of their proxy graphics; DXF PDF underlays come in as their outlines, live sections as a line on a Section class, and MicroStation V8 sheets open at their own size, where some failed before.
- Allplan drawings take their colours from the project's animation.cfg when you pick or drop it with the drawing.
- Export EPSF writes pictures and a preview layout programs show, and keeps see-through colours on printers that can draw them.
- Opening a Photoshop document brings its shape layers as filled and stroked polygons and its fill layers as solid or gradient rectangles, cuts layers to their vector masks, says which layers have effects, and reads text layers' font and size, guides and slices.
- 3D solids in DWG and DXF files bring their lofted, swept and blended faces, and edges along intersection curves, where those faces were left out before.
- PDF export writes text in every European language, Greek, Cyrillic, Japanese, Korean and Chinese, the euro sign, dashes and curly quotes, arrows, maths signs, ※, circled numbers and ㎡, where before they came out as question marks.
- PDF import brings stencil pictures in their colour, form fields' values, and simplified Chinese text.
- PDF gradients (axial, radial and function-based shadings) come in as gradients, in bands too fine to see, where before each was one colour, and every PDF colour comes in exactly instead of as the nearest colour in the palette.
- AutoCAD Release 13 and 14 drawings (DWG) draw their dashed and dotted lines at the drawing's own line type scale, where before they drew at 1.
- PDF mesh gradients (the triangles and curved patches Illustrator and other programs write) come in as gradients instead of one colour, and spot colours come in as the colour the file gives them, in fills, gradients and pictures, where before a full spot ink came in black.
- CAD parts from Alibre Design (.AD_PRT, .AD_SMP), IronCAD (.ics, with each part of a scene in place), CATIA V5 (.CATPart), Solid Edge (.par, .psm), eDrawings (.eprt) and Creo View (.pvz) open and import as SolidWorks and Inventor parts do, and more SolidWorks parts open whole.
- Solid Edge 2026 parts open: their solid is meshed by Rodeo's own Parasolid reader where the CAD part reader finds none.
- MicroStation V8 meshes come in as 3D surfaces, and blank texts in a DGN file are no longer counted as left out.
- ACIS files (.sat and .sab) open on their own, each body meshed and coloured as the file colours it: File > Import > Import ACIS…, File > Open or a drop.
- EMF+ metafiles (from Office and GDI+ programs) bring their text, curves, PNG and JPEG pictures, clips and region clips, arrowheads and other custom line ends, gradient brushes in bands or layers, and metafiles placed inside them; a metafile whose plain records draw nothing is drawn from its EMF+ records. Export EMF writes JPEG pictures and turned pictures.
- IFC files bring their textures, and Export IFC 4 and 4.3 writes them; a space's boundaries in Object Info are counted by kind with their areas, and a file of types placed nowhere shows each type.
- AutoCAD 2.10, 2.5 and 2.6 DWG files from the 1980s open, as Release 9 to 12 ones do.
- LandXML alignments draw their spirals as true clothoids and their curves from tangents, profiles come in as 3D lines along their alignments, and pipe networks as pipes between structures.
- CityJSON city models (1.0, 1.1 and 2.0, and CityJSONSeq) open, with each object's attributes in Object Info. CityGML windows and doors are cut from their walls, and each CityGML building's attributes show in Object Info too.
- Gradient fills in SVG files and gradient hatches in DXF and DWG files come in as gradients, where before they came in one colour, and a new drawing takes gradient fills laid where you want them.
- PDF gradients that run in a straight line, or spread round from a centre, come in as one shape with a gradient fill you can edit, where before they came in as many bands of solid colour.
- See-through lines, fills, gradients, text and pictures in a PDF come in see-through, where before they came in solid.
- A SketchUp model placed with Add Location opens placed on the Earth, with its north, as Georeferencing keeps it.
- MicroStation V7 files bring their saved views, with their names.
- Attribute definitions drawn outside a block in DWG and DXF files show their tag, as AutoCAD shows them, in every DWG from AutoCAD 2.10 to 2018.
- Export DXF writes symbols as AutoCAD blocks, with each placed copy an insert of its block, in every version from Release 12 to 2018.
- IFC export gives a wall with a style of several layers one material layer for each, in order and in place across the wall, as Vectorworks' own IFC does; flat slabs keep their layers too.
- Multilines in DWG and DXF files are drawn from their multiline style: each line in its own colour and line type, with the style's fill, joints and end caps.
- MicroStation V7 B-spline curves are drawn as their curves, open and closed, plain and rational, where before only their control points were.
- MicroStation V7 shared cells are drawn wherever the file places them, B-spline surfaces come in as 3D surfaces, and 3D solids show their outlines, where before all three were left out.
- PDF, DWF and DGN underlays in DWG files come in as their clip outline and name their file, as DXF files' do, and DXF files' DWF and DGN underlays do too.
- PDF pictures in CMYK, including CMYK JPEGs, in Lab colours and at 16 bits come in, where before they were left out, and pictures and soft masks whose Decode array inverts them come in the right way round.
- Ovals drawn with Vectorworks' Oval tool show in plan, on their own and inside symbols and plug-in objects such as plants, and move, turn and mirror as rectangles do; the shapes of a symbol placed inside another symbol keep their own fill.
- Vectorworks text with a fill shows its fill behind it, and Vectorworks dimensions show the slash ticks at their ends, where before both were missing.
- Progressive JPEG pictures, common in photos from phones and the web, are written into Export Metafile and come in from PDFs that need them decoded (CMYK, inverted or colour-keyed ones), where before they were left out.
- Export DXF writes Vectorworks linear dimensions as AutoCAD dimensions, which AutoCAD can edit and re-measure, in every version from Release 12 to 2018, and angular, radius and diameter dimensions too.
- IFC exports with doors and windows pass IFC's own rules in 2x3, 4 and 4.3, as ifcopenshell's validator checks them, and faces in several pieces with holes go out as polygons with voids instead of triangles.
- Blender NURBS surfaces come in as meshes, as Blender draws them, where before they were left out.
- Blender curves with a round bevel come in as their tubes, with an extrusion or a half, front or back fill as Blender shapes them, extruded curves as their sheets and filled flat curves as faces with their holes, bevelled or not, and hair curves come in as 3D lines, where before all were left out.
- Every kind of dimension in AutoCAD 2.6 to Release 11 DWG files is drawn (rotated, aligned, angular, diameter and radius), where before only aligned ones were, and their degree and diameter signs show as ° and Ø.
- AutoCAD 2018 multi-line attributes come in with their tag, prompt and full text.
- Rhino SubDs and meshes with a spherical texture mapping set on them show their texture laid as Rhino lays it, where before they came in in their material's colour.
- Revit projects bring their grids, each a line with its name in a Grids class, when every grid of the file can be read: all 16 of the 2024 structural sample's.
- Revit 2016 to 2027 projects bring their levels as storeys at their heights, read from Revit's own records where the reader gave none.
- Vectorworks NURBS curves show in plan, where before they showed only in 3D, and roofs no longer show the four edge lines under them that Vectorworks doesn't draw.
- AutoCAD splines are drawn to within a ten-thousandth of their size, more points where they bend and fewer where they run straight, where before a long spline could stray up to a few thousandths of its size between its points.
- Lines and polylines in Archicad 26 projects show where they are drawn, where before they came in as points at the origin or were left out.
- A Vectorworks slab, slab style or site model no longer shows its outline twice: the path it is drawn along is kept for reshaping and left out of the drawing, as Vectorworks leaves it out.
- A Vectorworks space shows its outline once, as Vectorworks draws it, where before its kept boundaries were drawn over it.
- A Vectorworks text with a fill keeps its background in PDF, SVG and DXF exports, as it already showed on screen.
- Archicad terrains with curved edges come in whole: their arcs follow Archicad's own outline, where before a round terrain drew nothing and others were cut short along their chords.
- PDF pictures that were left out before come in: inline JPEGs after a line break, pictures whose colour table is in CMYK or Lab or stored as a stream, and pictures with a gray JPEG mask.
- DWG layers set to be see-through draw their objects see-through, as DXF layers already did, and the extra data programs keep on DXF and DWG layers, text styles, line types and other table entries is read.
- Archicad terrain meshes come in with the heights of their edge points and Archicad's own triangles, so a sloping site comes in as Archicad shapes it, with no cliffs to its base level along its edges.
- IGES files of arcs or ellipses come in at their own size (OpenCascade read them 25.4 times too large), and IGES solids come in on a class for their level.
- STEP files with tolerances tied to a solid's faces, which would not open before, now open, and big STEP files read in parts keep all their PMI lines and surfaces.
- STEP parts come in on a class for each of the file's layers, the parts of an assembly each on its own layer and inch files' on theirs too, and zipped or gzipped STEP files (.stpz) open.
- STEP tolerances, dimensions and layers land on the right part in more assemblies, rounded parts included: each mesh is matched to its solid by the solid's own corners, not only by its middle.
- Export IFC gives walls and slabs a material layer as thick as they are, walls their lengths, areas and volumes, and IFC 4 files whole flat faces instead of triangles.
- Export IFC gives slabs drawn with Vectorworks' Slab tool their layers and their style's name, as Vectorworks' own IFC export does, where before they had no material layers.
- Archicad projects bring each element's classification into Object Info.
- Big Revit projects whose levels are read from the file open faster: the levels of a 34 MB project took 27 seconds and now take 4.
- Revit walls come in with the openings cut in them in Revit, such as an opening with no door, and the note counts the doors in walls that come in as meshes, which have no hole cut.
- DWG and DXF surfaces (planar, extruded, lofted, revolved and swept) come in as meshes, as 3D solids do, smooth lofted faces included.
- SVG clip paths of any shape cut what they clip (circles, paths, several shapes, even-odd holes, and clip paths sized to the object), where only rectangles did before.
- SVG stars and other shapes that cross themselves with an even-odd fill come in with their middle open, and a clip path on the SVG itself cuts the whole drawing.
- SVG and EMF clip paths shaped like a star with an even-odd rule cut with their middle open, and a shape that crosses itself thousands of times is no longer drawn filled.
- Export DXF writes the dimensions inside a symbol as AutoCAD dimensions in its block, where they were lines and text.
- 3MF beam lattices are clipped by their clipping mesh, as the format asks: struts and balls are cut at its surface and each cut closed with no gap along it, short beams under the lattice's minimum length are left out, and a lattice set to put balls at every beam end gets them.
- IFC-XML (.ifcxml) and IFC-JSON (.ifcjson) files open and import, where IFC-XML was refused before: buildingSMART's, GeometryGym's and the ifcJSON converters' layouts are read.
- STEP AP242 fits read as a drawing writes them (G6), and a validation property given on a drawn callout goes on the part its tolerance or dimension is on.
- Each STEP AP242 saved view shows only its own PMI: every annotation comes in on a class for the views that show it, and opening a view hides the others.
- Symbols made only of meshes, such as SketchUp components, glTF meshes placed many times and Rhino blocks, now draw in Top/Plan at each place they are placed, from above as a mesh does.
- SketchUp texts inside components come in, at each place the component is placed, where they were left out.
- Converting a DXF or DWG draws its turned, cut, mirrored and shape-clipped pictures as the editor does, where it drew their outlines.
- The command line finds a DXF's, DWG's or SVG's pictures in the drawing's folder, by name, and names those it can't find.
- JPEG pictures in metafiles, PDFs and converted drawings decode with smooth colour, as browsers show them, and converted turned or shape-clipped pictures have smooth edges.
- Revit 2010 to 2012 projects open, with their levels and walls, and Revit families from before 2012 show their details where some were refused.
- Scanned PDF pages in fax format (CCITT Group 3 and 4) come in as pictures, where they were left out.
- DXF and DWG pictures clipped in inside mode show outside their boundary, and faded pictures come in see-through by their fade.
- IFC files whose header names a draft of IFC 4 (IFC4RC4) open as IFC 4, where they were refused, and other IFC schemas Rodeo can't read are named when refused.
- Converting a PDF, EMF or WMF page brings its pictures, where they were left out, and its exact colours, dashed lines, bold and italic texts and see-through objects, as the editor places them.
- JPEG 2000 pictures in PDFs come in, where they were left out: plain codestreams and JP2 files, with their own transparency and palettes.
- A Rhino file whose objects name their own line types no longer stops partway with an internal error, and SketchUp models that nest one component in itself many levels deep open in seconds, where they failed after a minute.
- Rhino curves that rise off the ground plane come in with their own dashes, colour and weight, where they were solid lines in their layer's pen.
- Converting a Rhino file keeps its curves' dashes and plot weights and its solid hatches' fill colours, as the editor places them.
- IFC export of a Vectorworks drawing writes each plug-in object as the IFC class Vectorworks gave it (furniture, fasteners, fixtures, members, stairs, railings, footings and the rest, where many were proxies) with Vectorworks' own GlobalId, and doors and windows carry their tag and overall size.
- JBIG2 scans in PDFs come in, where they were left out, pixel for pixel as other PDF readers draw them; a scan with a part Rodeo can't decode yet comes in without it, and the summary says so.
- Archicad 21 projects open with their stories, layers, walls, slabs, columns, doors and furniture, where they opened empty.
- Hatched walls, slabs and sections keep their hatch lines in DXF, SVG and PDF exports, each line family in its own colour, where they came out as an outline or a flat colour; gradients export to DXF (2004 on) and PDF as gradients.
- IFC export writes a roof as its faces, each a roof slab under the roof, rectangular and polar grid objects as IFC grids that BIM tools show, and parking spaces as spaces; a layer on its own on a story becomes a storey named after the story, and a wall or slab names its style.
- Archicad projects bring the property values set on each element (fire ratings, load-bearing, descriptions and the like), shown in Object Info as Archicad Properties.
- Archicad lines, arcs, polylines and fill outlines come in dashed in their Archicad line types, in plan, sections and layouts, where they were all solid.
- Archicad lines drawn in a symbol line type (insulation, zigzags, revision clouds, drainage mats) come in with their symbols along them, where only the line parts between the symbols came in.
- Archicad 21 projects bring each object's own settings, so furniture, cabinets and fittings come in at their sizes with their own plan symbols, where some took default sizes.
- Archicad drawings stack as Archicad shows them, by each element's display order, so lines drawn over a filled area are on top of it, where every fill was drawn over the lines.
- Sweet Home 3D doors and windows in curved walls cut their holes, where the wall stood whole, and a door with a shaped cut-out (an arch) cuts its own outline, where it cut a box or nothing.
- DXF export writes each symbol's 3D parts once, as an AutoCAD block placed by an insert at each copy (turned, tilted, scaled or mirrored as it is), where every copy's 3D was written out in full; AutoCAD DWG blocks placed above or below the ground come in at their height, where they came in at zero.
- A symbol tilted in 3D and then moved, turned or mirrored in plan keeps its shape, where its tilt was left behind and it came out skewed.
- Revit walls drawn as solid shapes have holes for their doors and windows, at the size of the opening Revit cuts, where the doors stood inside a solid wall.
- Rhino export gives each object a render material, with see-through glass and textures inside the file, and writes views saved in 3D as named views, where Rhino's Rendered view showed plain colours and the views were left out.
- DXF export (AutoCAD 2007 and newer) writes lights as AutoCAD lights, point, spot and distant, with their colour, brightness and cone, where every light was left out without a word; older versions say how many they left out.
- PDF text in Type 3 fonts (bitmap fonts, and letters drawn as shapes) comes in drawn as the page shows it, where it was missing or came in as plain text.
- A DXF's AutoCAD 2018 multi-line block attributes are drawn with their text, as from a DWG, and each attribute keeps its own extended data rather than its block's.
- DXF and DWG block attributes keep their tag and block name: each attribute's text carries an Attribute record, so a title block's fields can be found by name.
- An IFC model brought in and written back has each door, window and piece of furniture once, where one of several colours was written once per colour under new ids.
- PDF export sets simplified Chinese text in a Chinese font, so characters such as 厅 and 这 that Japanese fonts lack are drawn, and a Chinese plan's labels share one font.
- Revit 2016 and 2017 projects bring in more of their levels, so roof and parapet beams sit on their own storey rather than the floor below.
- Archicad 25 and 26 projects whose walls carry an extra block of settings bring in all their walls, where most of them were left out.
- MicroStation V7 saved views keep the levels they hide, and a drawing whose views draw by level symbology takes each level's colour, weight or line style.
- An IFC model brought in and written back keeps its roofs, stairs, ramps and curtain walls as wholes with their slabs, flights and panels under them, where they were left out and the parts stood alone, and a stair's flights stay flights.
- Sweet Home 3D furniture made from 3DS models stands the right way up, where it lay on its back, and a door or window with no cut-out shape cuts its wall to the outline of its model's front, as Sweet Home 3D does.
- Archicad floors brought in are open through their holes and the openings cut in them, stair openings and shafts, where they came in solid; an extruded shape with holes made by Clip Surface no longer shows a line across its top in 3D.
- PDF export writes each layer as a PDF layer, so you can turn layers on and off in Acrobat or any PDF reader, a sheet's viewports included.
- An IFC model brought in and written back keeps its rooms as IFC spaces, with their long names, inside or outside and floor heights, where they became plain elements, and an IFC 2x3 roof, stair or ramp keeps its shape type.
- Sweet Home 3D furniture built from Collada and 3DS models takes the colours and textures set on its materials too, as OBJ models already did.
- PDF export keeps a PNG picture's transparent colour see-through, where it drew it solid, and EPS export, EMF export and the converter's turned pictures take interlaced PNGs, which they left out.
- An IFC model brought in and written back out keeps each element's predefined type (a door's GATE, a slab's ROOF, a pipe's RIGIDSEGMENT), object type, description and tag, where they were dropped, and its name without the drawing's numbers.
- Sweet Home 3D furniture shows the colours and textures set on its materials (a sofa's cushions, a table's legs), and staircases cut their opening in the floors and ceilings they pass through.
- PDF export writes interlaced PNG pictures, where they were left out, and says how many pictures it left out and why.
- MiniCAD 7 drawings bring their arcs, polylines and rounded corners, and the texts that were left out because of the bytes before their words.
- IFC elements are drawn from their body alone, where a window's clearance and bounding boxes were drawn round it; IFC export writes furniture, pipes, ducts, fittings, terminals, pumps and valves brought in from an IFC as their own classes, where they became building element proxies.
- Archicad openings in flat roofs (a skylight's shaft) and in straight walls built from a profile are cut through them, where the roof or wall stood whole.
- 3D faces and solids in DWG and DXF files that carry an AutoCAD material are filled in the material's colour and are as see-through as it sets, with their edges in their own colour.
- MiniCAD 7 drawings (.mcd, 1997), Vectorworks' ancestor, open: each layer at its scale, with its lines, rectangles, ovals, polygons, texts and placed symbols, where the file was refused.
- EMF pictures that hold another metafile, or are stored in several pieces, come in whole, and EMF+ pictures drawn turned come in at their angle, where they were left out.
- FreeCAD files come in as FreeCAD shows them: only the objects it shows, named by their labels, in their colours (FreeCAD 1.0's appearances too) and groups, with assemblies posed by their links, where every hidden feature was drawn on top and the parts came in plain.
- Chief Architect plans (.plan) say which version saved them (X7, X14 or X17) and to export DWG or DXF from Chief Architect, where they were refused as an unknown file.
- Turned and slanted pictures in PDF and EMF files come in at their angle, where they were left out: rotated scans, logos and stamps on plans now show.
- IFC 2x2 files (from Revit 9, ArchiCAD 8 to 10, Allplan and others of that time) open, read as IFC 2x3, where they were refused.
- AutoCAD helixes (DXF and DWG) come in as the 3D spiral they draw, where they were left out.
- Archicad 21 curtain walls come in with their frames and glass panels, where they were left out.
- IFC-JSON files named .json open and import, known by what they hold, as most IFC-JSON files are named; CityJSON and other .json files open as before.
- IFC-JSON files with door or window styles open, where they were refused with a message about a yes-or-no setting.
- SketchUp dimensions drawn in plan come in as dimension lines with their ticks and length, in the model's own units, and upright section planes as a marked line across the model, where both were left out.
- DXF export (2000 and newer) writes each sheet layer as an AutoCAD layout with its viewports and title block, where a sheet's drawing landed on top of the plan in model space; AutoCAD 2000 DWG files bring their layouts as sheets, where they were left out.
- Vectorworks 2018 and 2019 files bring the data attached to objects: record fields and plug-in objects' settings.
- MicroStation V7 B-spline surfaces trimmed by boundaries come in cut to their trim loops, where they were left out.
- DXF and DWG PDF underlays are drawn in place when the PDF comes with the drawing: the page at its place, scale and angle, cut to its clip and faded by its fade.
- DXF and DWG pictures that are turned, or clipped to a shape that isn't a rectangle, come in at their angle and cut to their clip, where they were an outline or the whole picture.
- Blender curves with a custom bevel profile, or bevelled by another curve object, come in as their solids, as Blender shapes them; before, the profile ones were left out and the others came in as their line.
- Rhino objects with a box, cylinder or planar texture mapping, such as a SubD or a mesh with no texture coordinates of its own, come in textured as Rhino lays the picture, where only a sphere mapping was applied before.
- glTF models that place one mesh many times, such as a forest of instanced trees, bring that mesh in once as a symbol with each placement an instance of it, where every copy was its own mesh.
- STEP AP242 saved views come in as saved views when the file is opened on its own, and a STEP file in inches whose unit is written the older way has its PMI at the right size (it came in 25.4 times too small).
- SVG files bring in their style sheets' descendant and child rules (such as "g .wall" or "g > rect"), and shapes cut by a rectangular clip path come in cut to it.
- SVG gradients of a single colour keep their see-through colour on import.
- Export IFC gives windows their frame depth and width, and single swing doors and casement windows their panel and how they open, as Vectorworks' own IFC export writes them.
- MicroStation cells come in whole, scaled and turned as placed, and a 3D DGN's arcs, ellipses and turned texts come in too.
- MicroStation V8 cells keep their names (in each part's data), and drawings with named cells bring in hatch lines and ellipses they left out before.
- Rhino dimensions and leaders come in as their lines, arrows and text, and hatches as their outlines; Rhino curves and points off the ground keep their height, and point clouds come in.
- SketchUp models bring their texts with their leaders, flat arcs as arcs, scenes as saved views, faces on their own tags and the model's face colour; SketchUp export writes circles and arcs as true arcs and guide points on their tags.
- IFC models bring the property sets of their types, colours given face by face, spaces on a hidden class, and grids and annotations as 2D lines; IFC 4.1 and 4.2 files open too, and IFC 4.3 terrain and road alignments come in.
- PLY files bring their face colours, see-through parts, textures (picked with the file) and edges, and a PLY scan of points alone comes in as points.
- PDF import puts each PDF layer on its own class, keeps dashed lines dashed, cuts line work, pictures and text to rectangular clips, draws stamps, gradients and patterns, converts ICC colours, spaces text in the standard fonts by their real widths, and reads text in embedded fonts and ZapfDingbats symbols.
- OBJ files bring their materials and textures when you pick or drop the .mtl and pictures with the .obj, or a zip of them; 3DS files bring their see-through materials and pictures the same way, and 3MF files their colours and textures.
- OBJ free-form surfaces (Bezier and B-spline patches) come in as surfaces, cut to their trim loops and holes, where before they were left out.
- Blender files open from Blender 2.48 up to 5.0, the newest releases included.
- File › Export › Export 3MF… writes the 3D model for slicers and 3D printers, with its colours and textures, and 3MF lattices come in with rounded ends.
- DXF export writes fills as hatches, rounded corners as arcs, smooth polylines as splines and several lines of text as one MTEXT, and the 3D model as meshes on their own layers (turned off where the layer's plan is drawn too).
- Big exports (zipped shapefiles, spreadsheets, USDZ, GDTF and MVR files, and pictures in PDFs) open in other programs: past about a megabyte, some were compressed in a way only Rodeo could read back.
- GDTF lighting fixtures open as their 3D models (File › Import › Import GDTF…), and an MVR import gives each instrument its DMX footprint, power and beam from the GDTF files inside it. MVR export now puts a GDTF for each instrument type inside the file.
- glTF models keep their textures, see-through materials and cameras, meshopt-compressed models open, and a .gltf opens with its .bin and pictures picked or dropped with it; IFC models keep their property sets as records; Collada reads .zae packages, vertex colours and every node transform; DXF export keeps colours and line weights, and DXF import reads drawings in Japanese, Chinese, Korean and other code pages.`,
    "filecheck",
  ),
  release(
    "2026-12-07T12:00:00Z",
    "design-a-house",
    "Design a house from a blank page: real walls, stairs, slabs and roofs, edited in 3D",
    `A building designer drew a simple house in Rodeo and sent us where it fell short. This is the answer.
- Walls are built in layers. Pick a wall type in the Wall tool (brick cavity, timber frame, stud partition and eight more) and each layer is drawn in plan and 3D in its own material. AEC > Wall Types edits them: add layers, set each one's material and thickness, and how far it stops below the top or runs below the floor. Every wall of a type follows, doors and windows staying put.
- Curved walls: click a start, a point on the curve and an end.
- Edit in 3D: the wall, door, window, slab, stair and other building tools now draw in the 3D view, and a selected wall shows handles to drag its ends and its height. Slabs, roofs and railings have a handle at each corner.
- Stairs are real: straight, L and U stairs with landings, treads, risers, strings, handrails, newels and spindles or glass, plus spiral stairs and ramps. Each says its riser, going and pitch, and whether it meets the usual rules.
- Slabs over any outline, in layers, with holes cut by Clip Surface. No slab needed in the drawing to copy.
- Roofs stay editable: change the pitch, overhang, gables and eaves after making one, or drag its corners. Fascia and gutters included.
- Doors and windows carry their number, frame and leaf materials, hardware set, lock, fire rating and more, with a numbered tag in plan. New ones number themselves, and the door and window schedules list it all.
- More to place, all in plan and 3D with settings you can change: columns, beams, railings and fences, curtain walls and shopfronts, chimneys, kitchen units, bathroom fixtures and furniture. AEC > Building Objects shows them all.
- A Materials palette to repaint any part, with photo textures for brick, timber, slate and more.
- File > Quit.`,
    "building",
  ),
  release(
    "2026-12-07T09:30:00Z",
    "photoshop-toolbar",
    "Photoshop's toolbar, every tool of it",
    `With View › Work Like › Photoshop on, the toolbar is Photoshop's: its tools in its order, a button for each group showing the one last used, and the rest of the group behind it.
- Hold a button or right-click it for its group; a key picks the tool its button shows, and Shift with the key goes round the group.
- New tools: Artboard, Perspective Crop, Slice and Slice Select (with Export Slices), Frame, Color Sampler with the Info panel, Note with the Notes panel, Count, Content-Aware Move, 3D Material Eyedropper and Drop, Vertical Type, the two Type Masks and Custom Shape.
- Quick Mask (Q) paints the selection as a red tint, and Screen Mode (F) goes full screen. Tab hides the panels.
- The » at the top makes the toolbar two columns, and the … at its foot opens Customize Toolbar, to move tools around or put them away.`,
    "paint",
  ),
  release(
    "2026-12-06T12:16:00Z",
    "blender-live-link",
    "Live link to Blender",
    `Blender's scene can now follow your drawing as you edit it, to light, texture and render it there.
- Start Blender with Rodeo's bridge, turn on the Live Link to Blender plug-in and choose Plug-ins › Start Live Link to Blender.
- Objects you draw, change or delete in Rodeo are added, replaced or removed in Blender within about a second, each layer in its own collection.
- Blender keeps each object by its Rodeo id, so the materials, modifiers and lights you add in Blender stay as you go on editing.
- Plug-ins can follow changes too: openvwx.on("change") says when the drawing changes, and openvwx.doc.meshes gives the 3D model object by object.`,
    "plug",
  ),
  release(
    "2026-12-06T12:15:00Z",
    "versions-asked",
    "Every export asks which version",
    `Exporting, or Save As and Save a Copy As to another format, now asks which version to write, so the file opens in the program the person has.
- Vectorworks: 2026 down to 2023. A new drawing saved as .vwx is a Vectorworks 2026 file, started from a blank drawing Vectorworks saved itself.
- AutoCAD, Rhino, IFC, FBX, Collada, PDF, STEP, SketchUp, STL and PLY offer their versions; glTF, 3DS, SVG, EPSF, IGES and KML show the one version Rodeo writes.
- Save over a file written with Save As writes the same version again.`,
    "filecheck",
  ),
  release(
    "2026-12-06T12:14:00Z",
    "archicad-textures",
    "Archicad textures in 3D",
    `Archicad surfaces with a texture picture show it in 3D.
- Archicad surfaces with a texture (brick, timber, stone, tiles, grass) show their picture in 3D on walls, floors, roofs and library parts, at the size the surface gives it, where before they were their plain colour. The pictures come from the project's own library and are kept in the drawing as textures named for their surfaces.`,
    "walls",
  ),
  release(
    "2026-12-06T12:13:00Z",
    "archicad-28",
    "Archicad 28 projects open with their walls",
    `Projects saved by Archicad 28 now come in whole, where before they opened with no walls, floors, roofs, beams, columns, stairs, railings or zones.
- Archicad 28 lays out its elements a little differently from 27 and 29; Rodeo now reads all three.
- A wall whose saved outline Archicad had left behind after moving it is drawn where the wall stands, where before it could come in a bay away.
- A file from before Archicad 17 now says which Archicad saved it (Archicad 11, 12, 6.5…), where before it only said it wasn't an Archicad 17 or later file. Rodeo reads Archicad 17 and later; save older projects from a newer Archicad, or as IFC.`,
    "walls",
  ),
  release(
    "2026-12-06T12:12:00Z",
    "archicad-faster",
    "Big Archicad projects open faster, in less memory",
    `Big Archicad projects open in half the time, or less, and take less memory while they do.
- Graphisoft's sample Water Educational Center opens in under 5 minutes where it took 11, S-Office in 2 where it took 10, and Grow in a third of the time.
- In Safari and the desktop app, whose engine holds on to more memory than Chrome's, Grow needs about 9 GB at most while it opens, where it needed 17.5.
- Each edit in a big drawing is quicker too: in Grow, with 800,000 records, adding or moving an object takes about a sixth of the time it did, and an undo a tenth.
- What comes in is the same as before, to the byte.`,
    "speed",
  ),
  release(
    "2026-12-06T12:11:00Z",
    "desktop-big-archicad",
    "Desktop app: big Archicad projects, and running out of memory",
    `The desktop app opens big Archicad projects with less memory, and says so when macOS stops it.
- An Archicad project (.pln, .pla, .tpl) or a DXF is read from disk as the reader needs it, never held whole, as the browser reads it.
- If a file takes more memory than macOS gives the app, the app starts again and says what it was doing, where before it went back to the start screen without a word.`,
    "desktop",
  ),
  release(
    "2026-12-06T12:00:00Z",
    "allplan",
    "Allplan drawing files open",
    `Rodeo now reads Allplan drawing files (.ndw), from Allplan 2027 and the older layout, with no DWG or IFC export needed.
- Each 3D body comes in where Allplan puts it, in a class for its kind: walls, slabs, columns, beams, foundations, stairs or other. Openings and rooms come in on a hidden class.
- Macros such as furniture, windows and doors come in as symbols, placed, turned and mirrored as in Allplan.
- 2D lines and polylines come in too. Texts, hatchings, dimensions and colours aren't read yet.
- Find it under File › Import › Import Allplan…, or open or drop the file.`,
    "walls",
  ),
  release(
    "2026-12-06T00:12:00Z",
    "rvt-rs-0-27",
    "Revit models open in half the time",
    `Rodeo reads Revit models with a newer rvt-rs, twelve releases on, with Rodeo's own rules carried over. Autodesk's sample house opens in about half the time it took.
- Revit 2019 to 2027 models bring their rooms, with their names: the sample house has 14.
- Fewer elements come in as boxes: 1 of the sample house's from Revit 2015 to 2021 where there were 12, 19 of the MEP sample's where there were 68, and none of the 2017 structural sample's.
- Beams that came in as plain rectangles have Revit's own sections: all 327 of the 2024 structural sample's.
- Ducts and pipes are drawn along their lines at their exact size.`,
    "speed",
  ),
  release(
    "2026-12-05T12:11:00Z",
    "skp-2025",
    "SketchUp 2025 files",
    `Export SketchUp and the converter now ask for a version: SketchUp 2017, as before, or SketchUp 2025, in the zip format SketchUp saves from 2021 on.
- A SketchUp 2025 file holds all a 2017 one does: components, groups, tags (hidden ones too), colours and textures, softened edges on curved surfaces, and 2D linework.
- The command line writes it with \`--as 2025\`.
- Rodeo checks both by reading them back; neither has been opened in SketchUp itself yet.
- Imported SketchUp guides come in on their own tags, so they hide with them, and guides hidden in SketchUp are left out.
- Rodeo reads and writes SketchUp with OpenSKP, Ahsan Mehmood's open-source library, now named in Help › About.`,
    "filecheck",
  ),
  release(
    "2026-12-05T12:10:00Z",
    "rodeo-file",
    "Rodeo files: your drawing and every file it came from",
    `Rodeo has its own file now, .rodeo. File › New makes one, and it keeps the drawing together with every file the drawing came from, unchanged.
- Open or import a SketchUp, Archicad, Rhino, Revit, DWG or any other file and save as .rodeo: the file itself is kept inside, so nothing in it is lost.
- Until you change the drawing, saving it in the format it came in (SketchUp, Rhino, IFC and the others Rodeo writes) gives back that file exactly as it was.
- A Rhino file kept in a .rodeo is still written back over itself after you save and reopen, so what you didn't change stays as Rhino saved it.
- File › Export › Original Files… gets the kept files back out.
- Save As lists Rodeo first. Vectorworks is one format among the others: Rodeo still opens, edits and saves .vwx as before.
- A .rodeo is a ZIP file anyone can open; its layout is written up in the guide.`,
    "layers",
  ),
  release(
    "2026-12-05T12:01:00Z",
    "skp-linework",
    "2D drawings go to SketchUp",
    `A drawing that is all 2D, such as plans or an axo, now converts to SketchUp, where before Rodeo said it had no 3D objects.
- Lines, rectangles, polygons, polylines, arcs and circles go out as edges at their layer's elevation, in a group for each design layer with a group for each class, on its tag, inside it.
- Drawings with a 3D model take their 2D linework too, as Rhino files already did. 2D drawn beside a 3D object as its plan stays out.
- Loci go out as guide points. Text is left out, and the converter says how many.`,
    "plan3d",
  ),
  release(
    "2026-12-05T12:00:00Z",
    "archicad-landings",
    "Archicad stairs and railings as the project draws them",
    `Archicad stairs now come in with every tread in the shape the project gives it, landings and turning steps included, and railings at their own heights.
- A landing is its own shape (a U-shaped stair's two halves, an L-shaped stair's corner), where before it was left out or drawn as a plain step.
- Steps on some stairs that came in turned the wrong way, or not at all, now sit as they should.
- Railings come in at the heights the project gives them: each segment's top rail, and every rail and handrail at its own height, where before they all sat at 1 m.
- A railing point fixed to a slab's edge now stands on that corner of the slab, so its rails and posts come in.
- Profiled posts, rails, beams and stringers now take their section from the project's own profiles, in their building materials' colours: a project's half-round screen posts come in as themselves, where before they were left out or drawn plain.
- Parts that size themselves in fractions of an inch (3/4") now come in at their size: an electric cooktop in one project drew its knobs tens of metres across, filling the view.
- Beams and columns take their profile as the element keeps it, stretched where the profile stretches, and come in even when the project no longer has the profile, where before they were left out.
- Lamps placed with no size of their own come in with their plan symbols and light fittings, where before they were left out; the import summary counts sections' story markers as such.
- Every curtain wall panel comes in: one whose frames don't meet round it is the rectangle they span, where before it was left out.
- Roofs come in with their own building material and structure (basic or composite), where before they took two other attributes' numbers; a roof of no thickness comes in a millimetre thick, where before it was left out.
- Polygonal walls (and walls of a few other kinds whose records are laid out differently) come in as their outline, where before they were left out: one project lost 83 of its walls.
- Archicad's openings are cut through their walls and slabs: shafts through floors, pipe and duct holes through walls, slots in a facade, where before the walls and slabs were whole and the openings counted as objects of no size. An opening left on a wall past its end, after the wall was split, is cut in the wall in line with it.
- Objects in a hidden class are left out of the 3D view as they are from the plan: an Archicad project's hidden layers no longer show in 3D far from the building.
- Railings run along their own reference lines: their first node, which Archicad keeps as a hidden lead-in and leaves wherever it was (metres or kilometres off), no longer pulls a rail out across the site, and each segment's rails and posts sit on that segment. Panels placed along a segment fill their own bay, where before each one spanned the whole segment.
- Stairs in a hotlinked module have their treads, risers and stringers, where they came in as plan symbols with nothing in 3D: their step lines are laid out from the flight and where its parts stand.
- Stairs' beams and profiled stringers come in under their flights and landings, where they drew nothing: a beam support is now one of its stair's parts, and a stringer whose script draws only at a point is drawn from the stair's structure line.
- Walls drawn as bodies (curved, polygonal, profiled) take their building material's colour where their sides don't override it, where before a composite one came in with no colour.
- Rail ends and the joints where a railing's rails turn a corner come in on the railing point they belong to, at their own rail's height (top rail or handrail), where before they were left out wherever Archicad had left their symbols: one project lost 523 of them.
- A rail end's finish (its cap) comes in on the end, where it was left out.
- A railing point fixed to a stair comes in where the railing turns there, found from its posts and joints, so the rails, posts and panels either side of it come in, where they were left out.
- Railings on a stair climb with it: their rails, posts and panels follow the railing's line up each flight, where before they stayed level at the bottom of the stair. Railings on an upper floor come in on that floor rather than the ground floor, and profiled rails no longer stand a metre too tall.
- A railing point fixed to the start of a wall, or set part way between two fixed points, now comes in there, so the rails, posts and panels either side of it come in, where they were left out.
- Older U-shaped stairs, laid out by their walking line rather than a flight, come in with every tread, riser and stringer, their landing's steps turning the corners, where most of their parts drew nothing; and turning steps whose shape the stair doesn't store come in as the wedge between their step lines.
- Leaning columns lean as they do in Archicad, and curved beams follow their curve, where before columns all stood upright and curved beams came in straight. Posts that keep a slant angle but stand upright in the project stay upright.
- Walls with a complex profile come in as their profile, run along the wall (a stepped parapet, a gable, a kerb), in each part's building material, where before they were a block of the wall's outline as tall as the wall.
- Slanted and double-slanted walls lean as they do in Archicad, where before they stood upright; walls kept as slanted at 90° are plain walls again.
- Morphs drawn only by their edges come in as those edges, 3D polygons in a group, where before they were left out.
- Grid lines come in with their bubbles and labels, on every story they show on and in sections and elevations, where before their markers (whose scripts are in Archicad's own library) were left out or came in as 1 m boxes.
- Curtain wall windows, junctions and sun shades made by their own library parts no longer float in a heap at the project's origin (one project had 76 of them 113 m from the building); their panels are drawn plainly in the wall. Layouts' drawing titles are no longer boxes in the model.
- Railing posts whose place on their railing isn't stored with them stand on their railing, where before they stood in a row at the project's origin.
- Curtain wall windows and doors made by their own library parts are drawn by those parts, in their panels, where before they were plain glass.
- Doors and windows in leaning, profiled or two-thickness walls are cut through them, where before they were hidden inside the wall.
- Railings raised off their posts' feet (set on a floor finish) stand at that height, as Archicad has them, where before they stood a little low.
- Glass railings' bottom gutters sit at the floor with the glass standing in them, where before they hung at the top of the railing, and profiled parts no longer turn upside down when they run one way across the plan.
- Railings whose posts and rails stood a storey above them, on upper floors and on hotlinked modules' storeys, stand on their floor.
- Library parts written in feet and inches (1'-6") come in at their sizes, where before the inches were taken off the feet: an iMac's stand reached down through its desk.
- Library parts drawn with arcs around a centre turn the short way round, as Archicad draws them: a pendant lamp's barrel shade no longer reaches past its ends, and a basin's bowl no longer swings back up over its rim.
- Library parts swept along a path that starts above their profile stand where Archicad puts them: office chairs' backrests sit on their seats, where before they rose 8 cm too high.
- Library parts whose 3D model is stored as binary data rather than written as a script (the Designer Chairs in Graphisoft's sample projects) come in as that model, where before only their scripted legs or stems were drawn.
- Library parts whose extruded, swept or ruled surfaces are drawn without end caps come in whole: desk lamps' shades, toilet bowls, bathtubs, corner basins and plant pots, where before their sides were left out.
- Trees and house plants from Archicad's library each grow their own way, as they do in Archicad, instead of every tree of a size being the same copy.
- Library parts built from solid groups whose definitions leave a move behind come in where Archicad puts them: urinals stand at their height on the wall and toilet cubicles keep their partitions, where before they were shifted and cut away.
- Archicad projects that pack an older migration library next to the current one take each library part's macros from the part's own library: doors and windows in a sample house no longer grow a 25 cm masonry arch from an old macro, and stand at their own height.
- Archicad's image fills (carpet, parquet, grass, tiles, stone) come in as their picture's average colour, taken from the project's own library, where before they were only their background colour.
- Archicad's symbol fills come in as their pattern: brick bonds, roof tiles, paving, stone, gravel, gabions, insulation and wood grain are drawn as their lines, arcs and filled shapes, repeated across the fill and cut to its outline, where before they were only their background colour.
- Archicad gradient fills come in as gradients, from their pen's colour to their background's, running the way the file lays them, where before they were one flat colour.
- Archicad sections and elevations show on the plan: a section's line with its ID in a bubble at each end, an elevation's marker with its ID, where before they were left out.
- Archicad's hatched fills come in as their hatch: concrete, steel, brick, sand, earth and the rest are drawn as their lines and dashes at their spacing and angle, where before they were only their background colour.
- Archicad projects saved with every layer that holds model elements turned off open with those layers shown in 3D (one student project, showing only a layer of 2D drawing, opened as an empty model), with a note saying so.
- Archicad window frames, mirrors and shelf rods that their library parts draw as masked prisms (CPRISM_{3} and {4}) come in their own size; before, their trims ran up some 18 m above a sample vacation home's windows.
- Doors and windows stand at the height Archicad gives them: ones set from the floor of another storey than their wall's, from their wall's base, or by their head height instead of their sill, where before they all hung above their wall's storey by their stored height (a sample house's windows set from the floor below stood a storey too high; a sample vacation home's, set by their heads, stood their own height too high).
- Roofs that Archicad keeps rising to the right of their pivot line come in that way, where before they were turned to rise the other way and sat too high or too low (roofs in five of Graphisoft's sample projects).
- Archicad projects bring their own Model View Options: doors, windows and furniture set to follow them are built at the detail the project chose (full doors and windows where it says so, instead of the library's simplified ones), and opening lines show in 3D only where the project shows them.
- A beam whose record keeps a list of links where its name usually starts now comes in, where it was left out (one of the 200 beams in a sample house's roof).
- Winding stairs whose step lines widen up the flight have every tread and riser, where those standing off their line's middle were left out.
- Revolved shells come in: the domes and bells Archicad makes by turning a profile about an axis, in their place and tilt, where before every shell was left out.
- A project opens the same every time: library parts that draw at random (shrubs, leaves, scattered stones) are drawn from a fixed sequence for each part, where before each opening of the file drew them differently.
- An Archicad project's cameras come in as saved views, each opening in 3D where the camera stands and looks.
- Zone stamps write each room's name, number and area on the room's own story, where they wrote the name of a text block on the ground floor, and labels and stamps place their text as their style anchors it.
- Objects placed in a worksheet, detail or layout stay there as their plan symbols, where before they stood in the 3D model beside the building.
- A beam under a landing no longer shows in the import summary as an element Rodeo couldn't make: it's left out, counted with the stair parts whose scripts drew nothing.`,
    "walls",
  ),
  release(
    "2026-12-04T12:01:00Z",
    "archicad-gdl",
    "Archicad doors, windows and objects come in as themselves",
    `Archicad projects now open with their doors, windows, furniture, lamps, plants and cars as their real shapes, where before they were boxes.
- Rodeo runs each library part's GDL script from the project's own library, in 3D and on the plan.
- Stairs come in with their treads, risers and stringers, and railings with their rails, posts, balusters and panels, from libraries in any language.
- Labels, zone stamps and drawing titles come in as their plan symbols.`,
    "furniture",
  ),
  release(
    "2026-12-04T12:00:00Z",
    "no-caps",
    "Big files open whole",
    `Rodeo no longer cuts big imports short: your computer does the work, so the only limit is what it can hold.
- Meshes, SketchUp, Rhino, glTF, DXF, DWG, PDF and Blender files of any size come in whole, where before they stopped at a set number of faces or objects.
- Big STEP files are read in parts, so a model of a gigabyte or more opens, and STEP and IGES exports of a whole building take far less memory.
- A DXF too big for the browser to read in one go is read a slice at a time.`,
    "solids",
  ),
  release(
    "2026-12-03T12:10:00Z",
    "feedback-scale-corners-revit",
    "Scale Objects, rounded corners and big Revit models",
    `Fixes and additions from your reports.
- Modify › Scale Objects asks how: by one factor, by an X and a Y factor, or by distance, picking a length in the drawing and typing what it should be. Scale Text and Entire Drawing are there too.
- A rounded rectangle's Object Info has its Corner Type and the corners' Diam X and Diam Y.
- The Polyline and Polygon tools close the shape when you click the first point again.
- A Vectorworks file saved with every layer hidden opens on the layer with the drawing, not a blank one.
- A Revit model too big for the reader's memory opens instead of failing, with some elements drawn as boxes.
- The Revit reader's download is tried again when the connection drops partway.`,
    "shapes",
  ),
  release(
    "2026-12-03T12:00:00Z",
    "forum-files",
    "Files on the forum",
    `Forum posts can now carry files, so a question can come with the drawing that shows it.
- The File button in the writing box attaches a file for everyone to download, up to 500 MB.
- Send to Rodeo only keeps it private: only you and the Rodeo team can open it.`,
    "announce",
  ),
  release(
    "2026-12-02T12:01:00Z",
    "rhino-subd",
    "Rhino SubDs come in",
    `SubD objects in Rhino files now open smooth, as Rhino shows them, where before they were left out.
- Creased edges and corners stay sharp.`,
    "solids",
  ),
  release(
    "2026-12-02T12:00:00Z",
    "rhino-unmeshed",
    "Rhino files show every solid",
    `Rhino files whose solids and surfaces were saved without render meshes now open with them in 3D.
- Rhino saves render meshes only for what has been shown shaded, none with Save Small, and Rhino 9 often none Rodeo could read, so these files opened with an empty 3D view.
- Rodeo now meshes those polysurfaces, extrusions and surfaces itself as the file opens, about as finely as Rhino does.`,
    "solids",
  ),
  release(
    "2026-12-01T12:14:00Z",
    "one-site",
    "One header across the site",
    `The guide, tutorials, gallery, converter and forum now share one header, one look and one light or dark setting.
- Every page links to every section, with the one you are in marked.
- The theme switch is in the header, and follows your system until you choose.
- On a phone the sections are a menu.`,
    "start",
  ),
  release(
    "2026-12-01T12:13:00Z",
    "forum",
    "Rodeo has a forum",
    `There is now a forum at rodeo.build/forum.
- Sign in with your Rodeo account.
- Ask questions, share your work or suggest ideas, in the category that fits.
- Mark the reply that solved your question.
- Get an email when someone replies to a topic you started or joined.`,
    "announce",
  ),
  release(
    "2026-12-01T12:12:00Z",
    "instruments-light-the-stage",
    "Lighting devices you draw light the stage",
    `A lighting device hung with the Lighting Device tool now lights the 3D view and the renders by itself, where before only a Vectorworks file's own devices and plain light objects did.
- Once it has a focus, it shines a spot from its lens at its focus, in its Color's gel colour, as wide as its Field Angle and Beam Angle.
- Stage › Lighting › Dark Stage puts the sun out and fills the air with haze, so a rig shows as beams.
- A look dims and puts out the lights with it: each one is as bright as its channel's level.`,
    "reflection",
  ),
  release(
    "2026-12-01T12:11:00Z",
    "desktop-updates-itself",
    "The desktop app updates itself",
    `From version 0.3.0, the desktop app installs a newer version by itself, with no installer to download.
- When a newer version is out, a notice offers it with an Update button. Help › Check for Updates… does the same at any time.
- Rodeo downloads it while you work and checks that it is a real Rodeo release. Restart Now installs it, and asks first if a drawing has unsaved changes.
- Nothing is downloaded or installed unasked, and an older version keeps working.
- On 0.2.0 or older, download 0.3.0 once from the releases page. It updates itself from then on.`,
    "desktop",
  ),
  release(
    "2026-12-01T12:10:00Z",
    "model-opens-in-perspective",
    "A model you open shows in Perspective",
    `A Rhino file, or any other 3D model opened as a drawing of its own, now fills the Perspective view as it comes in, where the four views showed only an empty grid there until it was fitted by hand.`,
    "panes",
  ),
  release(
    "2026-12-01T12:09:00Z",
    "rhino-layouts-panels",
    "Rhino look: layouts, details, named views and Rhino's panels",
    `The Rhino look now has what Rhino 8 shows down its right-hand side, and a Rhino file brings its layouts with it.
- A Rhino file's layouts come in as sheets on their paper, with their title blocks and their details: a plan detail as a live viewport at its scale, any other view as a drawing from its camera. Text fields in title blocks (project, date, page number) show their values, and named views come in as saved views.
- The tabs under the views list each layout: a click shows its page alone, and a viewport tab brings the four views back.
- New panels, as in Rhino: Layouts (new, copy, reorder, paper size, print several to one PDF), Named Views, Display, Rendering and Help, and a Layers table with sublayers and materials.
- Properties shows the active viewport, its camera, a layout's paper and a detail's scale.
- Each viewport's title opens Rhino's viewport menu: Set View, Set Display Mode, Maximize and Restore, Split and more.
- Meshes now show in sheet viewports and print in PDFs, and Rhino text comes in at its own style's height.`,
    "sheet",
  ),
  release(
    "2026-12-01T12:08:00Z",
    "any-format",
    "Save in any format, and files keep theirs",
    `Rodeo opens and saves every format it reads and writes, with no format ahead of the others.
- File › Save As… and Save a Copy As… offer every format Rodeo writes, the drawing's own first, with the options of its Export command.
- A file opened as a drawing keeps its name and format: house.3dm saves back as a Rhino file.
- A file Rodeo reads but doesn't write saves as the nearest format it writes: a DWG as DXF.
- Google Drive and OneDrive open and save any format too.
- Import Resources and Compare take any file Rodeo opens.
- The local MCP server's drawing tools take any format. The old vwx_ names still work.`,
    "browser",
  ),
  release(
    "2026-12-01T12:07:00Z",
    "agents-cut-out",
    "Agents cut things out of photos and fit them onto other pictures",
    `Ask an agent to put a face and hat onto a mannequin head, and it can now do it.
- It selects the object under a point (a hat, a head, a mannequin) or the parts of a person in a photo (hair, face, skin, clothes, hats and glasses), with a cut-out model that runs in your browser.
- It copies the selection to a new layer, then moves, scales, rotates, flips or fits that layer onto the place it should go, each as one undo step.
- It can zoom in on part of the picture, and sees the selection before it copies it.`,
    "paint",
  ),
  release(
    "2026-12-01T12:06:00Z",
    "big-models-smoother",
    "Big models: no more freezes, less than half the memory, quicker picking, moving and turning",
    `Models of a million triangles and more are much smoother to work in.
- A drawing that takes in a big model no longer stops for a moment every few seconds.
- A big imported model takes less than half the memory once it is open. Reading a Rhino, STEP or IFC file gives back the memory its reader used: a gigabyte after a 180 MB Rhino file.
- A click in the 3D view picks the object at once, however big the model.
- Moving or changing one object in 3D builds that object again, not the whole model: about five times quicker on a million-triangle model, and its textures no longer blink.
- On a computer whose graphics can't keep up, the 3D view is drawn lighter while you turn it, and in full the moment you stop.
- A mesh counts as one object in the Layers list, not one for each of its faces.`,
    "speed",
  ),
  release(
    "2026-12-01T12:05:00Z",
    "rhino-round-trip",
    "Rhino files go back to Rhino as they came",
    `A drawing opened from a Rhino file now exports back over that file, so Rhino gets its own model with your changes in it.
- Solids, extrusions, curves, blocks, materials, textures, layers and views come back as Rhino saved them, with their object ids.
- What you deleted is taken out, what you moved, reshaped or drew is added, and an object put in another class or given another colour keeps its Rhino object.
- Surfaces whose render mesh twists no longer come in with holes.`,
    "solids",
  ),
  release(
    "2026-12-01T12:04:00Z",
    "recover-once-new-canvas",
    "Recover Drawing asks once, and Photoshop starts on a canvas",
    `Recover Drawing no longer opens one box after another, and a new document in the Photoshop layout has a canvas to paint on.
- Copies of drawings left with unsaved changes are offered in one dialog, newest first: tick the ones to open.
- Each copy is offered once. One you close the dialog on stays in File › Recover Drawings… for up to 7 days.
- With Work Like Photoshop on, File › New starts on a white canvas, as Photoshop's new document does, instead of an empty pasteboard.`,
    "start",
  ),
  release(
    "2026-12-01T12:03:00Z",
    "costume-figures",
    "Agents that paint, and figures to design costumes on",
    `The agents can now paint pictures, and place a person's outline to draw clothes over.
- Ask an agent to put a figure on and draw a costume on it: a woman or a man in everyday proportions, from the front, back or side, standing or walking, on a locked layer with a clear one above. It reads where the shoulders, waist and knees fall and paints to fit.
- Agents paint strokes, select and fill pixels, manage layers, and run adjustments and filters with their settings, each change one undo step.`,
    "paint",
  ),
  release(
    "2026-12-01T12:02:00Z",
    "work-like-photoshop",
    "Work Like Photoshop: paint, retouch and edit pictures",
    `View › Work Like › Photoshop lays Rodeo out as Photoshop, and pictures in a drawing can now be edited pixel by pixel in every look.
- Photoshop's dark window and menus (File, Edit, Image, Layer, Type, Select, Filter, View, Window), its two-column toolbox with more tools behind each triangle, the foreground and background colours, and Color, Swatches, Properties, Adjustments, Layers and Channels on the right.
- Painting and retouching: Brush, Pencil, Mixer Brush, Eraser, Paint Bucket, Gradient, Spot Healing, Healing Brush, Patch, Red Eye, Clone Stamp, History Brush, Blur, Sharpen, Smudge, Dodge, Burn and Sponge.
- Selecting pixels: marquees, lassos, Magic Wand, Quick Selection, Object Selection and Select Subject, with Color Range, Grow, Feather and saved selections.
- Adjustments (Levels, Curves, Hue/Saturation, Color Balance and 15 more, with live previews), filters (Gaussian Blur, Unsharp Mask, Twirl, Lens Flare, Clouds, Oil Paint and 45 more), Image Size, Canvas Size, rotating and cropping.
- Layers: each picture is a layer with opacity, fill and Photoshop's blend modes; New Layer, Layer via Copy, Merge Down and Flatten Image.
- Open Photoshop documents (.psd and .psb) with their layers, and save pictures as a .psd from File › Export.
- Photoshop's keys: B, M, L, W, J, S, E, G, ⌘J, ⌘L, ⌘M, ⌘U, ⌘E and the rest.`,
    "workspace",
  ),
  release(
    "2026-12-01T12:01:00Z",
    "big-model-time-left",
    "Big models show how long they have left",
    `Opening or importing a big 3D model now shows how far along it is.
- A Rhino file counts its objects as they are read.
- Placing a big model says how many faces it has and counts down the seconds left, while the page is busy.
- The estimate learns how fast your computer is, so it gets closer each time.
- Opening a big drawing and saving one say how long is left too.`,
    "filecheck",
  ),
  release(
    "2026-12-01T12:00:00Z",
    "rhino-texture-size",
    "Rhino textures at Rhino's size",
    `Textures in Rhino files that Rhino lays by the model's own coordinates (Planar (WCS) and Planar (WCS box)) now come in at the size Rhino shows them, instead of stretched over each face.`,
    "layers",
  ),
  release(
    "2026-11-30T13:10:00Z",
    "rodeo-corner-every-look",
    "Agents, Ask and the layout switcher in every Work Like layout",
    `With Rodeo laid out like AutoCAD, Revit, Rhino, SketchUp, Archicad or Illustrator, Rodeo's own things stay in reach.
- The end of the menu bar (the title bar in AutoCAD and Revit) has a layout switcher with a picture of each layout, Ask, Agents, the microphone and your account.
- Ask is Search Everything with the agents in it: type a command to find it, or a question and Ask the agent.
- A sentence typed in AutoCAD's or Rhino's command line goes to the agent too.
- The Agents button's dot shows an agent at work, and that it has finished while you weren't looking.
- ⌥⌘G (Ctrl+Alt+G) goes back to the layout you had before, also from View > Work Like > Previous Layout.
- Each layout keeps Rodeo's things where its add-ons go: a Rodeo panel on AutoCAD's and Revit's Add-ins tab, SketchUp's Extensions menu, a Rodeo menu in Rhino and Archicad, Illustrator's Window menu.
- The agent knows which layout you use and answers in that program's words.`,
    "workspace",
  ),
  release(
    "2026-11-30T13:00:00Z",
    "tutorial-fixes-2",
    "Sixty more fixes from the tutorials",
    `More of what the tutorial writers ran into, fixed:
- Esc with nothing in progress goes back to the Select tool, and a drag box now picks doors and windows in walls.
- Search Everything shows commands that can't run yet, greyed, with the reason.
- Reports list the area and perimeter of extrudes; File Info shows which Vectorworks version a file was made for.
- glTF colours come in as bright as they were drawn, and resources import into a blank drawing.
- Subtract Solids refuses a cutter that doesn't reach, 3D polygons close, and lofts start where you'd expect.
- Pasted spaces and doors get new numbers, walls win over spaces when clicked, and contour labels are never upside down.
- Truss lengths no longer leave a tiny extra piece, rack slots show in 3D, and springs stand up by default.
- Area units, density units, duct labels and calculator labels read properly, and many hints and messages say more clearly what happens.`,
    "browser",
  ),
  release(
    "2026-11-30T12:50:00Z",
    "rhino-layers-groups-looks",
    "Rhino files: layers, groups, textures and Rhino's grey",
    `Rhino files now come in closer to how they look and work in Rhino.
- Rhino layers are classes, in Rhino's order and colours, so they show in the Classes list, and in the Layers panel with Work Like Rhino.
- Clicking an object picks that object or its Rhino group, not the whole model.
- Textures saved in the file show on their objects, and materials keep their colours and transparency, including on objects that take their material from their layer.
- Faces Rhino would show black come in light grey, as in Rhino's shaded view.
- Objects hidden in Rhino come in shown, in a class called Hidden in Rhino, so nothing goes missing; hide the class to hide them.`,
    "layers",
  ),
  release(
    "2026-11-30T12:40:00Z",
    "reload-keeps-drawings",
    "Updates keep your drawings open",
    `When a new version of Rodeo comes out, Reload brings you straight back to where you were.
- Every open drawing comes back in its tab, with its unsaved changes, the layer you were on, the view, and the 3D view if it was showing.
- The notice shows once, and no longer again after you have reloaded.
- Close it with × to reload later; it comes back only for a newer version.`,
    "start",
  ),
  release(
    "2026-11-30T12:30:00Z",
    "agents-across-drawings",
    "One agent, all your open drawings",
    `Open two drawings and talk to the agent about both: it reads one and changes the other, either way round.
- Ask it to compare drawings, carry names, records or schedules across, or check one against the other.
- It copies objects between drawings, with their classes, looks and symbols, as one undo step.
- Copy and paste between drawings keeps each object's class too: a class the other drawing lacks is added, rather than the object landing in None.
- A step in another drawing names that drawing on its card, and a tab the agent is waiting for shows the pause.
- Agents connected from Claude, ChatGPT and others can name an open drawing too.`,
    "agent",
  ),
  release(
    "2026-11-30T12:20:00Z",
    "tutorials",
    "Tutorials: 741 step-by-step guides",
    `rodeo.build/learn has 741 tutorials, each with pictures taken in the editor as its steps are done.
- Help > Tutorials opens them. Short ones cover one tool, how-tos one task, and longer ones a whole project from a blank page.
- Search Everything lists them under Tutorials: type what you want to do.
- Ask an agent how to do something and it answers with a tutorial's steps and a link.
- Fixes found while writing them: doors and windows in IFC exports, fills and line weights in SVG, Fit in 3D, built-in lights, Esc in several tools, areas and door sizes in schedules, plant data, typing a colour, text widths, walkthroughs beside a model, shafts through gears, light heights, door and window marks, editing several objects at once in Object Info, and Compress Images on transparent pictures.`,
    "browser",
  ),
  release(
    "2026-11-30T12:10:00Z",
    "open-any-file-big-models",
    "Open any file from the start screen, and much bigger 3D models",
    `Open on the start screen and File > Open now take every file Rodeo reads, not only drawings.
- Pick a Rhino, SketchUp, IFC, STEP, FBX, OBJ or other 3D model, a DXF, a PDF or a spreadsheet, and it opens as a new drawing, with no need to start a blank one and import it.
- 3D models of up to a million faces now come in; the limit was 250,000.
- Big models with many lines and curves come in many times faster: a Rhino file of 600,000 faces and 139,000 curves that would have taken minutes now opens in seconds, with a card saying it's placing them.`,
    "filecheck",
  ),
  release(
    "2026-11-30T12:00:00Z",
    "plugins-other-programs",
    "Bring your plug-ins: AutoCAD LISP, SketchUp extensions, Rhino scripts and Grasshopper",
    `Rodeo now runs plug-ins written for other CAD programs. Drop the files on the window, or use Plug-ins > Install Plug-in.
- AutoCAD: AutoLISP programs (.lsp) with their dialogs (.dcl) and scripts (.scr). Their commands are in the Plug-ins menu and, with Work Like AutoCAD on, at the command line. A program asks for points, objects and options in a bar over the drawing, and its own dialogs are drawn as Rodeo dialogs.
- SketchUp: Ruby extensions (.rbz, .rb). Their menu items, toolbars with their own icons, message and input boxes, HTML dialogs and custom tools all work on the open drawing.
- Rhino: Python scripts that use rhinoscriptsyntax, and RhinoScript files (.rvb), in the same Python that runs Vectorworks scripts.
- Grasshopper: a definition (.gh, .ghx) opens as a panel of its sliders and settings. Run draws what it makes, and running again replaces it. The standard components for numbers, lists, points, curves, transforms and meshes run; add-on components don't yet.
- Plug-ins > Plug-in Library lists open-source plug-ins to install with one click, and Install from GitHub takes any public repository.
- Each command is one undo step, and everything runs in your browser.
- Compiled or encrypted plug-ins can't run, and Rodeo says which file and why.
- What each program's plug-ins can use, and how much Rodeo runs so far, is a public ledger in the repository's docs/plugins folder, for anyone to add to.`,
    "plug",
  ),
  release(
    "2026-11-29T12:31:00Z",
    "export-versions",
    "Export for older software: pick the version",
    `Exports now ask which version of the format to write, so the person you send a file to can open it.
- DXF: AutoCAD Release 12, 2000, 2004, 2007, 2010, 2013 or 2018. The newer ones keep polylines, true ellipses, long layer names and text in any alphabet.
- IFC 2x3, 4 or 4.3. STEP as AP203, AP214 or AP242. FBX 7.2 to 7.7. Collada 1.4.1 or 1.5. PDF 1.4 to 1.7. Rhino 2 to 8. PLY as binary or text.
- File > Export > Export Vectorworks writes the drawing for Vectorworks 2023, 2024, 2025 or 2026. Walls and materials stay in the newer form for now, and the export says so.
- Each choice is kept for next time, and an export says what an older version couldn't hold.
- The converter page has the same Version menu, and the command line takes --as, as in "rodeo convert plan.vwx plan.dxf --as 2000".
- A new version ledger in the docs lists every version of every format, from MiniCAD 7 to Vectorworks 2027 and AutoCAD 1.0 to 2018, with what Rodeo opens and saves. Unticked rows are open for anyone to take on.`,
    "records",
  ),
  release(
    "2026-11-29T12:30:00Z",
    "studies",
    "Studies: sun, moon, tide, ground and climate diagrams",
    `A new Studies menu draws the diagrams a site analysis needs, each from a few settings.
- Studies > Study Gallery shows every kind as a picture. Pick one, set its place and date, and Place puts it on the drawing.
- Sun: the sun's path in plan and as a chart, sun angles through a window in section, the 3D model's shadows on the ground through a day, hours of sun on the ground, and daylight through the year.
- Moon and tide: a moon calendar for a month or a year, the moon's cycle, its path across the night sky, full moons through the seasons, a tide chart with the moon's phases, the pulls that make spring and neap tides, and a shore in section with its tide levels.
- Ground: a soil profile, a section across a site with foundations, the ground as a block pulled apart layer by layer, and the soil texture triangle.
- Climate: a wind rose and a climate chart, from figures you type or ready-made examples.
- Each study has three looks: scientific with every measure labelled, clean for a presentation, and abstract with no text. There are eight palettes and a hand-drawn line.
- A study is drawn again when a setting changes: edit it in Object Info or double-click it. Convert Study to Shapes turns one into plain shapes to rework by hand.
- Animate plays a study and exports it as a GIF, a video or frames: the shadows moving through a day, the sun through a year, the moon round its month, a block of ground pulled apart.
- Studies > Place a Set puts a board of matching studies down with one click, and an agent can make and change studies too.
- The tide chart is a model from the moon's and sun's positions, not a prediction for a port.`,
    "studies",
  ),
  release(
    "2026-11-29T12:20:00Z",
    "fixes-new-resources-templates",
    "New resources in a new drawing, and other fixes",
    `Fixes from your reports.
- In a new drawing, the Resources panel's + makes hatches, gradients, line types, text styles and record formats, not only textures.
- New from Template takes any file File > Open takes: a DWG, DXF, PDF or picture starts a new drawing, and a file Rodeo can't read is named in the message.
- Solids and 3D faces in AutoCAD's colour 7 (white on screen, black on paper) come in light grey in 3D, so their shape shows. Lines in it stay black.
- A Revit door or window Rodeo can't draw yet shows as a plain panel inside its wall, never as a box that sticks out of it.
- Export Script works on very large drawings: it stopped on one with 100,000 faces.
- A drawing that was cut short in a download says so, with the size it should be.
- Fewer crashes in Safari's 3D view after the graphics card resets.`,
    "filecheck",
  ),
  release(
    "2026-11-29T12:10:00Z",
    "front-page",
    "Rodeo has a front page, and the editor a new address",
    `rodeo.build now opens on a page that shows what Rodeo does. The editor has moved to app.rodeo.build.
- Links you already have still work: a shared or embedded drawing opens at the new address by itself.
- You stay signed in, and your settings come across the first time you open the editor there.
- The list of recent files starts again at the new address. Drawings saved to the cloud are where they were.
- If you installed Rodeo as an app from the old address, install it again from app.rodeo.build.`,
    "browser",
  ),
  release(
    "2026-11-29T12:00:00Z",
    "new-look",
    "A new look, and tools that are easier to find",
    `Rodeo's own interface is redrawn, in dark and light.
- The drawing and the panels are cards on a darker backdrop. What is selected or switched on is blue, and the main button on a screen is orange.
- Sharper type, never smaller than 11 px. The window follows your system's settings for reduced motion and contrast.
- Search Everything lists the closest match first: type "wall" and the Wall tool leads, under Best Match.
- An empty drawing shows the tools most drawings start with, each with its key.
- Menus, tabs, toolbars and dialogs work from the keyboard: the arrow keys move inside each, and Tab stays inside a dialog.
- A Work Like layout keeps the look of its app.`,
    "workspace",
  ),
  release(
    "2026-11-28T12:00:00Z",
    "dwg-clipped-blocks",
    "Clipped blocks in DWG and DXF",
    `Fixes from your reports.
- A block or xref clipped in AutoCAD (XCLIP) comes in clipped: only the part inside its boundary shows, where its lines used to run out past a sheet's frame.`,
    "gears",
  ),
  release(
    "2026-11-27T12:00:00Z",
    "files-that-dont-open",
    "Hear when your file opens",
    `When a file won't open, Rodeo asks for it and tells you when it does.
- A card says why in a line. Send file sends it to us, with your email if you'd like to hear back.
- When a fix lands, everyone whose file failed the same way gets an email.`,
    "filecheck",
  ),
  release(
    "2026-11-26T12:20:00Z",
    "feedback-fixes-symbols-holes",
    "Edit Symbol in 3D, holes in polylines",
    `Fixes from your reports.
- Edit Symbol works in the 3D view: the symbol's 3D shows alone, fitted in the window, where the view used to go empty. Exit Symbol brings the whole drawing back, seen as it was.
- Polylines with holes, as Vectorworks' Clip Surface makes them, leave their holes open: what is under them shows through, on screen and in PDF exports, where the holes used to fill again.`,
    "solids",
  ),
  release(
    "2026-11-26T12:10:00Z",
    "start-screen",
    "A new start screen",
    `Rodeo opens on a new start screen: open a file on one side, and see what Rodeo can be on the other.
- Work like the app you know: a picture of each layout (Rodeo, Archicad, AutoCAD, Illustrator, Revit, Rhino, SketchUp, Vectorworks). Click one and Rodeo rearranges itself, as View › Work Like does.
- The first time you open another application's file, a small card offers that application's layout: "Used to Revit?".
- A free account, one click away on the start screen, with what it adds: cloud drawings, version history, share links and embeds, editing together.
- Signing in no longer costs you an open drawing. Google's pages open in a small window, an emailed link opens in its own tab, and the editor signs in by itself.
- Not signed in, with work under way? A card offers to save the drawing to the cloud. Closing it puts it off for a week.
- Sign in is on the first row of every Work Like layout, and the newest releases show on the start screen once you are signed in.`,
    "start",
  ),
  release(
    "2026-11-26T12:00:00Z",
    "work-like-illustrator",
    "Work Like Illustrator",
    `View › Work Like › Illustrator lays Rodeo out the way Adobe Illustrator is laid out, for people who draw in Illustrator.
- Illustrator's dark window and menus: File, Edit, Object, Type, Select, Effect, View, Window and Help, each holding the Rodeo commands that do the same job, under Illustrator's names (Bring to Front, Create Outlines, Fit Artboard in Window).
- A column of tools down the left, sorted as Illustrator's Getting Started toolbar sorts them, with more tools behind each small triangle and All Tools behind the … at its foot.
- Fill and Stroke at the foot of the tools: X, Shift+X and D work as in Illustrator, on the selection or on what you draw next.
- Properties, Layers and Libraries on the right, with Illustrator's Layers panel: eyes, locks, colours and the current layer's corner mark.
- Illustrator's keys: V, A, P, M, L, T, R, O, Ctrl+G, Ctrl+2, Ctrl+3, Ctrl+] and the rest.
- Sheet layers are artboards: white on a dark canvas, with the zoom, the view's rotation and artboard arrows in the status bar at the foot.
- In other languages, the tools have the names Illustrator's own version gives them there.`,
    "workspace",
  ),
  release(
    "2026-11-23T12:12:00Z",
    "convert-pages-languages",
    "The converter in your language",
    `The converter's and file viewers' pages are now in all 17 of Rodeo's languages, at addresses such as rodeo.build/de/convert and /ja/viewer/rvt.
- Each conversion's page and each viewer's page is translated: the steps, what comes across, the limits and the questions.
- The converter starts in the page's language, and a list under each page links to it in the other languages.
- File › Convert Files… opens the converter in the interface's language, and an English page links to the page in yours.`,
    "language",
  ),
  release(
    "2026-11-23T12:11:00Z",
    "user-guide-on-site",
    "The user guide on rodeo.build",
    `The user guide now has its own pages at rodeo.build/guide, with every page one click from the side menu.
- Help › User Guide and the start screen's footer open it.
- Each page has its contents on the right, next and previous links at the bottom, and works on a phone.
- The converter has a page for each kind of file it opens, such as rodeo.build/viewer/vwx and /viewer/dwg, and each conversion's page says what comes across and what doesn't.`,
    "sheet",
  ),
  release(
    "2026-11-23T12:10:00Z",
    "convert-previews-reports",
    "Before and after pictures in the converter",
    `The converter shows each file before and after it is converted, so you can see it came out right before you download it.
- Each file has a small picture of the original and one of the converted file, made by reading the converted file back in. If it doesn't open again, the picture says so.
- A line compares the two: objects and layers before and after.
- Click a picture to see it large, and switch between Original and Converted in 3D or in plan.
- Does it look right? Answer under each file. Report a problem sends the file and the pictures to us, so we can fix the converter. You see everything that goes before you send it.`,
    "filecheck",
  ),
  release(
    "2026-11-23T12:09:00Z",
    "doors-windows-any-wall",
    "Doors and windows in any wall",
    `The Door and Window tools now cut their own openings, so a door or window of any size goes into any straight wall.
- Click a wall with the Door or Window tool to set one in it. Preferences holds its kind and size: 15 door configurations and 10 window sashes. The drawing needs no door to copy, and the wall can already hold others.
- The wall opens in plan and in 3D, and the door or window is drawn from its parameters: frame, leaf and swing, glazing, sashes, sill and trim.
- Change its width, height or kind in Object Info and it is drawn again, with the opening recut to fit.
- Drag it along its wall, or onto another wall. Flip it to the other side or swap its hinge. Duplicate it, delete it, or take it out of the wall: the wall closes behind it. Each is one undo step.
- Doors and windows in Vectorworks drawings move, flip, copy and delete the same way.
- Round walls aren't covered yet, and where a component of a wall can't be rebuilt in 3D a message says so. None of this has been opened in Vectorworks.`,
    "door",
  ),
  release(
    "2026-11-23T12:08:00Z",
    "space-objects",
    "Rooms are Space objects, with finishes and a 3D volume",
    `A room is now the same Space object Vectorworks makes, so Rodeo reads the rooms in your Vectorworks drawings and shows their data in Object Info.
- Object Info shows a Space's name, number, occupancy, department, heights, net and gross area, perimeter, volume and its floor, base, wall and ceiling finishes, and edits them.
- The Space tool and the Space Planning commands make Space objects. A room found from walls follows them: move a wall and the room reshapes, its areas with it, in the same undo step.
- Show 3D Volume draws the room's volume in 3D.
- A room's label can show its area, dimensions, occupancy and volume, and Label Fields… adds finishes and other fields. The label follows the data.
- AEC › Space Planning › Colour Spaces… colours rooms in plan and 3D by occupancy, department, name or finish.
- Convert to Space Objects turns the grouped spaces of earlier Rodeo drawings into Space objects, keeping their data.
- Rooms in a Revit model come in as Space objects, and Export IFC writes each Space as an IfcSpace with its areas, volume and finishes.
- Finish plans that colour by a record field, as Vectorworks 2025 and 2026 drawings have them, now show on sheets.
- Not yet opened in Vectorworks. The guide's Architecture page lists the limits.`,
    "walls",
  ),
  release(
    "2026-11-23T12:07:00Z",
    "live-schedules",
    "Schedules that follow the drawing",
    `Door, window and room schedules now keep themselves up to date.
- Tools › Reports › Create Schedule… makes a door, window, room or room finish schedule in one step, in a new drawing too, and can place it on a sheet.
- A schedule follows the drawing: widen a door, add a window or rename a room and its line changes with it, as part of the same undo step.
- Schedules made in Vectorworks follow the drawing as well, where Rodeo can read what they ask for.
- The worksheet editor takes formulas (=B2*C2, =SUM(D2..D9), =COUNT of the objects that meet criteria) and database rows, with columns you choose, sorting, and one line per kind with a count.
- Rows and columns can be added and deleted, and a worksheet shown on any layer with Worksheet on Drawing….
- Export Worksheet… works the worksheet out again first, to CSV, Excel and the rest.
- Some formulas (those with + or SUM, say) are saved for Vectorworks as their values, because the file's codes for them aren't known yet. Rodeo keeps the formula and goes on working it out.`,
    "records",
  ),
  release(
    "2026-11-23T12:06:00Z",
    "texture-mapping",
    "Texture mapping, and textures you can make and edit",
    `Textures are laid the way each object says, and can be moved on a face by hand.
- Objects set to their class's texture now show it. Rodeo had "class texture" and "none" the wrong way round, so many cabinets, walls and fittings were plain.
- Object Info's Render tab names each part (Overall, an extrude's Top, Bottom and Sides, a wall's sides and components) and sets its Map Type: Auto-Align Plane, Plane, Surface UV, Perimeter, Cylinder or Sphere, with flip, repeat and radius.
- An extrude's top, bottom or sides can take a texture of its own.
- In the 3D view the Attribute Mapping tool picks a textured face: drag to slide the texture, and drag its handles to turn and scale it.
- An image set to show once on a panel (a sign, an appliance front) shows once, where it was a small repeating tile.
- A plant's trunk and leaves each show their own texture.
- Resources makes a texture from a colour or an image, and edits one: its size, colour and each shader's settings.
- Realistic, Path Traced, Render Image and the SketchUp and USD exports place textures the same way.
- Path Traced no longer shows texture images upside down where the browser has WebGPU.
- Where exactly a repeat starts can differ from Vectorworks, which doesn't publish how each map type is worked out. Decals, and picking one face of a solid, aren't done yet.`,
    "paint",
  ),
  release(
    "2026-11-23T12:05:00Z",
    "marionette-and-drawing-scripts",
    "Marionette networks and a drawing's own scripts, to read",
    `Rodeo now reads two kinds of script a Vectorworks drawing holds.
- Select a Marionette node or Marionette object: Object Info shows its ports and typed values, and View Script… opens its Python script. Tools › Plug-ins › Marionette Nodes… lists a drawing's networks.
- Script palettes kept in a drawing show in Window › Script Palettes, marked as kept in the drawing. Double-click a script to run it, or copy it to your own palettes to edit it.
- Marionette networks aren't run yet, so a Marionette object stays as Vectorworks last drew it.
- Scripts in a drawing are read only, and Rodeo has seen just one such drawing so far, with a Python script.`,
    "code",
  ),
  release(
    "2026-11-23T12:04:00Z",
    "more-vectorworks-plug-ins",
    "Many more Vectorworks plug-ins and scripts run",
    `Rodeo knows more than twice as many of Vectorworks' script calls: about 1,160, up from 490. Of 141 public plug-ins and scripts we tried that don't check for a Vectorworks licence, 35 ran to the end before and 89 do now.
- Path objects: draw one by clicking its corners with the Plug-in Insertion tool, and move its corners and control points with Reshape.
- Tools that handle their own events get a bar with their modes and take their clicks in the drawing.
- A plug-in keeps the files installed with it: its own Python packages, settings files, Vectorscript include files and the strings in its .vwr.
- Dialogs gain list browsers, sliders, tree controls and symbol menus, and follow each keystroke.
- Scripts can model in 3D (extrudes, sweeps, solids), draw walls, make record formats, symbols and worksheets, read a file you choose and hand files back as downloads.
- Vectorscript: WITH, lengths written as 1.75in or 300mm, and every call's by-reference parameters.
- Still out of reach: plug-ins whose script is encrypted, plug-ins that check a Vectorworks licence, objects set into walls, and about two thirds of Vectorworks' calls. A plug-in that needs one says which.`,
    "plug",
  ),
  release(
    "2026-11-23T12:03:00Z",
    "desktop-app",
    "Rodeo as a desktop app",
    `The whole editor in its own window, for macOS, Windows and Linux, with no browser or account needed.
- Download it from the releases page on GitHub (look for "Rodeo desktop"): a .dmg for Mac, a setup .exe for Windows, a .deb or an AppImage for Linux.
- It works with the network off: it opens, edits, saves and renders drawings, runs scripts and imports every format the web editor does.
- Save writes back to the same file. Open Recent and the start screen list recent files, and double-clicking a .vwx file opens it in Rodeo.
- Autosave copies drawings of any size; a drawing of 256 MB or more is copied at most every 15 minutes.
- Updates are offered, never forced: Help › Check for Updates… looks for a newer version, and the weekly check can be turned off.
- Not in the app: sign-in, cloud drawings, editing together, sharing, agents, AI Render and the Gallery. They run on rodeo.build.`,
    "desktop",
  ),
  release(
    "2026-11-23T12:00:00Z",
    "vectorworks-2018-2019",
    "Vectorworks 2018 and 2019 drawings open",
    `Files saved by Vectorworks 2018 and 2019 open. Rodeo refused them before, with a message about the file's records.
- The whole drawing comes in, 2D and 3D: lines, shapes, text, dimensions, dashed lines, hatches, groups, symbols, plug-in objects as drawn, extrudes and solids, images, worksheets, layers, sheets with their viewports, and classes.
- That includes a file a newer Vectorworks exported for 2018.
- The data attached to objects (record fields, plug-in settings) and wall and slab styles aren't read yet.
- Saving writes a new file in the current Vectorworks format, so the original stays as it was.`,
    "plan3d",
  ),
  release(
    "2026-11-22T12:02:00Z",
    "sheets-viewports",
    "Page Setup on new sheets, and viewports that copy",
    `Fixes from this week's reports.
- Page Setup works on sheet layers made in Rodeo. A new sheet layer starts with a page: ISO A3 landscape in a metric drawing, Tabloid in an imperial one.
- Viewports can be duplicated, copied and pasted, and copied with Move by Points and Duplicate Array. A viewport pasted into another drawing needs the layers and classes it shows to be there.
- Scale Objects and Flip leave viewports as they are and change the rest of the selection: a viewport's size follows its scale and crop.
- A phone or tablet that runs out of memory building a big drawing's 3D now says so, and 2D keeps working.`,
    "sheet",
  ),
  release(
    "2026-11-22T12:01:00Z",
    "move-by-points-typed",
    "Move by Points takes typed distances",
    `Move by Points works the way it does in Vectorworks.
- After the first click the data bar shows ΔX and ΔY. Type a number, or press Tab, to enter an exact distance, then press Enter.
- Typing a number after the first click no longer switches the mode or the tool.
- Five modes, on keys 1 to 5: Move, Move and Duplicate (with a number of copies), Copy Multiple, Distribute (copies spread evenly between the two points) and Reference Point (the clicked point lands on a reference point plus an offset).`,
    "snap",
  ),
  release(
    "2026-11-22T12:00:00Z",
    "vectorworks-2016-2017",
    "Vectorworks 2016 and 2017 drawings open",
    `Files in the Vectorworks 2016 and 2017 formats open, where Rodeo refused them and asked for a copy saved from 2018 or newer, or opened them empty.
- Vectorworks 2017: the whole drawing comes in, 2D and 3D: lines, shapes, text, dimensions, dashed lines, groups, plug-in objects as drawn, meshes, extrudes and solids, layers, sheets with their viewports, and classes.
- That includes a file a newer Vectorworks exported for 2017.
- Vectorworks 2016: lines, polygons, polylines, symbols, plug-in objects as drawn, layers and classes come in, and extrudes and sweeps in 3D.
- Images, worksheets, textures and the data attached to objects aren't read yet from either.
- Saving writes a new file in the current Vectorworks format, so the original stays as it was.
- Files saved by Vectorworks 2014 and 2015 haven't been tested. One that is laid out another way is still refused, and the message says its year and why.`,
    "plan3d",
  ),
  release(
    "2026-11-20T12:02:00Z",
    "steadier-sign-in-downloads-tracing",
    "Sign-in emails, cloud downloads and path tracing hold up better",
    `Fixes from this week's error reports.
- Sign-in links: when the mail service doesn't answer, Rodeo tries again within seconds, where it used to wait two minutes and then fail. If the email still can't be sent, it says so and asks you to try again in a minute.
- Cloud drawings: a download that is cut off part way (Safari's "Load failed") carries on from where it stopped, up to three tries, and says the connection dropped if it still can't finish.
- Path Traced view: when the graphics card can't run the WebGPU tracer (a very large model, an older card, a driver that stops), the view carries on with the WebGL tracer.
- Render Image: a path-traced picture WebGPU can't draw is tried once more with WebGL before Rodeo gives up.
- Empty files: a file of 0 bytes, usually a cloud-folder placeholder that hasn't downloaded yet, gets a message saying that.`,
    "cloud",
  ),
  release(
    "2026-11-20T12:01:00Z",
    "3mf-import",
    "3MF files open",
    `Rodeo reads 3MF, the format 3D printing slicers save.
- Open one with File › Import › Import 3MF…, File › Open, or by dropping it on the window.
- Models from Bambu Studio, OrcaSlicer, PrusaSlicer and other 3D printing tools come in at their real size, each object where the build plate puts it, with its colours.
- Supports and other non-printing objects are left out. Textures aren't read yet.
- The converter and the command line read 3MF too.`,
    "solids",
  ),
  release(
    "2026-11-20T12:00:00Z",
    "doors-windows-in-walls-roof-textures",
    "Doors and windows sit in their walls, and roofs show their tiles",
    `Three reports about drawings that looked wrong in 3D.
- Vectorworks doors and windows: the hidden shapes Vectorworks cuts each wall opening with were drawn as large solid blocks over every door and window. They are left out now, so each door and window shows in its opening.
- Vectorworks roofs: a roof built from layers shows each layer's texture, so shingles, tiles or standing seam show on top where the roof came in white.
- Revit doors and windows: one whose shape Rodeo can't read yet is drawn within its wall's thickness, where its stand-in box used to stick out of the wall on both sides (walls that run along the drawing's X or Y).`,
    "door",
  ),
  release(
    "2026-11-13T23:50:00Z",
    "work-like-side-by-side",
    "Work Like: side by side with each application",
    `The looks were laid beside each company's own pictures of its window and moved closer where they differed, and more of their words come in your language.
- AutoCAD's Home tab is laid out as AutoCAD's: Modify in its columns, Rectangle, Ellipse and Hatch as icons, Linear with the other kinds of dimension, and an arrow in the Properties panel's corner.
- Draw ▾ and Modify ▾ drop the rest of their tools below the panel, as AutoCAD's panels do (Point, Spline, Revision Cloud; Join, Break, Align).
- Rhino's viewports are Top, Perspective, Front and Right, as its 4View lays them out; its sidebar is four tools across, its command area keeps two lines of history, its OSnap list is plain check boxes and its status bar shows the pointer's X, Y and Z.
- Archicad's Toolbox starts with Arrow and Marquee and folds into Design, Document and More; its toolbar has Archicad 28's Undo, Redo, Pick Up and Inject Parameters, Grids, Measure, Group and editing tools.
- SketchUp's 3D view has SketchUp 2026's blue sky and grey ground. Its Default Tray closes from the × on its title bar or on each section, a right-click on the title bar brings sections back, and Scenes holds the saved views.
- More of the applications' own words in your language: Rhino's toolbar tabs, menus and commands (German "Kurven", "Verrunden"), Revit's building-systems words ("Luftkanal", "Rohr"), AutoCAD's status bar ("Fangmodus") and Archicad's menus and Toolbox ("Werkzeugkasten").
- Where an application isn't made in your language (Revit, SketchUp and AutoCAD in Dutch, Turkish, Ukrainian, Indonesian and Vietnamese), its look keeps its English words, as the version people there use.`,
    "workspace",
  ),
  release(
    "2026-11-13T23:30:00Z",
    "work-like-ribbons",
    "Work Like: ribbons, toolboxes and menus in your language",
    `In a language other than English, the looks' ribbons, toolboxes, tools and menus now use the words of that application's own version in your language.
- AutoCAD's and Revit's ribbon tabs, panels and buttons come from Autodesk's help in German, French, Spanish, Italian, Japanese, Korean, Polish, Portuguese, Russian and Chinese (German AutoCAD "Start", "Zeichnen", "Linie"; Japanese "ホーム", "作成", "線分"; German Revit "Architektur", "Ingenieurbau", "Geschossdecke").
- AutoCAD's viewport label names the visual style as that version does ("[2D-Drahtkörper]").
- Archicad's Toolbox and menus, SketchUp's tools and menus and Rhino's commands and menus use their localised words (Japanese Archicad "壁", "スラブ"; German SketchUp "Radiergummi"; French Rhino "Polyligne").
- A word with two senses keeps both: Japanese AutoCAD's View tab is "表示" and its View panel "ビュー"; Archicad's Window tool is "窓" while its Window menu keeps its menu word.
- Leader in the AutoCAD and Rhino looks is a leader line in every language (in seven it read as the text before a note).`,
    "workspace",
  ),
  release(
    "2026-11-13T21:30:00Z",
    "work-like-words",
    "Work Like: each application's words, in your language too",
    `The looks now use more of each application's own words, and in other languages the words that application's own version uses.
- AutoCAD's command-line prompts and status bar come out as its German, French, Spanish, Italian, Japanese, Korean, Polish, Portuguese, Russian and Chinese versions write them (French "Choix des objets:", Japanese "基点を指定:").
- Revit's ribbon and SketchUp's tools and status bar use their own localised words where their help gives them (German Revit "Erstellen", German SketchUp "Hand").
- Rhino's status bar and OSnap panel use the words of its German, French, Spanish, Italian, Japanese, Korean and Chinese versions (German "Ofang", "Punkt", Japanese "作業平面").
- Revit's status bar says "Click to select, TAB for alternates, CTRL adds, SHIFT unselects." and its door prompt; Archicad's says "Click an element or draw a selection area." and "Enter first node of PolyWall", and writes the other steps as sentences.
- Pan now reads as the view tool in every language (it read as a screw head); the screw tools call that head Pan Head.`,
    "workspace",
  ),
  release(
    "2026-11-13T20:30:00Z",
    "draw-in-3d",
    "Draw in the 3D view",
    `Rodeo's drawing tools now draw in the 3D view, on the ground, and the SketchUp look opens in 3D as SketchUp does.
- Line, Rectangle, Circle, Arc, Polygon and the other 2D tools draw on the active layer's plane where you click in the 3D view, with their preview, snapping and the data bar.
- Extruded Rectangle, Cylinder, Sphere and Cone draw their bases there too, and Push/Pull raises what you drew.
- While a drawing tool is chosen, the middle button orbits and 2D objects show as lines on their layer's plane.
- The SketchUp look opens a drawing in one 3D view in perspective, with its sky and axes; 3 goes to the plan and back.`,
    "plan3d",
  ),
  release(
    "2026-11-13T18:50:00Z",
    "work-like-bars",
    "Work Like: each application's own bars, and Copy as they copy",
    `Revit, Archicad and SketchUp lose Rodeo's Mode bar, and Move and Copy work from a base point as in AutoCAD and Rhino.
- Revit: the Options Bar shows a tool's choices as labelled drop-downs (Marquee: Rectangle).
- Archicad: the Info Box shows captioned panels (Main, then the tool's choices), and a status bar at the foot says what to do next.
- SketchUp: the status bar has Geo-location, Credits, Sign in and the Instructor, then what to do next in sentences, and Lasso sits beside Select.
- AutoCAD: COPY asks for a base point and places a copy at each point you click until Enter; the command line has Close, Customize and Recent Commands, and the tabs start with Start.
- Rhino: Copy copies as AutoCAD's does, and the status bar shows x, y and z.
- Ortho now also keeps a dragged selection level or upright, and Move by Points has a Copy Multiple mode.`,
    "workspace",
  ),
  release(
    "2026-11-13T12:40:00Z",
    "work-like-frames",
    "Work Like: closer to each application, and Lock, Ortho and Make 2D",
    `Rhino's and AutoCAD's frames now match theirs more closely, and Rodeo has the commands their users reach for that it lacked.
- Modify › Lock and Unlock, View › Ortho (F8), the Cylinder and Torus tools, and Modify › Convert › Make 2D Drawing, in every look and in Rodeo's own.
- Rhino: the Drafting and Window menus, the OSnap panel, viewport title tabs and the tabs under the views, its status bar, and a grid in every viewport.
- AutoCAD: opens with no palettes, with the [-][Top][2D Wireframe] controls, the navigation bar, the UCS icon, Ortho Mode in the status bar and "Type a command".
- AREA, LIST, Area, Length and What print their answers in the command line; DIMRADIUS, DimAngle and the other dimension kinds start the Dimension tool in that kind.
- SketchUp: the Default Tray, and red, green and blue axes with its sky.
- More of each application's keys: Ctrl+L, Ctrl+H and Ctrl+G in Rhino, Ctrl+1 in AutoCAD and Revit, ZE and PN in Revit, Ctrl+D and Ctrl+E in Archicad.`,
    "workspace",
  ),
  release(
    "2026-11-13T12:30:00Z",
    "rhino-sites",
    "Rhino files for whole sites",
    `Export Rhino 3DM now writes a drawing that reaches more than 100 m from its origin, such as an imported site, in metres, as Rhino advises for models that big.
- In a millimetre model kilometres across, Rhino's Make2D, booleans and intersections can leave objects out.
- A site model's contours go out as lines at their heights, named by them, so Make2D and plan views in Rhino show the terrain.
- Drawings within 100 m of their origin still go out in millimetres.`,
    "site",
  ),
  release(
    "2026-11-13T12:20:00Z",
    "work-like-commands",
    "Work Like: typed commands and icons you can tell apart",
    `Rhino's and AutoCAD's command lines now take what their users type, and every look but Vectorworks has coloured icons.
- Zoom, then E for extents, works; so do Rhino's _Line and -Layer forms, a command's first letters, and options in brackets you can click or type.
- Points and distances typed as 10,20, @5,0, 10<45 or a single number go into the running tool.
- Move, Copy, Join, Boolean Union and the other commands on objects ask you to select them first, then Enter runs them.
- Layer tables in Rhino, AutoCAD and SketchUp, Revit's Project Browser and View Control Bar, Archicad's Project Map and Quick Options, AutoCAD's Model and layout tabs.
- Rhino's viewports are named Top, Front, Right and Perspective, with red and green axes; Revit, Archicad and SketchUp draw no grid.
- The icons are drawn for Rodeo, one picture per command, in each application's colours.`,
    "workspace",
  ),
  release(
    "2026-11-13T12:10:00Z",
    "work-like",
    "Work like the application you know",
    `View › Work Like lays Rodeo out as Archicad, AutoCAD, Revit, Rhino, SketchUp or Vectorworks, so you can start in the one you already use.
- The menu bar, the words for things, the palettes and where they sit follow the application you choose: Properties and the Project Browser in Revit, Entity Info and Tags in SketchUp, Blocks in AutoCAD.
- Revit and AutoCAD get their ribbon and Quick Access Toolbar, with Revit's Modify tab for what is selected.
- Rhino and AutoCAD get a command line: type LINE or L, then Enter. Enter again repeats it.
- SketchUp's single-letter keys, Revit's two-letter shortcuts and the function keys work as they do there, and the mouse orbits and pans the 3D view as each application's does.
- Every button runs Rodeo's own tools. View › Work Like › Rodeo goes back.`,
    "workspace",
  ),
  release(
    "2026-11-13T12:00:00Z",
    "rhino-flat-surfaces",
    "Flat surfaces in Rhino",
    `Export Rhino 3DM now writes anything that lies flat as a flat surface, so Rhino shows its outline and not every triangle.
- Water, green spaces, paths and roads from Import Site Context with Terrain off go out as flat surfaces, holes and all.
- Other flat pieces, such as 3D polygons, go out the same way, a surface for each separate part.
- With Terrain on, ground, roads and water follow the land, so they still go out as meshes.`,
    "site",
  ),
  release(
    "2026-11-12T12:30:00Z",
    "render-layers",
    "Renders in layers, for Photoshop",
    `Turn on Separate layers in Render's Output tab and each picture also comes with layers that line up with it, as one layered PSD or a zip of PNG files.
- Material colours and Object colours give every material or object a flat colour of its own, so the magic wand picks it out in one click.
- Shadows, Ambient occlusion and Lines go over the picture in Multiply; Base colour, Depth, Normals and a Sky mask are there too.
- In the PSD the picture is at the bottom and the layers over it are hidden: turn on the ones you want.
- The render viewer shows each layer (press L to go through them) and saves them with Save layers.`,
    "layers",
  ),
  release(
    "2026-11-12T12:20:00Z",
    "rhino-solids",
    "Cleaner models in Rhino",
    `Export Rhino 3DM now writes buildings, extrudes, slabs and plain walls as closed solids, so Rhino shows them without triangle lines.
- Anything that stands straight up with a flat top and bottom goes out as a Rhino extrusion, courtyards and all, which you can edit, boolean and fillet as a solid.
- Everything else goes out as a mesh with four-sided faces where triangles lie flat together, and smooth shading that keeps sharp edges sharp.
- Roads, water and green spaces from Import Site Context go out as their 3D surfaces alone, without the plan outlines that drew long cut lines across islands.
- A 2D fill with holes goes out as its outline and each hole, without the cuts between them.`,
    "solids",
  ),
  release(
    "2026-11-12T12:10:00Z",
    "site-context-bigger",
    "Bigger Site Context areas when signed in",
    `Signed in, Import Site Context takes an area up to 10 km × 10 km, free, and brings it in as parts that line up.
- The parts are at most 2 km a side, imported one after another. The area line says how many there are, and each part is its own undo step.
- Signed out, an area is still up to 2 km × 2 km, and a bigger one shows a Sign In button.
- If a part can't be fetched, the parts before it stay in the drawing, and Import carries on from the part that stopped.
- When the OpenStreetMap server is busy, the import waits and asks again before it stops.
- Writing an import into the drawing is much faster: a town that took half a minute or more now takes a couple of seconds.`,
    "site",
  ),
  release(
    "2026-11-12T12:00:00Z",
    "site-context-ground",
    "Roads, water and trees in 3D",
    `Import Site Context now lays roads, paths, water and green spaces on the ground in 3D, and stands a tree at each tree.
- Water, green spaces and squares follow the ground of the site model. Roads, paths and railways are strips as wide as they are.
- Each one is a group: Top/Plan shows its outline as before, and 3D shows its surface.
- Water and green spaces show their colour in plan, where they were white, and a lake or lagoon leaves its islands out.
- An area imported before this has its roads, water and trees flat: delete its layers and import it again to have them in 3D.`,
    "site",
  ),
  release(
    "2026-11-11T12:40:00Z",
    "site-context-3d",
    "Site Context in 3D, saved with the drawing",
    `File › Import › Import Site Context… now puts real 3D into the drawing, and bigger places come in as parts that line up.
- Buildings stand as extrudes at their height from OpenStreetMap, each on the ground under it. The message at the end says how many have no height there and stand at 6 m.
- The terrain is a site model, with its contours every 1, 2, 5 or 10 m in metres above sea level, in plan and in 3D.
- Choose one layer with a class for each kind, or a layer for each kind: terrain, buildings, roads, paths, rail, water, green spaces, trees and facilities.
- The drawing's georeferencing places each import, and the first one sets it. Earlier imports show on the map and a new area snaps to their edges, so a place bigger than 2 km comes in as parts that meet, each building once.
- What was a 3D preview that left with the page is now in the file, so it saves, opens again and renders like the rest of the drawing.`,
    "site",
  ),
  release(
    "2026-11-11T12:30:00Z",
    "feedback-fixes",
    "Keys in fields, textures on stands, files that wouldn't open",
    `Fixes from your reports and feedback.
- Shortcuts with ⌘ or Ctrl work while a field in Object Info or the Attributes palette has focus: ⌘Z undoes the last change, ⌘D duplicates, and so on. A field keeps select all, copy, cut and paste, and its own undo while you are still typing in it.
- Tab and Shift+Tab move from field to field in Object Info, also after a change draws the panel again.
- Textures placed by a box on extrudes (an exhibition stand's logo panels and banners) show their pictures the right way round, and truss lacing made of round tubes shows in 3D.
- Opening a picture (JPEG, PNG, GIF, WebP, BMP) from File › Open places it in a new drawing, also on iPad and iPhone; a HEIC picture says to save it as JPEG or PNG.
- A drawing whose layer can't be read still opens, with that layer named "Layer n", and a drawing that fails to open leaves the one you had open as it was.
- A file from an older Vectorworks that stops reading says where it stopped or which year it was saved in, not "bad chunk". Archicad files older than 17 name their version.
- When a reader stops on a Revit, Archicad or other file, the message says so and asks for the file in a bug report.`,
    "filecheck",
  ),
  release(
    "2026-11-11T12:20:00Z",
    "rigging-3d",
    "Trusses, pipes and rigging stand in 3D",
    `Straight Truss, Curved Truss and Lighting Pipe now draw in 3D as well as in plan, hung at a Height above the layer (6000 mm by default).
- A truss's chords, bars and lacing are tubes in the same sections as its plan, and a pipe is a tube its diameter across. Each goes into a group with its plan, so Top/Plan looks as it did.
- Truss Junction places a 2-way corner, 3-way tee, 4-way cross or 6-way cube block, as wide as the truss, with its chords out along each way.
- Base Plate places a plate on the layer, and Truss Tower a tower of the truss's section standing on one to a Height.
- A Rodeo Instrument shows a body in 3D: a yoke and can, or a moving head on its yoke, hung by its yoke from its Height (a pipe's, when placed on one), turned as its beam is and tilted to its focus. Below 1 m it stands on its yoke.`,
    "solids",
  ),
  release(
    "2026-11-09T12:10:00Z",
    "timelapse-scrub-edits",
    "Editing after scrubbing the timelapse",
    `Scrubbing through a drawing's timelapse no longer trips up the edit that follows.
- The timelapse rebuilds past states from the drawing's own records, and it could leave the open drawing looking for those records where the replay had put them. The next edit could then fail with an error or change the wrong object. Each drawing now keeps track of its own records.`,
    "records",
  ),
  release(
    "2026-11-09T12:09:00Z",
    "edits-keep-reads",
    "Big drawings keep up with each edit",
    `After an edit, the palettes no longer read the whole drawing again for what the edit didn't touch.
- Symbols, resources, line types, record formats, stories, cameras and each layer's lights are read again only when an edit reaches them. Moving one object in a drawing of 760,000 records updates the palettes in about 25 ms rather than 165, and the moved object shows in about a quarter of a second rather than nearly 0.4.
- A lighting device made part of a symbol keeps its own colour, brightness and aim in 3D and in renders, where it used to show as a plain lamp, switched off.`,
    "speed",
  ),
  release(
    "2026-11-09T12:08:00Z",
    "safer-saving",
    "Safer saving, restoring and recovery",
    `Seven fixes contributed by BIM4GIB, so work isn't lost when something goes wrong.
- A save that stops partway leaves the file as it was, rather than writing an empty drawing.
- Every open drawing with unsaved changes, in background tabs too, keeps its own copy in the browser for after a crash, and copies no one recovers are cleared after seven days.
- Changes made while Save downloads a copy stay unsaved, so the next save includes them.
- Restoring an older cloud version that can't be saved keeps the live session's changes, and everyone reloads only once it has saved.
- If someone else's change can't be applied in a shared drawing, editing together stops with a message, rather than the copies drifting apart.
- Credit set aside for a cloud render is no longer held again by each agent request, which could leave credit looking used up.
- A file cut short is refused with a clear message.`,
    "cloud",
  ),
  release(
    "2026-11-09T12:07:00Z",
    "plants-grid-arcs",
    "Plants drawn whole, a faster Visibility Grid, and arcs that fit",
    `Three fixes from work that was finished but not yet out.
- Image props whose panels take the prop's texture, as many plant symbols do, show the picture once across each panel in 3D, instead of tiled into a grid of tiny copies.
- The Visibility Grid sets a whole row or column of cells as one edit, so painting it on a big drawing takes a moment rather than minutes.
- Zoom to fit, selection boxes and what the view draws go by the part of an arc that is drawn, not its whole circle, so a short arc of a huge circle no longer pushes the view far out.`,
    "grid",
  ),
  release(
    "2026-11-09T12:06:00Z",
    "pdf-pictures",
    "Pictures in PDFs come in",
    `Import PDF brings in a page's pictures, so a floor plan saved as a picture inside a PDF no longer comes in empty.
- Each picture is placed where it lies on the page, beneath the line work and text.
- A new blank drawing can take pictures too: Import Image and Import PDF used to refuse in one.`,
    "sheet",
  ),
  release(
    "2026-11-09T12:05:00Z",
    "revit-handrails",
    "Revit railings keep their handrails",
    `Railings from Revit come in with their top rails and handrails in many more cases.
- Railings whose posts, balusters or panels were drawn without the rail along their top now have it: Rodeo sweeps each rail from Revit's records and adds it.
- Handrails whose type rounds their corners come in rounded, and round and oval rails that turn down at their ends follow their returns, so more stair railings that were see-through boxes are drawn whole.`,
    "furniture",
  ),
  release(
    "2026-11-09T12:04:00Z",
    "dwg-big-drawings",
    "Big DWG drawings come in, and fast",
    `DWG and DXF drawings of up to 500,000 objects now come in, where the import stopped at 100,000, and big ones come in many times faster.
- A drawing of 300,000 objects opens in a few seconds, and a drawing of 57,000 that held the page for 15 seconds opens in about one. A bar shows while a big file is read.
- An arc so shallow it looks straight, drawn round a centre kilometres away, comes in as a line, so the view no longer zooms out until the drawing disappears.
- Ungrouping a group of hundreds of thousands of objects takes seconds rather than most of a minute.`,
    "speed",
  ),
  release(
    "2026-11-09T12:03:00Z",
    "revit-top-rails",
    "Revit railings come in with their top rails",
    `Railings from Revit that came in as see-through boxes because of their top rails are drawn whole.
- Revit keeps a top rail as a profile and the path it follows rather than as faces, so Rodeo sweeps the profile along the path, mitred where it bends, and adds it to the railing.
- A railing on a curved stair that Revit drew in full is drawn too, where Revit's box stands above it: the railing's own records say where its highest rail ends.`,
    "furniture",
  ),
  release(
    "2026-11-09T12:02:00Z",
    "revit-curved-parts",
    "Curved stairs and fittings from Revit drawn in full",
    `More of a Revit model comes in as Revit draws it the moment it opens, rather than as see-through boxes: curved stairs, fittings with curved shells, and windows turned on plan.
- Curved and spiral stair runs, their stringers and the railings that follow them are drawn from the stair's own faces.
- Toilets, taps, a vase, a dryer and other fittings whose shells curve into fillets are drawn from the mesh Revit saved for them.
- A window turned on plan is checked against its own lines in its own direction, so frames with deep head mouldings come in.
- The note after opening counts boxes exactly: a stair drawn by its runs isn't counted, and parts already drawn in full aren't counted again by the slower pass that follows.`,
    "furniture",
  ),
  release(
    "2026-11-09T12:01:00Z",
    "cad-parts",
    "Import SolidWorks, Inventor, FreeCAD, Fusion 360, NX and Creo parts",
    `Parts from six mechanical CAD apps come in from their own files, without exporting STEP first: File > Import > Import CAD Parts…, or drop a .sldprt, .ipt, .FCStd, .f3d or .prt on the window.
- The part comes in as a STEP model does: in millimetres, as a group named after the file and its app.
- Each app's reader downloads only when you import its first file, and the drawing stays usable while it reads.
- Assemblies and CATIA files aren't read yet: Rodeo says to export STEP from the app instead.`,
    "gears",
  ),
  release(
    "2026-11-09T12:00:00Z",
    "parasolid-faces",
    "Curved solids drawn in full in 3D",
    `Solids with curved or free-form faces, which the 3D view showed with faces missing, are now drawn whole. Rodeo reads the Parasolid data Vectorworks saves with them.
- The view shows them at once with the faces their edges make, and fills in the rest a moment later, a batch of solids at a time, while you keep working.
- The file converter, on the web and the rodeo command line, waits for them, so its 3D exports include them.`,
    "solids",
  ),
  release(
    "2026-11-08T12:04:00Z",
    "revit-detail",
    "More of a Revit model drawn in full",
    `A Revit model now fills in more of its parts a moment after it opens: a spiral stair's railing, a laundry appliance and a run of doors that came in as see-through boxes are drawn as Revit shows them.
- The model opens as quickly as before. Rodeo then reads the file again in the background for the parts only a slower decode can draw, and swaps them in, keeping your view, with a note saying how many more came in.
- If you have already changed or saved the drawing by then, it stays as it is and the note says so: open the file again to get them.`,
    "walls",
  ),
  release(
    "2026-11-08T12:03:00Z",
    "render-studio",
    "Render Studio: a render workspace",
    `Rendering has its own workspace now. Press Render on the top bar: the 3D view stands alone in a realistic mode, the Render palette beside it, and a frame on the view shows exactly what the picture takes.
- The frame follows the size you choose (4K, square, 21:9, A4 and more) and names it. Along the bottom: the sun, the time of day, the date and a shutter that renders.
- The Render palette is in five tabs: Scene (presets such as golden hour, dusk or foggy that set the sky, sun and fog at once), Camera (shots, focal length, depth of field with a focus you click), Materials (search, or pick a material on the model), Look (one-click looks and the colour and effects), and Output (size, engine, quality, file).
- Renders queue in a tray instead of a window that waits: keep orbiting and editing while they run, render again, and finish or cancel each one.
- The finished pictures open in a full-window viewer: zoom and pan, step through the session's pictures, compare, restyle, copy or save.
- Esc or Done leaves Render Studio and puts the palettes back as they were.`,
    "camera",
  ),
  release(
    "2026-11-08T12:02:00Z",
    "dwg-solids-xrefs",
    "DWG multileaders, xrefs and 3D solids come in",
    `The parts of a DWG that used to be left out now come in: multileaders, the drawings it references, and its 3D solids.
- A multileader comes in as its leader lines, landing and arrowheads, with its text or block.
- External references (xrefs) are drawn from their own files, their layers becoming classes named like AutoCAD's, SITEPLAN|WALLS. Drop the files with the drawing, or choose them when the import asks; Import Without Them leaves them out.
- 3D solids, regions and bodies come in as meshes in their colour, in a group of their own, and Top/Plan shows them from above. 3D faces, polyface and polygon meshes and MESH objects come in the same way.
- DXF files get all of this too, and so does the file converter.`,
    "solids",
  ),
  release(
    "2026-11-08T12:01:00Z",
    "step-iges-import",
    "Import STEP and IGES models",
    `Mechanical CAD models come in: File > Import STEP… and Import IGES…, or drop a .stp, .step, .igs or .iges on the window.
- Each assembly comes in as a group and each part as a mesh, both named as the file names them, in the colours of their faces.
- File > Open takes them too, into a new drawing when none is open.
- The file converter turns STEP and IGES into OBJ, GLB and STL, and STEP into IFC.`,
    "gears",
  ),
  release(
    "2026-11-08T12:00:00Z",
    "ai-render",
    "AI renders, and render engines from plug-ins",
    `An image model can now paint your 3D view and your Render Image pictures as finished renders, and plug-ins can add their own render engines, starting with Blender.
- AI Render is a new render mode (View › Rendering, or AI in the Render palette): when the view rests, an image model paints it as a finished render and the painting fades in over the Realistic picture. Pick a style (golden hour, overcast, dusk, snow, watercolour, a white card model and more), add your own words, and say how freely it may paint. Your building, its openings and the camera stay as they are.
- Render Image has an Engine field: choose AI, then whether it starts from the Realistic or the path-traced picture, the style and up to 4 variations. The cost shows before you render.
- The render viewer compares a picture with the one it started from, with a line that follows the pointer, and Restyle with AI… paints any picture again in another style.
- Plug-ins can add an engine to Render Image with openvwx.render.engine and get the picture or the model as glTF with the camera and the sun. integrations/blender in Rodeo's repository renders through Blender's Cycles or EEVEE on your computer.
- AI pictures are paid for from your AI credit and need you signed in.`,
    "paint",
  ),
  release(
    "2026-11-07T12:01:00Z",
    "live-path-tracing",
    "Path tracing while you move, and a material library",
    `Path Traced now stays path traced while you orbit and walk, and 34 scanned materials make surfaces look real.
- While the view moves, the path tracer keeps tracing at a lower resolution and steadies the picture with what it saw before, instead of switching to the Realistic picture.
- Where the browser has WebGPU (recent Chrome, Edge and Safari), the path tracer runs on it, denoised by Open Image Denoise, a neural denoiser that keeps edges and textures sharp. Render Image uses it too. Other browsers keep the WebGL path tracer.
- The Render palette's Materials list has a Library field: pick wood, brick, stone, concrete, plaster, tile, metal, paving, ground, roofing or fabric, with real-size colour, bump and roughness maps, then set its scale and bump. Match library materials does every guessed material at once.
- The Quality section picks the path tracer (Auto, WebGPU or WebGL) and what shows while the view moves.`,
    "sphere",
  ),
  release(
    "2026-11-07T12:00:00Z",
    "cursors",
    "The right cursor in 3D and the panels",
    `The pointer no longer turns into a hand all over the 3D view and the panels.
- In 3D you see the arrow until you drag; the hand closes while a drag turns or pans the view.
- Flyover, Translate View and Walkthrough show an open hand, and Push/Pull and the other tools that pick a face show a crosshair.
- Buttons, tabs, palette titles, the view cube and the other view panes show the arrow, as the rest of the editor does. Links still show the pointing hand.`,
    "cursors",
  ),
  release(
    "2026-11-07T09:50:00Z",
    "revit-duct-transitions",
    "Revit duct transitions come in",
    `More Revit duct fittings come in as Revit drew them, instead of see-through boxes.
- Square-to-round duct transitions are drawn with their real shape.`,
    "walls",
  ),
  release(
    "2026-11-07T09:42:00Z",
    "clearer-views",
    "Clearer 2D, 3D and split views",
    `The workspace says more plainly what each view shows, why a command is greyed out, and where things are.
- The top bar has 2D, 3D and Split. In a split, 2D and 3D take you to that pane rather than turning the one you're in into the other kind, so you no longer end up with two plans or two 3D views.
- Each pane has a label in its corner with Show Plan Here, Show 3D Here and Close Pane. A click in the other pane acts at once, and the render mode and 3D commands work whenever a 3D view is on screen.
- What you select shows in the 3D view too, edged and tinted in the selection colour.
- Greyed-out menu rows say what to do first.
- The top bar fits any window: the tools scroll and the ends stay put. Wall, Door, Window, Slab, Stair, Push/Pull, lights and cameras are in it, and a Tool sets button reaches every tool. Projection, Active Plane, Rotate Plan and Quick Preferences are under More view options.
- Each dock's rail keeps to everyday palettes, with a ⋯ button for the rest, and palette tabs with no room go into a ⋯ menu. A narrow window no longer puts your palettes away for good.
- Object Info names objects plainly and edits an extrude's position, size and bottom.
- Menus lose their duplicates: Help › User Guide opens the guide, sharing is under File › Share, the theme under View › Appearance, Machine Design under Tools and AEC › Electrical is AEC › MEP. Paste is greyed till you've copied something, and ⌘I shows and hides Object Info.`,
    "viewcube",
  ),
  release(
    "2026-11-07T09:39:00Z",
    "languages",
    "Rodeo in 17 languages",
    `Rodeo's interface now comes in German, Spanish, French, Italian, Portuguese (Brazil), Dutch, Polish, Turkish, Russian, Ukrainian, Japanese, Korean, Traditional and Simplified Chinese, Vietnamese and Indonesian, as well as English.
- Rodeo starts in your browser's language when it has it. Change it any time with the globe at the end of the start screen's footer, or in Edit › Preferences › General.
- Menus, tools, palettes, dialogs, the server's messages, What's New, and the gallery and converter pages are all translated; the odd new message may show in English until it is.
- The agents in the Agents panel reply in the language you picked.
- Corrections from native speakers are welcome on GitHub: CONTRIBUTING.md explains how.`,
    "language",
  ),
  release(
    "2026-11-07T07:45:00Z",
    "revit-chairs-sinks",
    "Revit chairs and sinks come in",
    `More Revit furniture and fixtures come in as Revit drew them, instead of see-through boxes.
- Curved shell chairs are drawn with their real shape.
- Kitchen sinks are drawn with their basins and drains.`,
    "walls",
  ),
  release(
    "2026-11-07T05:00:00Z",
    "revit-joists",
    "Revit bar joists and more fittings come in",
    `More Revit elements come in as Revit drew them, instead of see-through boxes.
- Steel bar joists are drawn as their trusses.
- Some floor finishes and wall-mounted fittings whose curved faces didn't quite close are now drawn.`,
    "walls",
  ),
  release(
    "2026-11-07T01:30:00Z",
    "revit-baths-cooktops",
    "Revit baths and cooktops come in",
    `More Revit fixtures with curved, trimmed faces now come in as Revit drew them, instead of see-through boxes.
- Bathtubs and cooktops are drawn with their real shape.
- Curved faces with holes in them, or awkward outlines, are now meshed properly.
- Large Revit files take a few percent longer to open.`,
    "walls",
  ),
  release(
    "2026-11-06T22:40:00Z",
    "revit-appliances",
    "More Revit appliances and fixtures come in",
    `A few more Revit fixtures now come in as Revit drew them, instead of see-through boxes.
- Appliances with flat side panels, such as ovens, are drawn whole.
- An element with one or two faces Rodeo can't read yet is drawn from the rest, where those fill its space.
- Wall-hung urinals in MEP models are drawn.`,
    "walls",
  ),
  release(
    "2026-11-06T22:30:00Z",
    "vectorworks-2013",
    "Vectorworks 2013 drawings open",
    `Files saved by Vectorworks 2013 now open instead of failing with "bad chunk".
- Their 2D comes in: lines, shapes, ovals, text, symbols, lighting and other plug-in objects as drawn, layers, sheets, viewports and classes, in the file's units.
- 3D objects, images, worksheets and textures aren't read yet and are left out.
- Saving writes a new file in the current Vectorworks format, so the 2013 file stays as it was.
- A file from before 2013 says which year it was saved in, rather than "bad chunk".
- A Revit model's note about elements drawn as boxes no longer counts its rooms, which are drawn as their outlines and names.`,
    "plan3d",
  ),
  release(
    "2026-11-06T22:10:00Z",
    "language",
    "Rodeo in Simplified Chinese",
    `The interface can now be shown in Simplified Chinese (简体中文), and more languages can follow.
- Rodeo starts in Chinese when your browser asks for it. Change it any time with the globe at the end of the start screen's footer, or in Edit › Preferences › General.
- Menus, tools, palettes, dialogs and messages are translated; the change is immediate and keeps your drawing open.
- Your drawing's own names and text stay as written, and saved files are the same in any language.
- Translations are welcome on GitHub: CONTRIBUTING.md explains how.`,
    "language",
  ),
  release(
    "2026-11-06T22:00:00Z",
    "landmark",
    "Vectorworks Landmark files open, edit and schedule",
    `Drawings made with Vectorworks Landmark now look as Vectorworks drew them, and their site objects can be changed and scheduled.
- Plants, existing trees, hardscapes and landscape areas show without the extra rings and boxes Vectorworks keeps for selection, and tree canopies show round in 3D.
- Object Info lists a plant's, tree's or area's data a group at a time, and changes are kept for Vectorworks.
- Changing a tree's canopy or DBH, a plant's spread, a massing model's height, or reshaping a hardscape draws it again, with its areas and Plant Record kept up.
- Tools › Reports makes a Plant Schedule, an Existing Tree Schedule and Landscape Quantities.`,
    "site",
  ),
  release(
    "2026-11-06T20:45:00Z",
    "cloud-save-progress",
    "Cloud saves show their progress at once",
    `Saving a large drawing to the cloud shows how far it has got from the start.
- The bar moves as the drawing goes up. On a slow connection it used to sit empty for the first 8 MB, which could be twenty seconds or more
- The saving card now covers the divider between view panes, the View and Mode bars and the view cube, which used to show through it`,
    "cloud",
  ),
  release(
    "2026-11-06T20:30:00Z",
    "revit-lights-hoods",
    "Revit pendant lights and range hoods come in",
    `More Revit fixtures now come in as Revit drew them, instead of see-through boxes.
- Pendant lights are drawn as their canopy, rod and shade.
- Range hoods and similar fittings whose families hide some parts in 3D come in without those parts.
- Curved faces whose edges meet a neighbour's within a few hundredths of an inch now join up rather than staying boxes.`,
    "walls",
  ),
  release(
    "2026-11-06T16:00:00Z",
    "revit-railings-curves",
    "Revit railings, basins and appliances come in",
    `More of a Revit model now comes in as Revit drew it, instead of see-through boxes.
- Railings are drawn from Revit's geometry; one that isn't read whole stays a box rather than coming in short.
- Basins and appliances with curved fronts and edges come in, such as rounded lavatories, washers, fridges and microwaves.
- RPC people and cars, which Revit keeps only as photos, are drawn as a plain figure or car body at their size, as RPC trees already were.
- A stair's own outline is no longer reported as left out: its flights and landings draw it.`,
    "walls",
  ),
  release(
    "2026-11-06T14:00:00Z",
    "revit-older-files",
    "Older Revit files and stairs come in",
    `Revit projects from Revit 2015 to 2022 now bring in the geometry Revit saved too, so their roofs, floors, columns, footings and furniture are no longer see-through boxes.
- Stairs in Revit 2022 files are drawn as Revit drew them: on a stair collection, 23 of 29 stairs now come in, where before every one was a box.
- Family instances turned off the model's axes, such as solar panels, come in as drawn.
- Floors and ceilings drawn from their sketch are solid instead of see-through.
- Railings and some curved fittings, such as basins and appliances, are still boxes.`,
    "walls",
  ),
  release(
    "2026-11-06T12:00:00Z",
    "revit-saved-geometry",
    "Much more of a Revit model comes in",
    `Revit projects saved in Revit 2023 to 2027 now bring in the geometry Revit saved for roofs, stairs, furniture, curtain wall mullions and panels, columns, footings and light fittings, where before most of these were see-through boxes.
- On Autodesk's sample house, the elements drawn as boxes fall from about 380 to about 60, and on a large tower model from 3,765 to 1,518.
- RPC trees, which Revit keeps only as photos, are drawn as a simple trunk and crown at their size instead of a big see-through box.
- Big models take a little longer to open while the extra geometry is read.
- Stairs in files from Revit 2022 and earlier are still boxes.`,
    "walls",
  ),
  release(
    "2026-11-05T12:50:00Z",
    "sketchup-many-edges",
    "Detailed SketchUp models come in",
    `SketchUp models with many loose edges now open instead of being turned away.
- Loose edges and guide points no longer count against the face limit, so a detailed model under 250,000 faces comes in whole.
- If a model has more than 250,000 loose edges and guide points, the extra ones are left out and counted in the import message, and the rest of the model still comes in.`,
    "furniture",
  ),
  release(
    "2026-11-05T12:45:00Z",
    "editing-together",
    "Editing together without undone changes",
    `People and agents editing one cloud drawing at once keep their changes.
- An agent's step that adds a class and draws no longer clashes with edits elsewhere in the drawing, and on a big drawing it goes out in kilobytes instead of hundreds of megabytes.
- Two people or agents adding classes, symbols or names at the same moment both keep theirs; a class both add under one name becomes one class.
- Only two changes to the same thing at once still clash, and the later one is undone with a message.`,
    "cursors",
  ),
  release(
    "2026-11-05T12:40:00Z",
    "tabs-agents",
    "Tabs, with an agent in each",
    `Work on several drawings at once: each opens in a tab, and each tab has an agent of its own.
- The tab strip now shows as soon as a drawing is open; its + starts a new drawing or opens one.
- Start an agent in one drawing, switch tabs and start another: both keep working.
- Each tab shows what its agent is doing: at work, waiting for you to bring the tab to the front, or finished.
- The Agents panel names the drawing its chat works in, and the agents at work in your other tabs.`,
    "agent",
  ),
  release(
    "2026-11-05T12:32:00Z",
    "agent-big-drawings",
    "Smoother agent sessions on big drawings",
    `Rodeo stays responsive while an agent works in a large drawing.
- The timelapse keeps only what each edit changed, so an agent's step no longer freezes the editor for a second or more while it is recorded, and its history takes kilobytes instead of hundreds of megabytes.
- Replaying the timelapse of a large drawing no longer fails.
- The agents keep their models light: ivy, leaves and stone get textures instead of hundreds of thousands of triangles, so what they build stays quick to edit.`,
    "speed",
  ),
  release(
    "2026-11-05T12:31:00Z",
    "shaded-textures",
    "Textures show in Shaded",
    `The 3D view's Shaded mode now draws textures from the start, as renders do.
- Turn them off in View > Rendering > Shaded Options… if a drawing has too many.
- Shaded Options are now remembered in your browser, for every drawing.`,
    "sphere",
  ),
  release(
    "2026-11-05T12:30:00Z",
    "agent-sign-in",
    "Connect Claude and ChatGPT by signing in",
    `Add Rodeo to Claude, Claude Code, Cursor or ChatGPT with its address and sign in: no token to copy.
- In Claude: Settings › Connectors › Add custom connector with https://rodeo.build/mcp. It works in claude.ai and the desktop and phone apps.
- In Claude Code: claude mcp add --transport http rodeo https://rodeo.build/mcp, then /mcp to sign in.
- Rodeo shows which app is asking and where it sends you before you press Allow.
- Window › Connect an Agent… lists the apps you connected and when each was last used, and Remove ends one at once.`,
    "agent",
  ),
  release(
    "2026-11-05T12:25:00Z",
    "branches",
    "Branches, compare and merge",
    `Try ideas on a branch of a cloud drawing, see exactly what changed, and merge it back.
- File › Branches › New Branch… starts a branch instantly; the chip beside the drawing's name switches between Main and its branches.
- Compare… shows the drawing against Main, a branch, a saved version or a file: added in green, changed in amber, removed as red ghosts, with an onion-skin slider and a list of every change.
- Merge requests with a description, discussion and approvals; Merge… combines the drawings object by object and asks only about objects changed on both sides.
- Blame colours every object by who last changed it.`,
    "cloud",
  ),
  release(
    "2026-11-05T12:24:00Z",
    "voice-commands",
    "Voice commands",
    `Hold Space, say what to do, and click to point while you speak: Rodeo's agent does it.
- "Move this door here", "make that wall 200 thicker", "what's on this layer?": the agent gets your words, the selection and the pins you dropped, and its changes undo in one step.
- Works in Chrome, Edge and Safari, and in Firefox and Brave, where Rodeo's server turns your speech into text.
- Needs you signed in, and uses AI credit as the Agents panel does. Tools › Voice Commands… sets the key, the language and the agent's model; touch screens get a microphone button.`,
    "agent",
  ),
  release(
    "2026-11-05T12:23:00Z",
    "connect-an-agent",
    "Connect your own agent",
    `Claude Code, Claude Desktop, Cursor and other AI agents can work in your open drawing while you watch.
- Window › Connect an Agent… makes a token and shows the line to paste into your agent.
- The agent reads, looks at, edits, builds, renders and exports with the Agents panel's tools, on its own AI account: no Rodeo credit.
- A pill in the top bar says what it is doing, with Stop and Resume, and keeps the files it made.
- npx -y @rodeo.build/cli mcp runs Rodeo for agents on files on your computer, no browser needed.`,
    "agent",
  ),
  release(
    "2026-11-05T12:22:00Z",
    "converter",
    "Convert files without opening them",
    `Rodeo converts CAD and 3D files: in your browser at rodeo.build/convert, or with one command.
- Drop Revit, DWG, DXF, SketchUp, IFC, Rhino, Archicad, Vectorworks and other files on rodeo.build/convert and download IFC, PDF, DXF, glTF, OBJ, STL, SketchUp, STEP and more. Nothing is uploaded.
- A preview shows what came in, in 3D or in plan, with its units, layers, objects and size.
- Open in Rodeo takes a converted file into the editor. File › Convert Files… opens the converter.
- npx @rodeo.build/cli convert model.rvt model.ifc converts on your own computer, a folder at a time with --to and --out.`,
    "announce",
  ),
  release(
    "2026-11-05T12:21:00Z",
    "gallery",
    "The Rodeo Gallery",
    `Publish a cloud drawing to the public gallery, and fork anyone's into your own drawings in one click.
- File › Publish to Gallery… puts a snapshot of the saved version in the gallery, with a title, tags, a cover and a licence (CC BY 4.0 unless you choose another).
- rodeo.build/gallery lists them by trending, newest or most forked, with search and tags; each has a viewer, Download and Fork.
- A fork keeps its credit: the top bar shows what it was forked from, and published forks show in the original's remix tree.
- Unpublish at any time; Report sends a drawing to Rodeo's admins.`,
    "announce",
  ),
  release(
    "2026-11-05T12:20:00Z",
    "embed-anywhere",
    "Embed drawings anywhere",
    `Share links are free for everyone, show a picture of the drawing wherever they are pasted, and drawings embed in any page.
- Pasted into Slack, Discord, iMessage, X or LinkedIn, a share link shows the drawing's name and a picture of it.
- Share… makes a still and a turning picture for each link, and gives the link, the embed code, a web component and Markdown.
- Embeds start in 2D or 3D, on a layer or sheet or from a view you choose, can turn slowly, and work on phones.
- Notion, Medium and Ghost can embed a link through oEmbed, and pages can steer an embed with messages.
- Shared drawings that allow downloads have Edit a Copy, and ?url= opens a public file from GitHub and similar sites.`,
    "cloud",
  ),
  release(
    "2026-11-04T12:19:00Z",
    "script-symbol-calls",
    "Script calls for symbols",
    `Python scripts and Vectorscripts can place symbols and read where they stand.
- Symbol places a symbol by name at a point, turned, on the active layer.
- GetSymLoc and GetSymRot read a symbol's or plug-in object's insertion point and rotation.
- SetActSymbol picks the Symbol tool's symbol, and SymbolToGroup turns an instance into a group.`,
    "announce",
  ),
  release(
    "2026-11-04T12:18:00Z",
    "script-criteria-functions",
    "Script criteria functions",
    `Python scripts and Vectorscripts can measure everything that matches search criteria.
- Area, Perim, Length, Width and Height add up the matching objects; XCenterN and YCenterN average them.
- LeftBoundN, RightBoundN, TopBoundN and BotBoundN give their extremes, and ObjectType their type.
- Area2Str, Str2Area, Volume2Str and Str2Volume write and read areas and volumes in the drawing's units.`,
    "announce",
  ),
  release(
    "2026-11-04T12:17:00Z",
    "script-shape-editing",
    "Script calls that reshape",
    `Python scripts and Vectorscripts can change shapes they're handed, and the selection.
- Move, add and delete a polygon's or polyline's vertices, open or close it: SetPolyPt, InsertVertex, DelVertex, SetPolylineVertex, SetPolyClosed.
- A line's ends, an arc's angles and a rounded rectangle's corners: SetSegPt1, SetArc, SetRRDiam.
- FlipHor, FlipVer, Scale, Forward, Backward, MoveFront and MoveBack on the selection.`,
    "announce",
  ),
  release(
    "2026-11-04T12:16:00Z",
    "script-text-calls",
    "Script calls for text",
    `Python scripts and Vectorscripts can read and style text objects.
- Size, font, bold, italic and underline, justification, angle and text style: SetTextSize, SetTextFont, SetTextStyle, SetTextJust, SetTextOrientation and more.
- TextFont, TextFace and TextRotate style the texts CreateText makes.
- Fixed: what a script prints now shows where you ran it, not where the first script ran.`,
    "announce",
  ),
  release(
    "2026-11-04T12:15:00Z",
    "script-classes-layers",
    "Script calls for classes and layers",
    `Python scripts and Vectorscripts can change classes, layers and the attributes new objects take.
- A class's fill, pen, line weight and opacity: SetClFPat, SetClLW, SetCLOpacityN, GetClFillFore and more.
- RenameClass, DelClass, Class and Layer Options, CreateLayer, and a layer's scale, elevation and visibility.
- What a script draws now takes the Attributes palette's settings, as in Vectorworks.`,
    "announce",
  ),
  release(
    "2026-11-04T12:14:00Z",
    "script-math-geometry",
    "More script calls",
    `Python scripts and Vectorscripts get Vectorworks' math, string, vector and 2D geometry calls, over 300 calls in all.
- Sqrt, Round, SubString, Num2StrF and the rest of the math and string calls.
- Vectors: Ang2Vec, Vec2Ang, CrossProduct, DotProduct, UnitVec and more.
- Geometry: LineLineIntersection, CircleCircleInters, PtOnLine, PtInPoly, Centroid and more.`,
    "announce",
  ),
  release(
    "2026-11-04T12:13:00Z",
    "custom-tool-attribute",
    "Custom Tool/Attribute",
    `Tools > Custom Tool/Attribute saves a way of drawing as a script.
- It records an object's fill, pen, opacity and line weight, text size and alignment, class, layer and the tool you're using.
- Double-click the script in its palette to set them all again, ready to draw.
- Scripts that set attributes or call SetTool now leave them set after they run, as in Vectorworks.`,
    "announce",
  ),
  release(
    "2026-11-04T12:12:00Z",
    "custom-modification-scripts",
    "Custom Modification and selection scripts",
    `Custom Selection can now write its search as a VectorScript or Python script, as Vectorworks does.
- The script is kept in a script palette: double-click it to make the same selection again.
- Tools > Custom Modification finds objects and changes their class, colours, line weight or opacity, now or as a script.
- Scripts run in Rodeo and export to Vectorworks.`,
    "announce",
  ),
  release(
    "2026-11-04T12:11:00Z",
    "generate-paperwork",
    "Generate Paperwork",
    `Stage > Lighting Paperwork > Generate Paperwork writes your lighting paperwork into the drawing as worksheets.
- Instrument Schedule, Channel Hookup and Dimmer Hookup, with the columns, order and widths you choose.
- Shop Order, Gobo Pull and a Color Cut List, by position if you like.
- Designer, event name and date in each page's header, and a magic sheet on its own layer.`,
    "announce",
  ),
  release(
    "2026-11-04T12:10:00Z",
    "import-image-files",
    "Import Image File(s)",
    `File > Import > Import Image File(s) brings in several pictures at once.
- One Image Import Options dialog for all of them: JPEG or PNG, with the size each makes.
- Import as black and white, or keep the alpha channel.
- Dropped pictures go through the same dialog and land in a row.`,
    "announce",
  ),
  release(
    "2026-11-04T12:09:00Z",
    "export-ascii-patch",
    "Export ASCII Patch",
    `File > Export > Export ASCII Patch writes your lighting patch for a console.
- Choose whether the console's existing patch is cleared.
- Multi-channel devices are patched in sequence.`,
    "announce",
  ),
  release(
    "2026-11-04T12:08:00Z",
    "color-palette-manager",
    "Color Palette Manager",
    `Tools > Utilities > Color Palette Manager keeps colour palettes of your own.
- Make palettes, blend and lighten colours, or import a drawing's colours.
- Active palettes show in every colour picker.`,
    "announce",
  ),
  release(
    "2026-11-04T12:07:00Z",
    "create-sheet-list",
    "Create Sheet List",
    `Tools > Reports > Create Sheet List makes an index of the drawing's sheets.
- Pick title blocks, add your own entries, reorder and edit them.
- Place it as text by two clicks, or make it a worksheet.`,
    "announce",
  ),
  release(
    "2026-11-04T12:06:00Z",
    "reset-view-panes",
    "Reset Multiple View Panes",
    `View > Multiple View Panes > Reset Multiple View Panes tidies a layout that's got out of hand.
- Back to four panes, dividers halfway, each in its standard view.
- Floating view panes close.`,
    "announce",
  ),
  release(
    "2026-11-04T12:05:00Z",
    "align-by-increment",
    "Align by Increment",
    `Modify > Align > Align by Increment… rounds the selected objects' positions.
- Put lighting devices on 6" marks, or anything on the snap grid.
- Align X, Y and Z by insertion point or centre, in one undo step.`,
    "announce",
  ),
  release(
    "2026-11-04T12:04:00Z",
    "render-bitmap",
    "Render Bitmap",
    `The Render Bitmap tool turns part of the view into a picture on the drawing.
- Drag round an area in Top/Plan or the 3D view, or click for the whole window.
- Its preferences set the render mode, the resolution and a clear background.`,
    "announce",
  ),
  release(
    "2026-11-04T12:03:00Z",
    "roof-face",
    "Roof Face",
    `AEC > Roof Face turns a closed shape into one sloping roof plane.
- Click its axis and the side that rises, or give the height of a second click.
- Change its angle, cuts and levels in Object Info, and cut holes with Clip Surface.`,
    "announce",
  ),
  release(
    "2026-11-04T12:02:00Z",
    "walkthrough-saved-views",
    "Walkthroughs from saved views",
    `Saved views made in the 3D view now keep the camera, and open in 3D through it.
- Model › Create Animation › Create Walkthrough Path from Saved Views… takes the camera from one to the next.
- Pick the views and their order in its two lists.`,
    "announce",
  ),
  release(
    "2026-11-04T12:01:00Z",
    "animation-paths",
    "Animation paths to play",
    `Model › Create Animation now makes an animation path that stays in the drawing.
- Play it in the 3D view, move along it with Time, or look through its camera.
- Add and delete keyframes, and set each one's speed and view angle.
- Create Movie… records it, now with a time range and your own frame size.`,
    "announce",
  ),
  release(
    "2026-11-04T12:00:00Z",
    "agents-parts-streaming",
    "Agents model products, and the chat streams smoothly",
    `The Agents chat keeps up with the agent as it works, and agents model products and machine parts as closed solids.
- The chat follows the newest message as it streams, an open Thinking block too; scroll up to read and the arrow at its foot brings you back
- While the agent thinks, a line shows what it is on, and once it's done how long it thought
- Agents build each part of a product (a housing, a bracket, a lid) as one closed solid with its holes, slots and pockets cut, ready to export as STL
- Solids joined and cut in 3D come out closed with far fewer faces, and a solid made by adding parts shows its own colour
- Agents colour objects and hide layers as Vectorworks does, and tell you what is wrong instead of retrying the same fix`,
    "agent",
  ),
  release(
    "2026-11-03T13:21:00Z",
    "delete-dimension",
    "Delete Dimension on chains",
    `Right-click a dimension in a chain and choose Delete Dimension.
- That dimension goes, and the ones after it move back to close the gap.
- Each keeps its length and value; a chain of two leaves a lone dimension.`,
    "announce",
  ),
  release(
    "2026-11-03T13:20:00Z",
    "associative-dimensions",
    "Dimensions that follow",
    `A linear dimension drawn between two objects' corners now follows them when they move or change shape.
- It measures again, and keeps its distance from them.
- Right-click it and choose Disassociate to let it stay put.`,
    "announce",
  ),
  release(
    "2026-11-03T13:19:00Z",
    "image-effects",
    "Image effects",
    `Right-click an image and choose Edit Image Effects… to adjust it with a live preview.
- Exposure, contrast, highlights, shadows, saturation, temperature, blur and sharpness, sepia and soft edges.
- Invert Colors, Auto-Level and Reset; several images at once.`,
    "announce",
  ),
  release(
    "2026-11-03T13:18:00Z",
    "update-viewports",
    "Update section and elevation viewports",
    `View › Update Selected Viewports and Update All Viewports redraw section, elevation and multiple-view viewports from the model as it is now.
- Right-click a viewport and choose Update to redraw just that one.
- Notes and dimensions you added in the viewport's annotations stay put.`,
    "announce",
  ),
  release(
    "2026-11-03T13:17:00Z",
    "duplicate-on-layers",
    "Duplicate title block borders on layers",
    `Right-click a title block border and choose Duplicate on Layers… to copy it to every layer you tick.
- The dialog lists the layers that don't have a title block border yet.
- On a sheet, the copy's sheet number and title become that sheet's.`,
    "announce",
  ),
  release(
    "2026-11-03T13:16:00Z",
    "multiple-viewports",
    "Create Multiple Viewports",
    `View > Create Multiple Viewports… (⇧⌘M) draws the model's Front, Top, side, Bottom, Back and isometric views as viewports on a sheet.
- Lay them out by first or third angle projection, lined up with Front.
- Pick any of the seven views and one scale for all of them.`,
    "announce",
  ),
  release(
    "2026-11-03T13:15:00Z",
    "horizontal-section",
    "Create Horizontal Section Viewport",
    `View > Create Horizontal Section Viewport… cuts the model level at a height and draws the plan it makes on a sheet.
- Walls and anything else the cut passes through are filled; what lies below is drawn in thin lines.
- Set the cut height above the active layer, and how far down to look.`,
    "announce",
  ),
  release(
    "2026-11-03T13:14:00Z",
    "interior-elevations",
    "Create Interior Elevation Viewport",
    `View > Create Interior Elevation Viewport… draws a room's walls as up to four elevations on a sheet.
- Select an Interior Elevation Marker, or a shape drawn round the room; each way it points becomes a North, East, South or West elevation.
- Each runs from wall to wall and floor to ceiling, with what stands in the room drawn in front of the wall.
- Section viewports now leave alone anything that only touches the cut, like a cupboard against the wall behind.`,
    "announce",
  ),
  release(
    "2026-11-03T13:13:00Z",
    "section-viewport",
    "Create Section Viewport",
    `View > Create Section Viewport… draws a section through the 3D model on a sheet.
- Select a Section-Elevation Line, or a plain line, and pick the side to look at; a section line's arrows choose it for you.
- What the line cuts is filled; what lies beyond is drawn in thin lines where nothing nearer hides it.
- It is named by drawing and sheet number, with a drawing label, and one undo takes it back.`,
    "announce",
  ),
  release(
    "2026-11-03T13:12:00Z",
    "iges-export",
    "Export IGES",
    `File > Export > Export IGES (3D only)… writes the 3D model as IGES 5.3, for CAD programs that take it.
- Objects whose faces close round them become solids; the rest become trimmed surfaces.
- Tick Export Solid as Trimmed Surfaces to make every face a surface of its own.
- Names, colours and layers carry over, in millimetres; curved surfaces go faceted as the 3D view draws them.`,
    "announce",
  ),
  release(
    "2026-11-03T13:11:00Z",
    "step-export",
    "Export STEP",
    `File > Export > Export STEP (3D only)… writes the 3D model for mechanical CAD programs.
- Each object becomes a solid where its faces close round it, else a set of surfaces, named and coloured as in Rodeo.
- Tick Export Solid as Trimmed Surfaces to make every face a body of its own.
- Design layers carry over as layers, in millimetres; curved surfaces go faceted as the 3D view draws them.`,
    "announce",
  ),
  release(
    "2026-11-03T13:10:00Z",
    "detail-viewports",
    "Create Detail Viewport",
    `View > Create Detail Viewport… turns a closed shape drawn round part of a plan into a viewport of just that part, at its own scale.
- Draw the shape on a design layer, or on a sheet over a plan viewport to blow up part of it.
- The viewport is named by its drawing and sheet numbers and placed beside what's already on its sheet.
- A callout bubble round the shape and a drawing label under the viewport are added for you.`,
    "announce",
  ),
  release(
    "2026-11-03T13:09:00Z",
    "simple-vectorscript-3d",
    "Export Simple VectorScript (3D only)",
    `File > Export > Export Simple VectorScript (3D only)… writes the 3D model as a plain script.
- Each flat face becomes a 3D polygon, each object's faces a group, in Front view or the view you're looking from.
- Other programs can read it, and Import Script runs it back into a drawing.
- Scripts can now draw 3D polygons themselves with Poly3D, or BeginPoly3D, Add3DPt and EndPoly3D.`,
    "announce",
  ),
  release(
    "2026-11-03T13:08:00Z",
    "lighting-device-menu",
    "Lighting device right-click menu",
    `Right-click a lighting device for Spotlight's own commands.
- Select the devices of the same type, at the same position, or the hanging position it's on.
- Swap two selected devices: they trade places, with the circuit, dimmer and patch staying or moving as you choose.
- Remove from Hanging Position, and Refresh Lighting Devices (⌘/) to redraw every device and position.`,
    "gears",
  ),
  release(
    "2026-11-03T13:07:00Z",
    "inventory-equipment-list",
    "Inventory and Equipment List",
    `Stage > Lighting Paperwork > Inventory and Equipment List… checks the equipment in a drawing against what you have.
- Make an inventory from a drawing of everything a vendor, venue or warehouse holds, and set each item's stock.
- Assign each item a source and see what's left, in red where there isn't enough.
- Put the list in a worksheet, and share inventories as .xml files.`,
    "records",
  ),
  release(
    "2026-11-03T13:06:00Z",
    "roof-framer",
    "Roof Framer",
    `AEC > Framing > Roof Framer… frames a selected roof in one step.
- Rafters down each slope, evenly spaced, with jack rafters at the hips and valleys.
- Ridges, hips and valleys where the slopes meet, with purlins and plates if you want them.
- Works on roofs opened from Vectorworks files as well as roofs made with Create Roof.`,
    "gears",
  ),
  release(
    "2026-11-03T13:05:00Z",
    "spotlight-render-options",
    "Spotlight rendering options",
    `Stage > Visualization > Set Spotlight Rendering Options… sets up the 3D view and renders for a lit stage in one dialog.
- Cast shadows, and Lit fog with how thick the haze is, so the lights' beams show in the air.
- The renders' sky, indirect lighting, ambient light and how bright the lights are.`,
    "camera",
  ),
  release(
    "2026-11-03T13:04:00Z",
    "light-scenes",
    "Lighting scenes",
    `Stage > Visualization > Manage Scenes… saves the lighting as a scene and brings it back.
- A scene keeps every lighting device's colour, position, height and focus point, and each channel's level, with a name, number, Up Time and Down Time.
- Go! puts a scene back in one step; Undo takes it off again.
- Animate Scenes… makes a movie of the fade from one scene to another, holding each as long as you say.`,
    "announce",
  ),
  release(
    "2026-11-03T13:03:00Z",
    "create-3d-from-2d",
    "Create 3D Object From 2D",
    `AEC > Machine Design > Create 3D Object From 2D turns the selected 2D machine parts into their 3D versions.
- Gears, sprockets, pulleys, bearings, springs, keys, chains, fasteners, holes and steel sections come out with the same sizes, where the 2D part is.
- Select several at once; one undo takes them all back.
- Parts placed from now on remember their settings for this. Anything else selected is deselected.`,
    "gears",
  ),
  release(
    "2026-11-03T13:02:00Z",
    "3d-properties",
    "3D Properties",
    `AEC > Machine Design > 3D Properties… measures the selected 3D objects: surface area, volume, radii of gyration and centre of mass.
- Calculate Mass Properties… takes a density or specific gravity, in pounds and inches or kilograms and metres, and adds the mass, weight and mass moments of inertia.
- Place a 3D locus at the centre of mass, place the list on the drawing, or save it as a text file.
- Model > Volumetric Properties… can now place the centre-of-mass locus too.`,
    "gears",
  ),
  release(
    "2026-11-03T13:01:00Z",
    "spring-calculator",
    "Spring Calculator",
    `AEC > Machine Design > Spring Calculator… works out a coil compression spring's rate and unit stress as you type.
- Give the outside or mean diameter, the wire diameter, and the solid height or number of active coils. The rest is filled in.
- Pick the type of ends and a wire material, or type a modulus. Results come in inches and pounds or in millimetres and newtons.
- Tick Place 2D or Place 3D spring and the Compression Spring 2 tool is ready to draw it with your next click.`,
    "gears",
  ),
  release(
    "2026-11-03T13:00:00Z",
    "dmx-patch",
    "DMX Patch",
    `Stage > Lighting > DMX Patch… lists every lighting device's channel, universe and DMX address, and shows where two devices clash.
- Problems are named in the list: an overlap, an identical patch, a conflict on the same address, or a device running past address 512. Find Next Conflict steps through them.
- Patch numbers the selected devices from a start channel, universe and address, moving each address on by the device's footprint. It asks before unpatching any device it would land on. Unpatch clears the selected ones.
- A diagram colours each universe's 512 addresses by problem. Drag a device in it to move it.`,
    "records",
  ),
  release(
    "2026-11-03T12:59:00Z",
    "legend-from-device",
    "Label legend from a lighting device",
    `Stage > Lighting > Create Label Legend from Lighting Device… makes a new label legend from a selected device's labels.
- A device with a legend gets a copy of it, named after the original with -1 on the end. A device using Rodeo's own labels gets a legend of the labels it currently shows.
- The device switches to the new legend, ready to edit in the Label Legend Manager.`,
    "records",
  ),
  release(
    "2026-11-03T12:58:00Z",
    "dimension-exterior-walls",
    "Dimension exterior walls in one go",
    `AEC > Dimension Exterior Walls… dimensions the outside of every building on a layer.
- On each side you get a chain through the doors and windows, then one through every corner and jog, then the overall size, each further out. A chain that adds nothing to the next one is left out.
- Measure to the outer faces or to the wall centrelines, and to the edges or centres of openings. Interior walls that meet the outside walls can be dimensioned too.
- Any span shorter than a limit you set is drawn in red, which helps you spot a wall slightly out of line. You can also choose to leave those spans out.`,
    "walls",
  ),
  release(
    "2026-11-03T12:57:00Z",
    "label-legends",
    "Label legends for lighting devices",
    `You can now choose what each lighting device's labels show, and where they go.
- Stage > Lighting > Label Legend Manager… keeps your drawing's label legends. Each one picks from 15 fields, such as channel, unit number, position, colour, gobo, dimmer, circuit, DMX address and wattage. For each field you set where it sits around the device, a container (circle, oval, rectangle, hexagon or diamond), whether it stays level, and its size.
- The active legend goes on lighting devices as you place them. Edit a legend and every device using it is redrawn.
- Assign Legend to Lighting Devices… and Use Legend in Object Info change the legend on devices you've already placed.`,
    "records",
  ),
  release(
    "2026-11-03T12:56:00Z",
    "revit-openings-symbols",
    "Revit doors cut their walls",
    `Revit projects now open with their doors and windows cut through their walls, and repeated families as symbols.
- A wall's doors and windows cut their openings through its 3D, and its plan is broken where they are, cut 1.2 m up as Revit's plans are.
- A wall whose profile was edited in Revit keeps its shape: its sloped top, gable or cut-outs.
- Archicad projects' doors and windows now cut their walls the same way.
- A family type placed more than once comes in as one symbol, placed wherever its instances stood, turned or flipped. Instances that differ, such as a door in a thicker wall, get a symbol each.
- Colours from the file are exact, added to the drawing's colours.
- The doors and windows aren't Rodeo door and window objects yet. Editing an imported wall's heights or ends stretches its openings with it.`,
    "filecheck",
  ),
  release(
    "2026-11-03T12:55:00Z",
    "3d-symbols",
    "Symbols travel through Rhino, FBX and Collada",
    `Symbols now go out to Rhino, FBX and Collada as one definition placed many times, and come back the same way, instead of as a copy at every place.
- Rhino exports write each symbol as a block and each instance as a block instance where it stands, turned, mirrored or scaled. Symbols inside symbols stay nested.
- Collada exports write each symbol once and place it at each instance, as SketchUp writes its components. FBX exports write each symbol's meshes once and share them between its instances, which Blender opens as linked duplicates.
- A Rhino file's blocks, a Collada file's instanced nodes and an FBX file's shared meshes (Blender's linked duplicates among them) now come in as symbols placed at each instance, keeping their names and colours.
- Blender 4 puts symbols inside symbols in a Collada file in the wrong place, as it does SketchUp's nested components. Use FBX for Blender.`,
    "furniture",
  ),
  release(
    "2026-11-03T12:54:00Z",
    "file-check-reports",
    "Report a file that came in wrong",
    `After you open or import a file, Rodeo asks whether it looks right, and one click reports it if not.
- The question comes a moment after a drawing, DWG, DXF, PDF, Revit or Archicad project, model or worksheet comes in, and straight away if it couldn't be read. Close it and it won't ask about that file again.
- Report a problem opens with a screenshot of the window and the file ticked, so we can open it ourselves and see what you saw. Untick either before sending.
- Pick what's wrong (objects missing, wrong place or size, colours, text, 3D, slow) and add a line about where, or send it with no words at all.
- Large files go up in parts, with how far along they are. Screenshots and files are seen only by the Rodeo team and deleted after 90 days.`,
    "camera",
  ),
  release(
    "2026-11-03T12:53:00Z",
    "sketchup-export",
    "Export SketchUp files",
    `File > Export SketchUp writes the 3D model of your visible design layers as a SketchUp file (.skp), in the format SketchUp used from 2013 to 2020.
- Each symbol becomes a component, defined once and placed where the drawing places it, turned, mirrored or scaled, inside other components too.
- Each object becomes a group named after it, and the groups inside it stay groups. A symbol placed on its own goes out as that component.
- Classes become tags, and a hidden class a hidden tag. Colours, see-through fills and PNG or JPEG textures become materials, each texture laid on its faces as the 3D view lays it.
- Walls, extrudes, solids and the other objects the 3D view draws as triangles go out as whole faces again, holes and all, with the edges across a curved surface softened so it reads smooth.
- 3D polygons go out as edges and 3D loci as guide points. Lights, text, dimensions and 2D objects are left out.`,
    "furniture",
  ),
  release(
    "2026-11-03T12:52:00Z",
    "archicad-projects",
    "Open Archicad projects",
    `Drop an Archicad project on Rodeo and it opens as a drawing, no Archicad and no IFC export needed.
- Drop a .pln project, .pla archive or .tpl template saved by Archicad 25 to 29, or pick it with File > Open. It opens as a new drawing named after the project.
- Each story becomes a story with its own design layer at the story's level, and each Archicad layer a class, hidden when the layer is.
- Straight walls come in as walls you can edit, on their centreline with their thickness and heights. Slabs come in at their outline and thickness.
- Roofs, meshes, morphs, beams, columns, curtain walls and curved or slanted walls come in as 3D, in their surfaces' colours.
- Floor plan lines, arcs, polylines, splines, fills, text, dimensions and zones come in as 2D in their pens' colours and weights.
- Doors, windows and objects come in at their size as see-through boxes, with their library part's parameters as records. Archicad keeps their shapes as GDL scripts, which Rodeo doesn't run yet, and doors and windows don't cut their walls yet.
- Hotlinked modules come in wherever they're placed.
- Lines, text, fills and dimensions drawn in sections, elevations, details and worksheets come in on hidden design layers of their own, and layouts' on sheet layers.
- Shells, stairs' and railings' 3D and cameras aren't brought in yet, and a note says how many were left out. Nor are the section and elevation cuts Archicad makes from the model.`,
    "filecheck",
  ),
  release(
    "2026-11-03T12:51:00Z",
    "event-create-room-views",
    "Event rooms and client views",
    `Two more commands under Stage > Event finish the event setup.
- Create Room puts walls around a selected shape, which marks the inside of the room, and adds a floor underneath. The walls can be plain at any thickness or use one of your drawing's wall styles. They meet at mitred corners and stand at the height you set.
- Create Views makes a Plan View sheet with a plan viewport of your layout, and a Rendered View sheet with a shaded isometric picture of the model. A brand-new drawing can't hold pictures yet, so in one of those you get the Plan View sheet only.`,
    "walls",
  ),
  release(
    "2026-11-03T12:50:00Z",
    "event-create-stage-stair-screen",
    "Build an event stage in a few clicks",
    `Stage > Event has three new commands for laying out an event.
- Create Stage fills a selected shape with standard stage decks, using stage plugs where the edge cuts them, and stands it up in 3D at the height you set. It can be simple blocks or decks on legs, with doubled-up legs removed where decks meet.
- Create Stair asks for a width and style, then places steps with two clicks. They meet the top of the stage behind them.
- Create Screen places a projection screen, LED screen or TV with two clicks: where it goes, then which way it faces.`,
    "solids",
  ),
  release(
    "2026-11-03T12:49:00Z",
    "convert-replace-lighting-devices",
    "Lighting devices from your own symbols",
    `Lighting devices can now show a symbol from your drawing in place of the generic outline.
- Stage > Lighting > Convert To Lighting Device turns selected symbols into lighting devices, where they were and aimed the way they were turned.
- Stage > Lighting > Replace Lighting Devices… swaps the selected devices, or all of them, for another generic type or one of the drawing's symbols. Channels, unit numbers, patch, colour and focus stay as they were.
- Each device's Symbol in Object Info picks a symbol or the generic outline, and its labels sit round whichever it shows.`,
    "records",
  ),
  release(
    "2026-11-03T12:48:00Z",
    "spotlight-numbering",
    "Spotlight Numbering",
    `Stage > Lighting > Spotlight Numbering… numbers lighting devices, or any plug-in object or record, in one or more fields at once.
- Pick the object type and the fields to number, each with its own start (numbers or letters), prefix, suffix and step, or the same value for all.
- Number DMX addresses by each device's footprint: when a universe is full, numbering moves on to the next one.
- Restart at a limit, or stop at one and set the numbering for the rest. Several objects can share each number.
- Selected objects are numbered left to right, top to bottom, or zigzag. With nothing selected, click them one by one; Shift-click repeats the last number.`,
    "records",
  ),
  release(
    "2026-11-03T12:47:00Z",
    "connectcad-adapter-slot",
    "Adapter slots",
    `The Adapter Slot tool (ConnectCAD Layout) puts slots for plug-in modules in equipment.
- Click an equipment item to open its front or rear, then click to place slots: one at a time, or a row or a block with Linear Array and Rectangular Array.
- Pick one of the device's sockets for each slot and it shows the adapter on that socket; slots with none show the type you give them, or a cross.
- Slots show in 3D, in equipment detail views and in rack elevations. Change or delete them from the same window, or from the item's Adapter Slots button in Object Info.`,
    "plug",
  ),
  release(
    "2026-11-03T12:46:00Z",
    "revit-models",
    "Open Revit projects",
    `Drop a Revit project on Rodeo and it opens as a drawing, no Revit and no IFC export needed.
- Drop a .rvt saved by Revit 2015 to 2027, or pick it with File > Open. It opens as a new drawing named after the project, in its units.
- Each level becomes a story with its own design layer at the level's height, and each Revit category a class: Walls, Floors, Doors, Windows, Furniture and the rest.
- Walls come in as walls you can edit, with their thickness, heights and layers. Floors come in at their outline and thickness, and rooms as their outline and name.
- Doors, windows, curtain walls, furniture, fixtures, ducts and pipes come in as 3D in their materials' colours.
- Every element keeps its Revit parameters as records: family, type, element ID, sizes, areas, volumes, constraints, marks, fire ratings and the rest.
- Some elements' shapes can't be read yet. They come in as see-through boxes, and a note says how many. Doors and windows don't cut their walls yet.
- A Revit family (.rfa) or template shows its version, category, types and thumbnail.`,
    "filecheck",
  ),
  release(
    "2026-11-03T12:45:00Z",
    "stage-lighting",
    "Stage lights that light up",
    `Lighting devices now light the 3D view and renders, and you can see their beams.
- Light On, colour, Brightness, Field and Beam Angle, and Pan and Tilt now take effect, with the light coming from the front of the fixture.
- Stage > Lighting > Dark Stage turns the sun off, darkens the sky and opens the exposure; turning it off puts back what you had.
- A Haze slider, in Visualization and the Render palette, shows each lit spot as a beam that stops at the first surface it hits.
- Object Info for a lighting device puts the light's settings first, groups the rest into Instrument, Patch, Load and Aim and Beam, and folds the long list under All Parameters.
- Agents can set the sun, sky, haze and exposure, switch, colour, dim and aim many lights at once, and frame looks and renders in perspective.
- A part placed tens of thousands of times, like a hoist's chain links, is drawn with fewer triangles, so a big rig's 3D view fits in memory.
- Drawings whose fills come from their classes, and Hidden Line viewports on sheets, now draw the way Vectorworks prints them.`,
    "reflection",
  ),
  release(
    "2026-11-03T12:44:00Z",
    "3d-names-colours-groups",
    "3D imports and exports keep names, colours and groups",
    `3D files you bring in and send out keep more of what's in them.
- Imported objects keep their names from the file, so a chair comes in called Chair. Names in a drawing must differ, so a second one becomes Chair 2.
- Colours in 3D files, SketchUp's included, come in exactly: a colour the drawing doesn't have is added to its colours instead of swapped for the nearest one.
- Rhino, FBX and Collada exports write each object in a group as an object of its own, with its own name, inside the group, and groups inside groups stay nested. Before, a whole group went out as one object.`,
    "furniture",
  ),
  release(
    "2026-11-03T12:43:00Z",
    "dwg-import",
    "Open AutoCAD DWG files",
    `Rodeo now reads AutoCAD's own .dwg files, with no need to save them as DXF first: every release from R13 to the 2018 format AutoCAD still saves today.
- Open one with File > Open or drop it on the start screen and it opens as a new drawing. File > Import DWG… brings one into the drawing you have open.
- Lines, arcs, circles, ellipses, polylines, splines, points, text, blocks (dynamic blocks too), dimensions, leaders, tables and hatches come in at the drawing's own size, each DWG layer becoming a class.
- Objects keep their colour (the nearest in your palette) and line weight. Solid and gradient hatches come in filled, patterned ones as their lines, and layers that are off or frozen become hidden classes. Dashed line types come across when your drawing already has a line type to copy.
- Multileaders, 3D solids, images and xrefs are left out for now, and the import says how many. A drawing with nothing in model space comes in from its paper space.
- DXF import gets all of this too, and more care besides: hidden parts of dynamic blocks stay hidden, splines drawn through points follow AutoCAD's curve, arc dimensions and tables now come in, and big drawings come in many times faster.`,
    "filecheck",
  ),
  release(
    "2026-11-03T12:42:00Z",
    "sketchup-import",
    "Open SketchUp files",
    `Drop a SketchUp model (.skp) on Rodeo, or choose File > Import SketchUp…, and it comes in as 3D meshes. There's no need to export it from SketchUp first.
- Reads models saved by SketchUp 6 to SketchUp 2025. We've tested files from SketchUp 6, 2013 to 2022 and 2025.
- Components become symbols, placed where the model places them, turned, mirrored or scaled. Groups stay groups with their names, and each tag becomes a class, so you can show and hide them as you did in SketchUp. A tag hidden in SketchUp comes in as a hidden class.
- Textures become Rodeo textures, laid on each face as SketchUp lays them, and colorized ones keep their colour. Colours and see-through materials come in too.
- Edges that aren't part of a face come in as 3D polygons, guides go in a Guides class, and images come in as faces showing their picture.
- A model of up to 250,000 faces comes in at once.
- Hidden geometry stays out, and so do text, dimensions, section planes and scenes. When the model comes in, Rodeo says what it left out.`,
    "furniture",
  ),
  release(
    "2026-11-03T12:41:00Z",
    "connectcad-status",
    "ConnectCAD Status palette",
    `Stage > ConnectCAD > ConnectCAD Status keeps a live list of the problems in your schematic while you work.
- Duplicate device names and numbers, circuits left loose and circuits joining different signals, errors first.
- Zoom to any of them: its layer comes up and its outline flashes. Step between the copies of a duplicate name.
- Ignore what you mean to leave as it is; it greys at the foot of the list until you restore it.
- Fix something and it drops off the list a moment later.`,
    "plug",
  ),
  release(
    "2026-11-03T12:40:00Z",
    "connectcad-equipment-detail",
    "Equipment detail views",
    `Stage > ConnectCAD Layout > Create Equipment Detail View draws the equipment you select face on, front and back, on a sheet layer.
- Each piece gets its own views, at a scale that suits it (1:5 for 19-inch gear): its panel and rack ears from the front, its body from behind, and its name below.
- A rack frame shows its slots, power supplies and the cards in them, each named.
- Rack elevations and detail views made on a sheet that already has views now go to the right of them instead of on top.`,
    "plug",
  ),
  release(
    "2026-11-03T12:39:00Z",
    "connectcad-rack-elevation",
    "Rack elevations",
    `Stage > ConnectCAD Layout > Create Rack Elevation draws the racks you select face on, front and back, on a sheet layer.
- Racks standing side by side go into one view, left to right as you'd see them; the rear view runs the other way.
- Each piece of equipment shows at its rack unit with its name, rack frames with their slots and power supplies, and the cards in them.
- Rack units are numbered up the post, and each rack's ID sits below it. The views are named with /F and /R, ready for a drawing set.`,
    "plug",
  ),
  release(
    "2026-11-03T12:38:00Z",
    "connectcad-cable-pull",
    "Cable Pull Report",
    `Stage > ConnectCAD > Cable Pull Report lists the cables to install along each cable route.
- Each row is a route between two drop points or racks with one cable type: how many cables, the longest, and their total length.
- At the bottom, each cable type's count and total length, for ordering cable in bulk.
- It follows the routes Edit Cabling keeps and includes spare cables.`,
    "plug",
  ),
  release(
    "2026-11-03T12:37:00Z",
    "connectcad-precabling",
    "Pre-cabling and alternative routes",
    `The Edit Cabling tool in the ConnectCAD Cable Route set can now plan cables before the schematic is finished.
- Add spare cables between two drop points: pick a cable type, how many, and which route they take. OK puts them on a Spare Cabling layer, numbered for their drop points (A-B-1, A-B-2…), and they count on the cable paths they run along.
- Select Alternative Route gives the cables you select a longer way round, B the next shortest after A, and so on. The route is kept, so cable counts, cable lengths and riser sheets follow it.
- Double-click a cable to see its route in its colour while the list stays open, change a spare cable's type, or delete spare cables you no longer need.`,
    "plug",
  ),
  release(
    "2026-11-03T12:36:00Z",
    "big-drawings",
    "Big drawings open faster and use far less memory",
    `Very large drawings now open in a few seconds and keep the page responsive while you work and save.
- A drawing is read a piece at a time and decoded on several of your computer's cores, with a progress bar and a Cancel button.
- In files of 256 MB or more, the parts Rodeo doesn't need to show the drawing (3D objects' cached data, and big pictures until they're drawn) stay in the file, so a drawing that took gigabytes of memory takes a fraction of it.
- Saving writes the file a piece at a time behind a progress bar, so a big drawing saves without stopping the page, and Cancel leaves the file as it was.
- If another app changes a big drawing's file while it's open here, saving says so rather than writing a damaged file.`,
    "speed",
  ),
  release(
    "2026-11-03T12:35:00Z",
    "connectcad-device-builder",
    "Device Builder",
    `The Device Builder tool in the ConnectCAD Schematics set makes a schematic device from a description.
- Click where the device goes, then fill in its make, model, name, tag, sizes, rack units, power and weight, and its sockets as rows: so many inputs or outputs of one signal and connector down one side, numbered from a name. A preview shows the device as you go.
- OK places it and keeps it in your devices, so next time you can pick it by make and model. Create Temporary Device places it without keeping it.
- The tool's Preferences set the device's minimum width, space at the top and bottom, the gap between socket rows, and whether long tags are shortened.`,
    "plug",
  ),
  release(
    "2026-11-03T12:34:00Z",
    "connectcad-settings",
    "ConnectCAD Settings",
    `Stage > ConnectCAD > ConnectCAD Settings… sets up a drawing's schematics before you start, and the settings are saved with it.
- Add your own signals, or change a built-in one's letter, colour category and connectors. Add connectors, cables and cable lengths, which a circuit's Cable and Cable Length are then chosen from in the Object Info palette.
- Set the jackfield, term panel and custom panel prefixes and how many ports each kind of panel holds, the numbering system Number Cables starts on, and how many digits a linear array's numbers get.
- Turn on automatic hopover and crossing circuits hop each other as they're drawn, the later one over the earlier.`,
    "plug",
  ),
  release(
    "2026-11-03T12:33:00Z",
    "connectcad-labels",
    "Cable and equipment labels",
    `Stage > ConnectCAD > Create Labels… turns a worksheet report into sheets of labels ready to print.
- Run a circuit or equipment report, then pick it and a label format: Avery sheets for cables (a pair of labels for each, with both ends, a QR code and an optional colour-coded number), equipment, devices or lighting devices. A preview shows the first label.
- The labels land on a sheet layer as one object a format. Change its page size, margins, pitch and copies in the Object Info palette, and press Update after the report changes.
- Edit Label… changes what each label shows, and the Color-Coded Linked Text and Linked QR Code tools add a code where you click in a label.
- Export to PDF… saves the pages to print.`,
    "plug",
  ),
  release(
    "2026-11-03T12:32:00Z",
    "rhino-fbx-collada-blender-ply",
    "Rhino, SketchUp, Blender and more",
    `Open models from other design and 3D apps, and send yours back to them.
- File > Import reads Rhino (.3dm), FBX, Collada (.dae and .kmz, which SketchUp exports), Blender (.blend) and PLY files. Each comes in at its own size and place, grouped by its layers or collections.
- A Rhino file's meshes and polysurfaces come in as meshes, and its curves, text and points as 2D objects in plan, in Rhino's colours.
- File > Export writes Rhino 3DM (with your 2D linework), FBX, Collada for SketchUp, and PLY.
- Export IFC now carries each storey's height and each object's records as properties that ArchiCAD and Revit show.
- Drop a model on the start screen and it opens in a new drawing. Drop an ArchiCAD, Revit or DWG file and Rodeo tells you what to export from that app instead.`,
    "solids",
  ),
  release(
    "2026-11-03T12:31:00Z",
    "connectcad-connector-panels",
    "Connector panels in schematics",
    `ConnectCAD's schematic tools now include Connector Panel, for the custom panels in facilities boxes around a venue.
- Place input or output connectors one at a time or in a row. Each is named by its box and port (BOX1, MIC01), and the numbers count on as you place them. Click on a circuit to put a connector in it.
- Edit Device Array in the Object Info palette moves several connectors to another box, renumbers them, changes their connector or gives them more circuits.
- Create Panel View picks them up, so you can draw the panel's front from the schematic.`,
    "plug",
  ),
  release(
    "2026-11-03T12:30:00Z",
    "connectcad-panel-layouts",
    "Connector panel layouts",
    `ConnectCAD can now draw the front of your connector panels.
- Stage > ConnectCAD > Create Panel View draws the panels in your schematic as rack-mount plates, with each connector tagged and the device it's patched to written above it. The writing follows the schematic as you rename things.
- The Panel Connector tool in the Layout tools puts connectors on a panel one at a time, in a line or in a grid, linking them to the device's sockets in turn.
- A panel's Panel Builder lays out rows of connectors for you, adding rack units when they don't fit, and Create Schematic Devices turns a panel you drew into a device in the schematic.`,
    "plug",
  ),
  release(
    "2026-11-03T12:29:00Z",
    "connectcad-sheets",
    "Riser and cabling sheets",
    `ConnectCAD can now put the cable network on sheets for the installers.
- Stage > ConnectCAD > Create Riser Sheet makes a viewport of the cable paths on a sheet layer and tags each path with how many cables it carries, or opens the viewport's annotations so you can tag the paths yourself.
- Create Cabling Sheet shows one floor, with the cables between each two places drawn as arcs between them or as home runs pointing to where they go. You choose how many are drawn as arcs.`,
    "plug",
  ),
  release(
    "2026-11-03T12:28:00Z",
    "connectcad-analyze-routes",
    "Which cables run where",
    `ConnectCAD can now tell you which circuits run along each cable path.
- Stage > ConnectCAD > Analyze Cable Routes routes every circuit through the cable paths and gives each path its Cable Count; circuits it can't route are listed, and Mark up Circuits marks them.
- The Edit Cabling tool lists the circuits along a cable path you click, or between two drop points, with which share a route and their lengths. Double-click one to see its route on the drawing, or make a worksheet of the list.`,
    "plug",
  ),
  release(
    "2026-11-03T12:27:00Z",
    "connectcad-cable-route",
    "Cable routes and drop points",
    `ConnectCAD has a new Cable Route tool set.
- Cable Route draws cable paths at the cable heights you pick, rising or dropping where the height changes; a path started or ended on another joins it, making a network.
- Drop Point places where cables come out to equipment, named A, B, C…, and can split a cable path it's put in. Equipment names its drop point in Object Info.
- Calculate Cable Lengths now follows the shortest way through the cable paths for equipment that isn't racked side by side, adding each drop point's slack.`,
    "plug",
  ),
  release(
    "2026-11-03T12:26:00Z",
    "connectcad-cable-lengths",
    "Cable lengths from racks",
    `Stage > ConnectCAD now has Calculate Cable Lengths.
- Circuits whose equipment is in racks get a Calculated Cable Length: the height between them in one rack, or down, under the false floor and along the row for racks side by side.
- Set the equipment tail, the swan-neck at patch panels and the false floor depth, for all circuits or the selected ones; a length you typed is kept.
- Circuits it can't work out are marked on the drawing, and the circuit reports show the calculated length.`,
    "plug",
  ),
  release(
    "2026-11-03T12:25:00Z",
    "connectcad-rack-worksheet",
    "Rack equipment worksheet",
    `The ConnectCAD Layout tool set now has Make Rack Equipment Worksheet.
- Click over a rack, choose the columns and drag them into order, and a worksheet lists what's in the rack at each position from the top.
- Rack frames come with their modules by slot, free units show as Free rows, and equipment below the rack comes last.
- Totals for power, BTU and weight, and the free units on each side.`,
    "plug",
  ),
  release(
    "2026-11-03T12:24:00Z",
    "connectcad-rack-frame",
    "ConnectCAD Rack Frame",
    `The ConnectCAD Layout tool set now has the Rack Frame tool.
- Click over a rack to put a frame or a tray in it at the first free unit, with a grid of slots, power supplies at one side and an optional front door.
- Equipment set to Modular goes into the first frame with room, one or more slots wide, numbered from the top left.
- Move the frame up or down the rack, or move the rack, and its modules go with it.
- Slots that run off the frame or onto another module are refused.`,
    "plug",
  ),
  release(
    "2026-11-03T12:23:00Z",
    "simpler-start",
    "A simpler start screen",
    `The start screen is now one small card over the editor, which waits faded behind it.
- Open, New and From template, then your recent drawings: this computer's and your cloud drawings in one list.
- Sign in from the card's corner before you open anything.
- What's new, Feedback and Donate are links at its foot.`,
    "workspace",
  ),
  release(
    "2026-11-03T12:22:00Z",
    "connectcad-create-equipment",
    "ConnectCAD Create Equipment",
    `Stage > ConnectCAD Layout > Create Equipment makes equipment for your schematic's devices.
- One equipment item for each device name on the layers you choose, linked to its devices.
- Each goes where its device's Room, Rack and Rack U say: in its rack, round its layout room's walls, or round the drawing.
- Locations the drawing doesn't have are listed first, so you can create the equipment anyway or leave it out.
- The device data its equipment keeps is now greyed in a device's Object Info.`,
    "plug",
  ),
  release(
    "2026-11-03T12:21:00Z",
    "connectcad-equipment-item",
    "ConnectCAD Equipment Item",
    `The ConnectCAD Layout tool set now has the Equipment Item tool.
- Click over a rack to put equipment in it at the first free unit from the top, on its front or rear, full or half width.
- Equipment moves and turns with its rack; drag it off to stand it alone, or onto a rack to put it in.
- Named after a schematic device, it takes the device's make and model, and keeps the device's size and location up to date.
- Racks now count the power and weight of the equipment in them.`,
    "plug",
  ),
  release(
    "2026-11-03T12:20:00Z",
    "connectcad-equipment-rack",
    "ConnectCAD Equipment Rack 3D",
    `The ConnectCAD Layout tool set now has the Equipment Rack 3D tool.
- Click where the middle of the rack's front goes, then click toward where it faces.
- Choose a 4-post or 2-post rack, a console, or an enclosure, with rails, side panels and doors in 3D.
- Changing the overall height keeps the mounting area in whole rack units.
- A rack takes the Room ID of the layout room it stands in.
- Its power and total weight add up the devices whose Rack is its Rack ID.`,
    "plug",
  ),
  release(
    "2026-11-03T12:19:00Z",
    "connectcad-layout-room",
    "ConnectCAD Layout Room",
    `A new ConnectCAD Layout tool set starts with the Layout Room tool, the room that equipment racks go in.
- Draw a room as a rectangle or a polygon. Its Room ID shows in its top left corner.
- Rooms can sit inside other rooms, and their IDs join with dots, such as MAIN.AV1.
- Turn off 2D only to see the room's walls up to its height in 3D.
- AEC > Create Objects from Shapes can turn closed shapes into layout rooms.
- The Rack Ruler has moved into this tool set.`,
    "plug",
  ),
  release(
    "2026-11-03T12:18:00Z",
    "connectcad-devices-from-list",
    "ConnectCAD devices from a list",
    `Create Devices from Worksheet builds a schematic's devices from an equipment list.
- Pick a worksheet, or a CSV or Excel file, and say which column holds the make, model, quantity, name and so on.
- Each row makes its quantity of devices, counting those the drawing already has.
- A new device of a make and model the drawing has comes with the same sockets.
- Other columns are kept in an Imported Device Data record on each device.`,
    "plug",
  ),
  release(
    "2026-11-03T12:17:00Z",
    "connectcad-lists",
    "ConnectCAD cable lists",
    `Three new ConnectCAD commands work from a cable list, such as one edited on site.
- Convert Report to List freezes a report worksheet as a list.
- Compare Cable List and Drawing marks numbers that differ and circuits missing from either side.
- Make Connections from List draws the circuits the list has and the drawing hasn't.
- A list can be a worksheet in the drawing, or a CSV or Excel file.`,
    "plug",
  ),
  release(
    "2026-11-03T12:16:00Z",
    "connectcad-transfer",
    "ConnectCAD Device eyedropper",
    `The Device tool can now copy one device's setup onto others, as Vectorworks' Pick Up and Apply modes do.
- Pick Up a device, then click another device or a selection to apply it.
- Sockets with the same name move to match, and the device's other sockets are added.
- Make, model, physical and location data come across; names and tags stay.
- Preferences: same make or model only, what to do with extra sockets, and records.`,
    "plug",
  ),
  release(
    "2026-11-03T12:15:00Z",
    "connectcad-hopover",
    "ConnectCAD HopOver",
    `HopOver now works on ConnectCAD circuits, and sits in the ConnectCAD Schematics tool set.
- Click a circuit where another crosses it: it hops over that circuit in a half circle.
- The hop is kept with the circuit and follows when either circuit or its devices move.
- Click the hop again to take it off; select a circuit first to give it priority.`,
    "plug",
  ),
  release(
    "2026-11-03T12:14:00Z",
    "connectcad-reroute",
    "ConnectCAD ReRoute Circuits",
    `New in the ConnectCAD Schematics tool set: the ReRoute Circuits tool.
- Select circuits, then click the one they should follow to bus them on its run.
- Display Breakout Nodes marks where each circuit joins and leaves the bus.
- Drag instead of clicking to space them a set distance apart, so they run parallel.`,
    "plug",
  ),
  release(
    "2026-11-03T12:13:00Z",
    "connectcad-adapter",
    "ConnectCAD Adapter",
    `New in the ConnectCAD Schematics tool set: the Adapter tool.
- Click a device's socket to put an adapter on it, with one socket or several (L, R).
- The socket's circuits move to the adapter, named by both sockets (OUT1-L).
- Adapters follow their device; drag one off and it shows a warning until you drop it on another socket.`,
    "plug",
  ),
  release(
    "2026-11-03T12:12:00Z",
    "connectcad-combine-panels",
    "ConnectCAD Combine and Split Panels",
    `New in Stage > ConnectCAD: Combine Panels and Split Panels.
- Combine Panels makes the selected ports of one panel a single device, with a row for each port.
- Split Panels turns a panel device back into one device a port.
- Circuits stay joined to their ports both ways.`,
    "plug",
  ),
  release(
    "2026-11-03T12:11:00Z",
    "connectcad-panels",
    "ConnectCAD term panels and jackfields",
    `New in the ConnectCAD Schematics tools: Term Panel, Jackfield and Linked Jackfield.
- Each places one port of a panel, video, audio, data, optical or DIN rail. A row of them counts its ports on.
- Ports of one panel share its name, such as JA1, and Check Drawing doesn't flag that. It warns of a port used twice.
- Click on a circuit to put a port in it. A term panel's port takes the circuit from either side.`,
    "plug",
  ),
  release(
    "2026-11-03T12:10:00Z",
    "connectcad-distribution-amplifier",
    "ConnectCAD distribution amplifiers",
    `New in the ConnectCAD Schematics tools: Distribution Amplifier.
- Place a video or audio DA: one input, with a loop-thru if you like, to as many outputs as you need.
- Click on a circuit to put the DA in it. The circuit runs to the DA's input and on from its first output.
- Linear Array places a numbered row. Change a DA's outputs or loop-thru in the Object Info palette.`,
    "plug",
  ),
  release(
    "2026-11-03T12:09:00Z",
    "connectcad-legend",
    "ConnectCAD signal legend",
    `New in the ConnectCAD Schematics tools: Legend.
- Click to place a key to the signals on the layer, then click again to set its angle.
- Each signal shows a sample of its circuit line in its colour, its name and how many circuits carry it.
- Change the title or hide the counts in the Object Info palette; Refresh Legend picks up circuits added since.`,
    "plug",
  ),
  release(
    "2026-11-03T12:08:00Z",
    "connectcad-socket-loop",
    "ConnectCAD socket loops",
    `New in the ConnectCAD Schematics tools: Socket Loop, and rows of sockets.
- Socket Loop joins two inputs side by side so the signal passes through to the next device. Click a looped socket to take the loop off.
- The second socket of a loop feeds the next device with the Connect tool, and its circuit runs round its own device.
- Socket and Socket Loop have a Linear Array mode: click where a row starts and where it ends to fill it with sockets or looped pairs.`,
    "plug",
  ),
  release(
    "2026-11-03T12:07:00Z",
    "connectcad-external",
    "ConnectCAD externals",
    `New in the ConnectCAD Schematics tools: External, for feeds to and from equipment outside the system.
- Click to place one, or switch to Linear Array and click twice for a numbered row of them.
- Choose Input, Output or Bi-Directional, and Left or Right External, in the tool bar.
- Give an external more circuits, a new signal or the other facing in the Object Info palette. Circuits already joined stay joined.
- Externals connect, check and report like devices.`,
    "plug",
  ),
  release(
    "2026-11-03T12:06:00Z",
    "connectcad-reports",
    "ConnectCAD reports",
    `New in Stage > ConnectCAD: five reports, each made as a new worksheet and opened.
- Current Layer and All Layers Circuit Report list every circuit by number, with its signal, cable and both ends.
- Current Layer Device Report lists the layer's devices with power, BTU and weight, and totals them by description.
- Device Connections Report shows where each socket on each device goes, or that it isn't connected.
- ConnectCAD Parts Report lists each device once and counts the parts by description.
- Reports keep the values as they are when made. In a drawing with no worksheet yet, the report shows in a dialog.`,
    "sheet",
  ),
  release(
    "2026-11-03T12:05:00Z",
    "connectcad-check",
    "Check a ConnectCAD drawing",
    `New in Stage > ConnectCAD:
- Connect Selected joins the facing sockets of the devices you select, all at once. With one device selected, click the device to connect it to.
- Check Drawing marks duplicate device names, socket names and cable numbers, circuits that have lost a socket, and circuits joining different signals. Select a markup to read the problem; Next Markup steps to its twin.
- Clear Markup takes the marks away.
- Renumber ConnectCAD Objects names the selected devices in order, by number or letter, with a prefix and delimiter you choose.`,
    "filecheck",
  ),
  release(
    "2026-11-03T12:04:00Z",
    "connectcad-schematics",
    "ConnectCAD schematics",
    `A new ConnectCAD Schematics tool set draws signal flow diagrams.
- Device draws a device's box: click its corners, or click twice for the usual size. Names count on (DEV1, DEV2…).
- Socket adds inputs (green), outputs (red) or both down a device's sides, each with a signal and a connector. Edit Sockets… in Object Info lists them all.
- Connect joins an output to an input: the circuit runs square between them, coloured by its signal, or through the corners you click. Multi Connect joins every free socket of a signal at once.
- Move a device and its circuits follow. Delete one and its circuits show a warning triangle.
- Stage > ConnectCAD > Number Cables numbers circuits by signal (V001, A001…), source device or one sequence; Clear Cable Numbers takes them off.`,
    "plug",
  ),
  release(
    "2026-11-03T12:03:00Z",
    "create-lectern",
    "Lecterns for events",
    `Stage > Event > Create Lectern… places a lectern on your stage.
- Pick one of five lecterns in the dialog, which shows it from the front, the side and above.
- Click where it stands, then click the way it faces the audience. It goes in as a symbol: its outline in plan, solids in 3D.
- Custom Attributes makes a new symbol under a name you type, coloured by a class or with its own fill, pen and texture.
- Over a stage built in 3D, the lectern stands on the stage's top.`,
    "furniture",
  ),
  release(
    "2026-11-03T12:02:00Z",
    "smooth-cloud-orbit",
    "Smoother 3D in cloud drawings",
    `Orbiting a large cloud drawing in 3D no longer stalls after every drag.
- To show collaborators where you point, Rodeo found the spot under your pointer whenever it rested over the model, even with no one else there; on a big model that froze the view for a tenth of a second each time.
- It now looks only while someone else in the drawing has 3D open.`,
    "speed",
  ),
  release(
    "2026-11-03T12:01:00Z",
    "video-camera",
    "Video cameras for events",
    `Visualization > Video Camera places a camera on a tripod or pedestal with a lens, a body and a picture format. Pan, tilt and zoom it in Object Info, show its field of view in plan, and click Activate Camera to see the shot in 3D.`,
    "camera",
  ),
  release(
    "2026-11-03T12:00:00Z",
    "agents-no-step-limit",
    "Agents keep going, and tidier side panels",
    `Agents now work until a job is done, and the top bar lines up with the side panels.
- An agent no longer stops after 60 steps to ask whether to carry on; Stop ends it whenever you like
- The Agents settings are gone: Rodeo picks the models, and agents always hand work to helpers when it helps
- A line now divides the top bar's ends from the open side panels beneath them, and a side panel is never narrower than the top bar's buttons above it`,
    "agent",
  ),
  release(
    "2026-11-02T13:45:00Z",
    "viewport-annotations",
    "Edit a viewport's annotations",
    `Right-click a sheet viewport and choose Edit Annotations, or double-click it: its annotations open at the viewport's scale over what it shows, so dimensions, notes and tags drawn there snap to the drawing and stay with the viewport. Exit Viewport Annotation goes back to the sheet.`,
    "section",
  ),
  release(
    "2026-11-02T13:44:00Z",
    "lighting-device-data",
    "Lighting data to and from Lightwright",
    `Swap instrument data with Lightwright and spreadsheets.
- File > Export > Export Lighting Device Data writes every instrument's fields as a tab-delimited file, UID first, with the fields you tick.
- File > Import > Import Lighting Device Data reads one back, or a CSV or Excel sheet: AutoLink matches its columns to fields, and you can link them by hand and save the links.
- Matching instruments update in one undo step; rows that match none come in as new instruments below the drawing.`,
    "records",
  ),
  release(
    "2026-11-02T13:43:00Z",
    "align-plane",
    "Lay objects on a working plane",
    `Put a 3D object down on any plane.
- The 3D Modeling set's Align Plane lays the selected objects on the active working plane, or the layer plane when none is set.
- Surface mode: click a face and the object turns to sit on the plane by that face.
- Three Points mode: click three points on the object; the first goes to the plane's origin, the second along its x axis, the third to its y side.
- Clicks near a corner snap to it, and the whole move is one undo step.`,
    "solids",
  ),
  release(
    "2026-11-02T13:42:00Z",
    "auto-hybrid",
    "Plans from 3D models",
    `Show any 3D model as a proper plan.
- Select 3D objects, then AEC > Create Auto Hybrid.
- Top/Plan shows where a cut plane slices them, with the edges below and above it; 3D views show the model as it is.
- 2D Appearance sets the cut's height and each part's class, fill and pen, and dashes the hidden lines.
- Modify > Edit Auto Hybrid opens the model to change; leaving it draws the plan again.`,
    "solids",
  ),
  release(
    "2026-11-02T13:41:00Z",
    "wall-framer",
    "Frame walls with studs",
    `Frame a building's walls in one go.
- AEC > Framing > Wall Framer frames the walls on the layers you tick, each wall class with its own stud spacing, lumber and plates.
- Studs and plates, with king studs, jacks, headers, cripples and sills round every door and window.
- The model goes on layers of its own: 3D, a plan, and an elevation of every wall.
- Take-off and wall info worksheets count the members and the sheets that cover them.`,
    "walls",
  ),
  release(
    "2026-11-02T13:40:00Z",
    "create-joists",
    "Frame a floor with joists",
    `Frame a floor in one go.
- Select a floor outline, and any stair openings inside it, then AEC > Framing > Create Joists.
- Click the way the joists run: they're previewed as you move, laid out at your spacing and cut to the rim members.
- Rims go round the edge, lapped or mitred, and headers ring each opening.
- Every member is drawn in plan and in 3D, with a Joist Take-Off worksheet counting them.`,
    "walls",
  ),
  release(
    "2026-11-02T13:39:00Z",
    "tree-survey-import",
    "Import a tree survey",
    `Bring an arborist's tree survey straight into the drawing.
- AEC > Existing Trees > Import Tree Survey File reads Excel workbooks and tab- or comma-delimited files.
- Map each column to a tree parameter or a location, with its unit. Columns are guessed from their names.
- Make existing trees, 2D loci or 3D loci, and keep any columns in a custom record.
- Latitude and longitude use the drawing's georeferencing.
- Save your column mapping to reuse it on the next survey.`,
    "site",
  ),
  release(
    "2026-11-02T13:38:00Z",
    "retaining-walls",
    "Retaining walls on a site",
    `Hold the ground back with a wall.
- Select connected walls or an extrude, then AEC > Terrain > Create Retaining Wall Site Modifier.
- Each side of the wall takes its own height, by the wall's top or bottom or the terrain, with a pad at its foot.
- Change heights by edge or by corner in Object Info, and Reshape moves its corners.
- Send to Surface now works on it and on massing models.
- Wall peaks and stepped walls aren't supported yet.`,
    "site",
  ),
  release(
    "2026-11-02T13:37:00Z",
    "massing-model",
    "Massing models",
    `Block out buildings on a site with the new Massing Model tool in Site Planning.
- Draw an outline, and get walls, floors and a hipped or flat roof to the height and floor count you set.
- Plan shows the roof or the footprint, with a label of the name and gross area.
- It can level a pad under itself and add grade limits round it on a site model.
- Reshape moves its corners. Create Objects from Shapes makes one from any closed shape.
- Custom roofs from a profile aren't done yet.`,
    "site",
  ),
  release(
    "2026-11-02T13:36:00Z",
    "site-labels-snapshots",
    "Contour labels and site snapshots",
    `Put contour labels exactly where you want them, and keep a second view of a site model that stays put while the model changes.
- AEC > Terrain > Add Contour Labels places a label wherever a line of clicks crosses a contour
- Edit Contour Labels drags a label along its contour, adds one on any contour, or deletes one
- Create a Snapshot in a site model's Object Info keeps it as it is now, until you click Unfreeze
- Snapshots have an opacity and, for coloured elevations or slopes, a legend with a title and an order`,
    "site",
  ),
  release(
    "2026-11-02T13:35:00Z",
    "site-model-editing",
    "Edit a site model's ground",
    `Crop a site model, sculpt its surface, cut swales and raise berms, and edit its contours. Each edit stays in the drawing as a modifier you can move or delete.
- AEC > Terrain > Edit Site Model Crop draws a border to reshape; the source data stays, so deleting the border brings the ground back
- Edit Existing or Proposed Surface: the Sculptor raises or lowers the ground by a drag or a typed distance, across a radius with soft falloff or on a single vertex, edge or triangle
- The same tool adds vertices and draws swales and berms with a width, a depth and a flat, rounded or sharp profile
- Edit Existing or Proposed Contours: pick a contour to reshape or move, or draw a new one at a set height`,
    "site",
  ),
  release(
    "2026-11-02T13:34:00Z",
    "site-path-modifiers",
    "Path site modifiers",
    `Carve a road or a path into a site model.
- Pathway Path takes a centre line and a width
- Boundary Path takes an outline and works out the centre line
- Longitudinal and transverse profiles set heights along and across it
- Fit to Surface lays it on the ground, and Reshape moves its corners`,
    "site",
  ),
  release(
    "2026-11-02T13:33:00Z",
    "site-modifiers-more",
    "More site modifiers",
    `Shape a site model with more than pads and limits.
- Pad with Retaining Edge draws the pad and the edge the grading stops at
- Aligned takes its corner heights from the pads and lines it touches
- Open Edge Line sets heights along a line that isn't closed
- Spoil Pile adds an even thickness, and Texture Bed paints the ground in its class's texture
- Apply To sends any of them to the existing or proposed surface
- Create Objects from Shapes turns selected shapes into any of them`,
    "site",
  ),
  release(
    "2026-11-02T13:32:00Z",
    "survey-input",
    "Survey input",
    `Survey points can now come straight into a drawing, ready to make a site model from.
- Import Survey File reads text files and Excel workbooks, in the usual point, northing, easting and elevation orders and units, and brings far-off coordinates to the origin.
- Grid Method Entry takes a grid of elevations off a paper map: type them in a table or paste a block from a spreadsheet.
- Stakes now hold their height, so a site model and the Grade tool can read them.`,
    "site",
  ),
  release(
    "2026-11-02T13:31:00Z",
    "zone-visual-influence",
    "Zone of Visual Influence",
    `Terrain can now show what can and can't be seen from a point on a site: pick the model and an eye height, click where you're standing, click again.
- The ground out of sight turns dark, in plan and in 3D, and a note says how much of the site that is.
- It reads the proposed surface, so a new pad or grade changes the answer when you run it again.
- Only the ground blocks the view for now, not buildings or plants.`,
    "site",
  ),
  release(
    "2026-11-02T13:30:00Z",
    "grade-tool",
    "Grade tool",
    `Site Planning has a Grade tool: click two ends, type any two of the elevations, the grade or the rise, and it draws the line with its slope, elevations and a downhill arrow.
- Grades that share an end share its elevation and move together, and a new end on a grade splits it.
- A grade can read its heights from a site model, or change the model at the next Update as a line of known heights.
- Its settings mark grades or elevations out of a range, and Create 3D Loci at Grade Points drops a point at each end.`,
    "site",
  ),
  release(
    "2026-11-02T13:29:00Z",
    "site-grading",
    "Site grading",
    `Site models now help you balance a site, not just draw it. Find where a slope from a pad meets the ground, or put in a pad that balances cut and fill.
- Create Grade Limits from Planar Pad puts limits a set distance from a pad, or where a batter slope meets the ground.
- Create Planar Pad from Grade Limits finds the level that makes cut and fill equal, with one slope or one per side.
- Site Model Section draws the existing and proposed ground along any line, with stations and elevations.
- Create Site Model Volume List reports each triangle's areas, volumes, cut and fill as a text file, worksheet or group.
- View > Show or Hide Site Modifiers clears them off the drawing and keeps what they did.`,
    "site",
  ),
  release(
    "2026-11-02T13:28:00Z",
    "site-model",
    "Site models",
    `Build terrain from survey points, shape it with pads and grade limits, and read off the cut and fill.
- AEC > Terrain > Site Model from Source Data triangulates selected 3D loci and 3D polygons; Site Model from Boundary makes a flat one inside a closed shape
- Six plan styles with contour labels, flow arrows and a cut and fill area, and ten 3D styles from mesh to layer cake, in Object Info or Site Model Settings
- The Site Modifiers tool in Site Planning draws Grade Limits and Planar Pads; a striped border says the model needs updating
- Object Info shows areas, volumes, cut, fill and net, and Send to Surface puts selected objects on the ground
- Vectorworks' own site models aren't changed; other modifiers, snapshots and sculpting aren't here yet`,
    "site",
  ),
  release(
    "2026-11-02T13:27:00Z",
    "adjacency",
    "Adjacency diagrams",
    `Space Planning can now plan which rooms belong together.
- Space Link joins two spaces, its line heavier the stronger their relationship
- Adjacency Score adds up each link's length times strength, so you can see a layout improve as you drag rooms
- Adjacency Matrix and Stacking Diagram lay out the spaces by relationship and by floor
- AEC > Space Planning > Import Adjacency Matrix builds it all from a spreadsheet
- Everything follows the spaces as they move, and undoes together`,
    "grid",
  ),
  release(
    "2026-11-02T13:26:00Z",
    "class-layer-mapping",
    "Class and Layer Mapping",
    `Tidy a drawing's classes and layers in one go.
- Tools > Class and Layer Mapping lists every class and design layer with the name it's to have.
- A new name renames it, another's name merges with that one, and a blank deletes it with the objects on it, after saying how many.
- Load and Save use Vectorworks' mapping files, so the same tidy-up works on similar drawings.
- It's one undo step.`,
    "workspace",
  ),
  release(
    "2026-11-02T13:25:00Z",
    "lighting-accessory",
    "Lighting accessories",
    `Barn doors, top hats and scrollers on your lighting devices.
- The Lighting Accessory tool in Rigging adds any of 12 generic accessories with a click, or to every selected device with Apply to Selection.
- A device draws them in plan: lens accessories in front of it, body ones a third of the way back, clamps and safety cables on its hanging point.
- Each adds its weight to the device's, so Total Hung Weight and Load Check count it. The weights are generic figures.
- Remove takes the last one off a device, or all of them off the selection.`,
    "grid",
  ),
  release(
    "2026-11-02T13:24:00Z",
    "hanging-position",
    "Hanging positions",
    `Name a place where lights hang, and its devices follow it.
- Stage > Lighting > Convert to Hanging Position turns pipes, trusses or any geometry into a named position, keeping the geometry or making a symbol of it. The Hanging Position tool in Rigging places more from a symbol.
- Devices take its name: those selected, loose ones in its box, and new ones placed on it, which it outlines as the Lighting Device tool passes over.
- Object Info renames its devices with it, sets their trim height, and inserts an Equipment Summary Key of just that position.
- Auto Number numbers its devices across the page from a start and increment, and Auto Number Positions does every position by its own settings.`,
    "grid",
  ),
  release(
    "2026-11-02T13:23:00Z",
    "blank-symbols",
    "Symbols in new drawings",
    `Symbols now work in a brand new drawing, and in any file that has none yet.
- Create Symbol used to refuse there because it had no symbol to copy settings from
- Placing, editing and replacing symbols, and bringing a model in as a symbol, work too
- These symbols haven't been opened in Vectorworks yet`,
    "shapes",
  ),
  release(
    "2026-11-02T13:22:00Z",
    "trees-from-loci",
    "Existing trees from loci",
    `Survey points can now become existing trees.
- AEC > Existing Trees > Create Existing Trees from Loci works on selected loci and symbols
- Map a record's fields to the tree's number, names, canopy, DBH and more, each with its own unit. The mapping is guessed from the field names to start
- Preserve Record keeps the survey data on the new tree
- Fields with no tree parameter, such as Height and Condition, stay in the record
- Also fixed: a new group could inherit a record attached to an existing group`,
    "site",
  ),
  release(
    "2026-11-02T13:21:00Z",
    "chain-extrude",
    "Chain Extrude",
    `A new Building Shell tool for awnings, cornices and crown moldings.
- Select a back shape and any shapes in front of it, then click a path. The back shape runs along it with mitred corners
- The front shapes repeat as ribs, centred along each side and on the corners' bisectors
- Object Info changes Flip, ribs, thickness, spacing, datum and elevation, and redraws it
- Draw New Path replaces the path, but the path can't be reshaped and the profile can't be edited afterward`,
    "walls",
  ),
  release(
    "2026-11-02T13:20:00Z",
    "shell-surfaces",
    "Shell Solid thickens surfaces",
    `Shell Solid now gives thickness to open surfaces and flat shapes, as well as hollowing solids.
- Click an open surface, or the line of a closed flat shape or 3D polygon. Shift-click chooses several
- The shell shows before it's made, and Inside or Outside sets which side it grows on
- Faces stay the set thickness apart over folds and curves; a thickness that would make a curved surface cross itself is refused
- Each result is a mesh, so its thickness can't be changed afterward`,
    "solids",
  ),
  release(
    "2026-11-02T13:19:00Z",
    "surface-array",
    "Surface arrays",
    `Model has Create Surface Array, for patterned panels, frameworks and curtain walls.
- Select a flat object or open surface for the base, and what to repeat on it.
- Set repetitions or a fixed size each way, with offset and shift factors, an origin and a rotation. The 3D view shows the array as you change them.
- Choose whether items at the edge overlap it, are left out, or are trimmed to it.
- Items stand along the surface's normal where they land, on either side of it.
- It makes a plain group, not an array you can edit later: undo and make it again, the dialog remembers its values.
- Text and images aren't repeated.`,
    "solids",
  ),
  release(
    "2026-11-02T13:18:00Z",
    "mesh-plan",
    "Meshes show in Top/Plan",
    `What the 3D Modeling tools make no longer vanishes when you go back to plan.
- A mesh draws from above, as its rims, sharp folds and the edges where it turns away.
- A click on those lines selects it, and dragging it moves them.
- A mesh in a symbol or plug-in, or grouped with a plan drawing, leaves plan to that drawing.
- A viewport's view of a mesh still shows nothing of it.`,
    "solids",
  ),
  release(
    "2026-11-02T13:17:00Z",
    "analysis-tool",
    "Measure and read curves in 3D",
    `The 3D Modeling set has the Analysis tool, in the 3D view.
- Proximity: click two solids, surfaces, curves or 3D loci. It marks where they come nearest with 3D loci and tells you how far apart that is.
- Where they cross it marks that instead: 3D loci for a curve, a 3D polygon for two solids.
- Interrogation: click a curve or surface and move along it to see its curvature circle in red and its tangent or normal in blue.
- Click again for its radius and curvature there, and add the circle, the line or 3D loci to the drawing.
- Curvature is worked out from neighbouring points, since curves are polylines and surfaces triangles here, so a corner in a polyline reads as a tight circle.`,
    "solids",
  ),
  release(
    "2026-11-02T13:16:00Z",
    "project-tool",
    "Project curves onto solids",
    `The Project tool sends a curve along its plane's normal through a solid or surface.
- Split cuts the object along the curve into a group of pieces
- Trim takes away the side you click
- Add stands a rib on a solid, upward, downward or both, until it meets the first face
- Open curves work for Split and Trim if both ends lie outside the object
- Results are meshes with no history, up to about 4,000 triangles`,
    "solids",
  ),
  release(
    "2026-11-02T13:15:00Z",
    "extract-tool",
    "Extract points, curves and surfaces",
    `The Extract tool takes geometry off a solid or surface and leaves the object as it was.
- Extract Point puts 3D loci at the start, end and middle of an edge, and at a circle's centre
- Extract Curve follows edges with 3D polygons
- Extract Iso-parametric Curves slices a face along or across at the click
- Extract Surface copies a face as an open mesh, or its outline with Create Planar Objects
- Shift-click to choose several, then Apply or press Enter
- Results are 3D polygons, 3D loci and meshes, not NURBS`,
    "solids",
  ),
  release(
    "2026-11-02T13:14:00Z",
    "locus-3d",
    "3D loci",
    `Mark points in space with the 3D Locus tool, and make them from survey data.
- Click to place one in Top/Plan or in the 3D view, on a face, a working plane or at an elevation
- Edit its X, Y and Z in Object Info
- AEC > Survey Input > 3D Polygons to 3D Loci puts one at each vertex, and 2D Polys to 3D Source Data can make them too
- Modify > Convert > Stake Object from 3D Locus turns them into labelled stakes
- 3D loci can only be clicked in Top/Plan for now`,
    "site",
  ),
  release(
    "2026-11-02T13:13:00Z",
    "deform-tool",
    "Twist, taper, bulge and bend solids",
    `The 3D Modeling set has the Deform tool, working right on the model in the 3D view.
- Twist Solid turns a solid about an axis, past a full turn if you like. Twist Face twists one face and the faces next to it, leaving the rest alone.
- Taper Solid and Bulge Solid scale a solid along its height, by the same ratio both ways or only along one direction.
- Bend Solid lays a solid round an arc along a spine you click, both ways or one way, for the spine's length or the whole object.
- Click to choose, click for the centre and the reference line, then move the pointer to preview it, or type the angle or ratio. A working plane, if you have one on, says where the centre goes.
The result is a mesh of many small faces, and can't be changed back by a number afterward.`,
    "solids",
  ),
  release(
    "2026-11-02T13:12:00Z",
    "push-pull-offset-edge",
    "Push and pull faces",
    `Two more tools in the 3D Modeling set, both working right on the model in the 3D view.
- Push/Pull. Click a face, move the pointer to see the change, and click to set it, or type the distance. Extrude Face adds a slab with square sides or cuts one in, on flat or curved faces, and raises a flat closed curve into a solid. Move Face slides a flat face, its neighbours running on to meet it and anything standing on it going along. Sub-Face does this to the part of a face a curve marks out.
- Offset Edge. Offsets an edge or a whole loop across a flat face or off it, as a 3D polygon. Turn on its Push/Pull mode to go straight on and push or pull what it marks out.
Results on solids are meshes, and don't keep a history of the push to edit later.`,
    "solids",
  ),
  release(
    "2026-11-02T13:11:00Z",
    "power-pack-fillet-stitch",
    "Fillet, stitch, extend and rebuild surfaces",
    `The rest of Model > 3D Power Pack's surface editing, working on meshes and 3D polygons.
- Create Fillet Surface rounds the corner between two open meshes with a circular, linear or blended section, and can trim them back to it
- Stitch and Trim Surfaces finds the volumes that crossing surfaces enclose, trims away the flaps and makes each a closed mesh
- Extend NURBS carries a 3D polygon past an end, or a mesh past an edge, straight on or following its curve
- Rebuild NURBS redraws 3D polygons and four-sided or tube-shaped meshes with a chosen number of points, showing the maximum deviation
- Extend, Rebuild and Fillet preview in orange in the 3D view while their dialogs are open`,
    "solids",
  ),
  release(
    "2026-11-02T13:10:00Z",
    "power-pack-surfaces",
    "Planar caps, drapes and unfolding",
    `Model > 3D Power Pack now makes and flattens surfaces.
- Create Planar Caps closes a solid's open ends, and Add Solids now joins meshes, so the caps and the solid become one closed mesh
- Create Surface from Curves fills one closed curve or open curves that meet end to end, flat, between four sides, or stretched across
- Create Drape Surface hangs a rectangular surface over the selected objects, down to a Plane Z Value
- Revolve with Rail turns a profile round an axis, its farthest point following a rail: a tent over a square, for one
- Unfold Surfaces lays developable surfaces out flat as polygons, a cylinder as a rectangle and two circles
- Results are meshes of flat pieces rather than NURBS surfaces`,
    "solids",
  ),
  release(
    "2026-11-02T13:09:00Z",
    "loft-surface",
    "Loft Surface and 3D Polygon",
    `The 3D Modeling tool set can now loft a shape through curves, and draw the curves to loft.
- Loft Surface goes through cross sections of any shape, with no rail, one rail or two.
- Click each curve in the 3D view, then Loft: reverse a curve or move its start, and choose Ruled, Closed, Create Solid and Keep Curves, with the 3D view showing the result as you go.
- 3D Polygon draws corner by corner, at an elevation in Top/Plan, or on a face or at that elevation in the 3D view.
- Rodeo has no NURBS, so curves stay polygons and the loft is a mesh of flat pieces.`,
    "solids",
  ),
  release(
    "2026-11-02T13:08:00Z",
    "solid-edge-tools",
    "Chamfer, fillet, shell and taper solids",
    `The 3D Modeling tool set can now change a solid's edges and faces, in the 3D view.
- Chamfer Edge and Fillet Edge cut a single edge, all of a cylinder's rim from one click, a face's edges or every edge.
- Shell Solid hollows a solid to a thickness, inside or outside, leaving the faces you click open.
- Taper Face leans a face by an angle, turning about where it meets a face you click first.
- Click to choose, Shift-click for more, drag to orbit, then Apply or press Enter.
- The result is a mesh you can edit again with these tools, but its setback or radius can't be changed afterward.`,
    "solids",
  ),
  release(
    "2026-11-02T13:07:00Z",
    "focus-along-path",
    "Focus lights along a path",
    `Focus a whole row of lights in one go.
- Select some lighting devices, choose Focus Lighting Devices Along Path in the Rigging tools, then click a shape or draw a path.
- Each beam lands on the closest point of the path, or the beams spread evenly along it.
- You see each beam and its centre line as you move, before anything changes.
- Preferences can mark each spot with a numbered focus point.`,
    "fasteners",
  ),
  release(
    "2026-11-02T13:06:00Z",
    "equipment-key",
    "Equipment Summary Key",
    `Put a table of your equipment right on the drawing for crews and clients.
- The Equipment Summary Key in the Rigging tools lists lighting devices by type and other plug-in objects, with how many of each and a total.
- Add summaries of the gels, gobos and circuits in use, with colour swatches for the gels.
- Filter a key to one hanging position, and it shows that position's height too.
- Items and Elements chooses what's listed, symbols included. Click Refresh after the drawing changes.`,
    "records",
  ),
  release(
    "2026-11-02T13:05:00Z",
    "photometers",
    "Photometer and Photometric Grid",
    `Read how much light lands where, from the lighting devices in your drawing.
- The Photometer in the Rigging tools shows the light at one point, in footcandles or lux depending on the drawing's units.
- The Photometric Grid shows readings across an area. Place it along its center line or its edge, and tilt it for a raked stage.
- Threshold Settings colours each reading, so dim and hot spots stand out.
- Click Refresh in Object Info after moving a light. The numbers come from Rodeo's own beam model, so treat them as estimates.`,
    "gears",
  ),
  release(
    "2026-11-02T13:04:00Z",
    "export-kml",
    "Export KML and a compass ring",
    `Send the 3D model to Google Earth, and see true north on the view cube.
- File > Export > Export KML writes the 3D objects at their place on the Earth, a folder for each layer and a placemark for each object.
- A georeferenced drawing's place fills in by itself. Otherwise type a reference point, its latitude and longitude and Page North.
- Z Height Offset lifts the model off the ground, and you can send the active layer or all the visible ones.
- In a georeferenced drawing the Onscreen View Control now has a compass ring with N at true north. Show Compass Ring turns it off.`,
    "site",
  ),
  release(
    "2026-11-02T13:03:00Z",
    "georeferencing",
    "Georeferencing and the GIS tools",
    `You can now place a drawing on the Earth and measure over it.
- File > Document Settings > Georeferencing sets where the origin is and the angle to true north, in a local system, UTM or Pseudo-Mercator.
- The new GIS tool set has Graticule, Great Circle, Survey Point and GIS Stake, and Modify > Move Geographic moves things to a latitude and longitude.
- Georeferencing is kept in this browser under the file's name, not in the file. There are no other coordinate systems or background maps yet.`,
    "site",
  ),
  release(
    "2026-11-02T13:02:00Z",
    "create-roof",
    "Create Roof",
    `AEC > Create Roof puts a roof over the walls or closed shape you've selected.
- It hips every edge, with valleys at inward corners, so L and T plans work. Click an edge in the dialog to make it a gable.
- Set the eave profile, thickness, pitch, bearing height, eave height and overhang, and Calculate works out any of those last four.
- The roof is a plain group of plan and solid, so to change it, make it again. There are no styles, dormers or skylights yet.`,
    "walls",
  ),
  release(
    "2026-11-02T13:01:00Z",
    "hvac",
    "HVAC ducts and fittings",
    `The MEP tool set can now lay out ductwork, in plan and in 3D.
- Straight Duct, Elbow Duct, Flex Duct, Vertical Duct, Transition, Splitter, Damper, Diffuser and Outlet.
- Rectangular or round, at the height you set, with an optional size label and a marker giving the height of the top and bottom.
- Fittings don't join up by themselves yet, and there are no flanges or insulation.`,
    "gears",
  ),
  release(
    "2026-11-02T13:00:00Z",
    "parking-spaces",
    "Parking Spaces tool",
    `Site Planning has a new Parking Spaces tool: click to place a whole row, or press and drag to turn it.
- Single bays, double bays or parallel spaces, at any angle, with a straight or angled header.
- Accessible spaces with their symbol and aisles, at either end of the row.
- Numbers, bumpers, and a choice of which stripes show, with the stripes and bumpers in 3D too.
- It's drawn as plain objects in a group, so to change a row, place it again.`,
    "site",
  ),
  release(
    "2026-11-02T12:59:00Z",
    "fasteners-holes-3d",
    "The rest of the fasteners in 3D, and holes to cut",
    `Every fastener with a 3D tool in Vectorworks now has one here, and the hole tools can cut a real solid.
- Cotter Pin, Wing Nuts, Retaining Rings and Washers, Eye, Swing, Swing Eye, T, U and J Bolts, Thumb Screw, Carriage Bolt, Lag Screw, Wood Screw and Sheet Metal Screw - 3D: a solid and its plan, from the same sizes as the 2D tool.
- Hole - Drilled and Hole - Tapped (Metric, Inch) - 3D: a solid hole with the mouth at the layer's level. Select it with a solid and choose Subtract Solids to cut it.
- There are no threads, or slots and recesses in screw heads, and a tapped hole is its tap drill's size.`,
    "fasteners",
  ),
  release(
    "2026-11-02T12:58:00Z",
    "bolt-and-nut",
    "Bolt and Nut tools",
    `Detailing has Bolt and Nut in inch and mm, a bolt through a joint with everything that goes on it.
- Hex or square bolts and nuts (inch), narrow, regular or wide washers, lock washers top and bottom
- The bolt's length follows the joint and its stack, in standard lengths, or you can type it
- Front, side, top and bottom views, with simplified, schematic or detailed threads, and a solid for 3D`,
    "fasteners",
  ),
  release(
    "2026-11-02T12:57:00Z",
    "machine-components-3d",
    "Machine components in 3D",
    `Twenty-nine new tools in the Machine Components set build solids, from the same Preferences as their 2D versions.
- Spur gears and sprockets have their real teeth, worms a real helical thread, and racks their tooth profile
- Bearings, pulleys, lock nuts and Belleville stacks are turned from their sections; pillow blocks and flanged bearings have their bolt holes and slots
- Compression, conical, die, extension and torsion springs are wire swept along their coils
- Each one places as a solid with its top view for plan, grouped. Bevel gears have no teeth, and keyways, spokes and bearing cages aren't modelled`,
    "gears",
  ),
  release(
    "2026-11-02T12:56:00Z",
    "fasteners-3d",
    "Pins, rivets and nuts in 3D",
    `Fifteen fasteners now have a 3D tool beside the 2D one, with the same sizes and Preferences.
- Clevis, Dowel, Parallel and Taper Pins; Large, Small, DIN and Tubular Rivets; Acorn, Hex Cap and Knurled Thumb Nuts.
- A click places a solid, with the fastener's top view showing in plan. Hex bodies keep their chamfers.
- There are no threads or knurling yet, and acorn and hex cap nuts are closed underneath.`,
    "fasteners",
  ),
  release(
    "2026-11-02T12:55:00Z",
    "plain-walls",
    "Walls and records on a blank drawing",
    `A new blank drawing can now draw walls and hold records, with nothing to copy them from.
- Plain walls, 4", 6", 8" and 1' thick and 8' high, or 100 to 300 mm and 2700 mm high in metric, for the Wall tool, Create Objects from Shapes and Create Walls from Spaces.
- They mitre, tee, join, change size and turn into rooms like any other wall. They're a single solid with no components, and haven't been opened in Vectorworks yet.
- New Record Format, Import Shapefile's attributes, and Space Data and Piping Run records now work in any drawing.`,
    "walls",
  ),
  release(
    "2026-11-02T12:54:00Z",
    "stage",
    "The Stage menu: lighting and set design",
    `A new Stage menu takes a show from an empty drawing to the paperwork, with lighting instruments that carry their own data.
- Draw a venue with its stage and seats, keep linesets, and draw a lighting section with beams and sightlines
- See how much of the stage every seat can see, and solve the masking and the seating rake from sightlines
- Keep a set's scenes, scrub between them with a warning when pieces would hit, and get a shift plot and spike sheet
- Draw flats and platforms with cut lists, and lay out a scale model box for a laser cutter
- Plan a wash, see beam pools and a lux map, set looks with cross-fades, and see beams in 3D
- Make instrument schedules, hookups, colour cuts, focus cards with QR codes and a magic sheet
- Patch and export to a console or MVR, check pipe loads and power across phases, and audit the whole show
- Light and load figures are estimates for planning, from typical values, and MVR hasn't been tried in other software yet`,
    "section",
  ),
  release(
    "2026-11-02T12:53:00Z",
    "space-planning",
    "Spaces from walls, and walls from spaces",
    `Plan rooms the way Vectorworks does, with a fuller Space tool and new commands in AEC > Space Planning.
- Click inside walls or pick the walls round a room, as well as drawing a rectangle or polygon
- Numbers count on as you go, through integers or letters, with name, occupant and area data on each space
- Create Spaces from Walls finds every room or the gross floor, and run again it reshapes them to moved walls
- Create Walls from Spaces makes exterior and interior walls, joined up, in the wall styles your drawing has
- Convert drawn shapes to spaces, and re-measure spaces after editing them with Update Spaces
- Spaces are grouped objects with their data in a record: there are no room finishes or 3D volumes yet`,
    "walls",
  ),
  release(
    "2026-11-02T12:52:00Z",
    "vegetation-line",
    "Vegetation lines round planting",
    `Show a massed planting with AEC > Plants > Vegetation Line, as Vectorworks does.
- Select overlapping shapes or plant symbols and get one line round their outer edge
- Follow the edge exactly, or draw it as a cloud with the arc sizes and billow you choose
- Keep the originals to reveal them by hiding the line's class, or delete them
- Symbols count as the ellipse their box holds, so an unusually shaped one is approximate`,
    "site",
  ),
  release(
    "2026-11-02T12:51:00Z",
    "piping-run",
    "Piping runs with material counts",
    `Draw conduit runs and see what they'll take, as Vectorworks does, with MEP's Piping Run tool or AEC > Electrical > Create Piping Runs for shapes you've drawn.
- Get the length, sections, couplings and elbows for each run, across as many runs as you need
- Use elbows at the corners, or bends at a radius you set
- Each run is tagged with its size and material, and any remarks
- The figures go in a record you can report on, in drawings that hold records
- They're worked out when the run is placed, and don't follow later reshaping`,
    "site",
  ),
  release(
    "2026-11-02T12:50:00Z",
    "existing-tree",
    "Existing trees on site plans",
    `Survey the trees on a site with Site Planning's Existing Tree tool, as Vectorworks does.
- Click to place a tree, or press and drag to turn it
- Mark each one to retain, remove or transplant, and colour it by significance
- Set its canopy, trunk, root zones and protection zone, including 12 x DBH
- Trees number themselves as you go, and a tag shows the number and names
- Drawn in plan as ordinary grouped objects: there's no 3D tree or species list yet`,
    "site",
  ),
  release(
    "2026-11-02T12:49:00Z",
    "steel-3d",
    "3D steel sections",
    `Place steel as solids, as Vectorworks' Angle - 3D, Channel - 3D and the rest do.
- Detailing > Steel Section - 3D: wide flange, channel, angle, tee, I-beam, rectangular, square and round tubing, and Z-section, on keys 1 to 9
- A click places it standing on the layer at the Length in its Preferences, and a press dragged turns it
- These are plain extrudes, so a later size change means placing a new one`,
    "solids",
  ),
  release(
    "2026-11-02T12:48:00Z",
    "create-viewport",
    "Create viewports on sheets",
    `Lay out your drawing on a sheet with View > Create Viewport…, as Vectorworks does.
- Name it, pick a sheet layer or make a new one, and set its scale and which design layers show, gray or hide
- It shows everything those layers draw, or just the box of a closed shape you've selected
- It stays live: edits to the drawing show on the sheet straight away
- Works in new blank drawings too. Viewports made this way are plans; sections and 3D views aren't made yet`,
    "section",
  ),
  release(
    "2026-11-02T12:47:00Z",
    "pillar",
    "Pillars and screens from shapes",
    `Stand a 2D shape up in one step, as Vectorworks' Pillar command does.
- AEC > Pillar…: the selected rectangles, circles, ovals and closed polygons become pillars of the height you give
- Lines, open polylines and arcs become flat screens, for movie screens and room dividers
- Pillars are plain extrudes and screens plain meshes, so walls don't join to them yet`,
    "solids",
  ),
  release(
    "2026-11-02T12:46:00Z",
    "redline-status",
    "Close out redlines",
    `Track redlines as they're dealt with, as Vectorworks' Redlines commands do.
- Text > Redlines > Pick up Redline: the selected redlines close, turning yellow with the date they were picked up
- Restore Redline opens them again, red and with the date they were made
- Show or Hide Redlines switches the Notes-Redlines class, where every new redline now goes
- Create Redline Status WS: a Redlines Status Report worksheet of the open and closed ones, with each one's layer, date and comment
- Pick up and Restore are on the right-click menu too
- These work on redlines drawn from now on; a drawing with no worksheet shows the report in a dialog`,
    "sheet",
  ),
  release(
    "2026-11-02T12:45:00Z",
    "steady-cloud-saves",
    "Steadier cloud saves",
    `Saving to the cloud no longer piles up on a slow connection, and a full plan now says so.
- One save runs at a time. A large drawing used to start another full save every 30 seconds while the first was still uploading
- File > Save writes the drawing out once, so the editor freezes for half as long on a large one
- When your plan has no room for another version, autosave tells you and stops trying, then starts again by itself once there is room. Your changes are kept until then
- File > Save on a full plan now says it failed. It used to look as if it had saved`,
    "cloud",
  ),
  release(
    "2026-11-02T12:44:00Z",
    "station-on-polyline",
    "Station points on a road line",
    `Stake a road's centerline, as Vectorworks' Station on Polyline does.
- AEC > Roads > Station on Polyline…: a labeled stake every 100 feet, at a partial interval between them, and at the line's end
- Curve data for each circular curve: its PC, PT, included angle, tangent, radius, length and chord
- Draw that data at each curve with its tangent guide lines, or list it in a worksheet`,
    "site",
  ),
  release(
    "2026-11-02T12:43:00Z",
    "conduit-sizing",
    "Conduit sizing",
    `Work out the conduit a set of wires needs, as Vectorworks' Conduit Sizing Calculator does.
- AEC > Electrical > Conduit Sizing Calc…: list the wires by type, size and number, or type any wire's area
- Pick the conduit type and how many share the wires
- It suggests the NEC fill percentage, which you can change
- It reports the actual diameter needed, the trade size and the fill at that size`,
    "gears",
  ),
  release(
    "2026-11-02T12:42:00Z",
    "rotate-plan",
    "Rotate the plan",
    `Turn the plan on screen to work along a slanted wall or site line, as Vectorworks' Rotate Plan does. The drawing itself doesn't move.
- View > Rotate Plan: click the center, then click along the line that should lie level; or type an angle in the View bar
- View > Rotated Top/Plan (⌘5) swaps between the rotated plan and the true one
- The grid, rulers, marquee, selection handles, Shift angles and arrow keys go with the view
- Rectangles, rounded rectangles, ovals, text and symbols you add lie square to the screen`,
    "viewcube",
  ),
  release(
    "2026-11-02T12:41:00Z",
    "big-autosave",
    "Bigger drawings in the cloud",
    `Drawings up to 1 GB save to the cloud, and autosave goes easier on big ones.
- The cloud takes drawings up to 1 GB, up from 400 MB
- Drawings over 100 MB autosave every 15 minutes instead of every 2, so the editor pauses less often
- Each autosave of a big drawing replaces the one before it, rather than keeping another full copy against your storage. File > Save still keeps every version
- Version History marks autosaves; Label… one to keep it
- Saving a drawing of several hundred MB no longer fails part way through the upload`,
    "cloud",
  ),
  release(
    "2026-11-02T12:40:00Z",
    "hedgerow",
    "Hedgerow tool",
    `Plant a hedge along a path in plan, as Vectorworks' Hedgerow tool does.
- Site Planning > Hedgerow: click the path's corners, or click back on the first one for a ring
- Centre it on the path or lay it to one side, with smooth or sharp corners
- Edge it with a single line, a plant cloud bulging out or in, or a rough plant line
- It reports its length, area and how many of each plant it takes`,
    "site",
  ),
  release(
    "2026-11-02T12:39:00Z",
    "script-palettes",
    "Script palettes",
    `Keep the scripts you use often a double-click away, as Vectorworks' script palettes do.
- Window > Script Palettes makes named palettes of Python scripts and Vectorscripts
- Double-click a script to run it on the open drawing, as one undo step
- Write them in the Script Editor, or import a .py or .vs file; rename, duplicate, export or delete them from the right-click menu
- Your script palettes are kept in this browser, for every drawing`,
    "code",
  ),
  release(
    "2026-11-02T12:38:00Z",
    "reset-all-plugins",
    "Reset All Plug-Ins",
    `Bring every plug-in object up to date with its plug-in in one go, as Vectorworks' Reset All Plug-ins does.
- Tools > Utilities > Reset All Plug-Ins draws each plug-in object again from its parameters
- Installed Vectorworks plug-ins use their current script, so an updated plug-in reaches the objects already placed
- A status window says how many were reset, which failed and why, and which were left as they were`,
    "plug",
  ),
  release(
    "2026-11-02T12:37:00Z",
    "projection-2d-plan",
    "2D Plan in Projection",
    `Switch between the plan and any 3D projection from one list, as Vectorworks' Projection menu does.
- View > Projection and the View bar's Projection pop-up now start with 2D Plan, ticked while the plan shows
- Picking Orthogonal, a perspective or an oblique projection from the plan opens the 3D view in it
- The View bar's Projection pop-up works in the plan too, not only in 3D`,
    "viewcube",
  ),
  release(
    "2026-11-02T12:36:00Z",
    "edit-crop",
    "Crop images",
    `Cut a picture down to the part you need, as Vectorworks' Edit Crop does.
- Modify > Edit Crop…, or right-click an image: draw a rectangle, circle or polygon over it and select both
- A rectangle crops it square; any other shape crops to its outline and leaves the rest clear
- The image keeps its scale, and the shape goes or stays as a frame
- With the image alone selected, trim a length off each side instead`,
    "marquee",
  ),
  release(
    "2026-11-02T12:35:00Z",
    "modify-by-record",
    "Modify by Record",
    `Let your data drive the drawing: colour, scale or extrude objects by a number in their records.
- Tools > Records > Modify by Record… colours objects along a gradient, by ranges or by value
- Resize scales each object by its value; Extrude makes it that tall
- Elevate 2D Polys turns polygons into 3D polygons at the height their record gives
- Works across the drawing or the selection, inside groups if you ask, in one undo step`,
    "records",
  ),
  release(
    "2026-11-02T12:34:00Z",
    "big-cloud-saves",
    "Big drawings save to the cloud",
    `Large drawings save to the cloud, and Rodeo keeps working through an update.
- Drawings over 100 MB now save to the cloud: they go up in parts, with a bar showing how far along
- A drawing too large for the cloud says so at once, instead of after a long wait
- Render Image and other tools no longer fail with "couldn't be downloaded" when Rodeo updates while your tab is open
- Rodeo now tells us about errors on its own, so we can fix them sooner. Your drawing is never sent`,
    "speed",
  ),
  release(
    "2026-11-02T12:33:00Z",
    "renderworks-styles",
    "Renderworks styles",
    `Pick a finished render look in one click, as Vectorworks' default styles offer.
- View > Renderworks Style: Preview, Realistic Fast and Final, for exteriors, interiors and exteriors at night
- Each sets the render mode, sky, sun, lights, exposure and quality together; Final styles path trace
- Render Style White Model shows the model in matte white
- The View bar's Render mode menu lists the styles too, the one in effect ticked`,
    "sphere",
  ),
  release(
    "2026-11-02T12:32:00Z",
    "edit-buttons",
    "Small edit buttons",
    `Keep the buttons over the drawing out of the way.
- Window > Edit Group and Object Visibility Options > Use Small Buttons shrinks Exit Group, Exit Symbol and Unhide Objects to their icons
- Use Large Buttons shows their labels again; the choice is kept in this browser
- Unhide Objects now sits under the View bar with the edit bars instead of on top of it`,
    "shapes",
  ),
  release(
    "2026-11-02T12:31:00Z",
    "lighting-options",
    "Lighting Options",
    `Set the model's lighting in one place, as Vectorworks does.
- View > Set Lighting Options… sets indirect light bounces, ambient light and ambient occlusion
- Emitter Brightness turns every light object up or down at once`,
    "sphere",
  ),
  release(
    "2026-11-02T12:30:00Z",
    "export-hdri",
    "Export HDRI",
    `Save a render as a lossless HDR file.
- File > Export > Export HDRI… renders the view or a camera and saves a Radiance .hdr
- The picture stays linear and unclipped, so you can grade it later without banding
- Fast or Photoreal, at any size up to 4096 × 4096`,
    "camera",
  ),
  release(
    "2026-11-02T12:29:00Z",
    "texture-menu",
    "Texture right-click commands",
    `Fix a texture's mapping in one click.
- Right-click a textured object, or a part in Object Info's Render tab
- Rotate Texture by 90°, Reset to Default Mapping or Remove Texture Override
- Expand All and Collapse All fold the Render tab's parts`,
    "solids",
  ),
  release(
    "2026-11-02T12:28:00Z",
    "replace-with-symbol",
    "Replace with Symbol",
    `Swap objects for a symbol in one go.
- Modify > Convert > Replace with Symbol… turns the selected objects into instances of a symbol you choose
- A locus's instance lands on its point, anything else's on its centre, in the same layer and class
- Keep the objects' records, add the symbol's own, or both`,
    "shapes",
  ),
  release(
    "2026-11-02T12:27:00Z",
    "camera-pane",
    "Camera view in a new pane",
    `Look through a camera while you keep working in the plan.
- Right-click a Renderworks camera and choose Open Camera View in New Pane
- A floating pane shows the camera's view, shaped like its picture
- It follows the camera as you move or re-aim it`,
    "camera",
  ),
  release(
    "2026-11-02T12:26:00Z",
    "batch-render",
    "Batch rendering",
    `Set up several renders, then make them all in one go.
- View > Rendering > Create Batch Render Job… keeps the view, engine, quality, size and format under a name
- Start Batch Render… renders the jobs you choose, in your order, and downloads the pictures as one zip
- Duplicate, edit or delete jobs there; Esc skips the job in hand`,
    "camera",
  ),
  release(
    "2026-11-02T12:25:00Z",
    "import-usd-binary",
    "Import binary USD",
    `Import USD now reads binary USD too.
- File > Import > Import USD… opens .usdc files and the .usdz packages Blender and most USD tools write
- The same meshes, materials and placement as from USD text`,
    "solids",
  ),
  release(
    "2026-11-02T12:24:00Z",
    "import-usd",
    "Import USD",
    `Bring USD models in as meshes.
- File > Import > Import USD… reads text USD (.usda, .usd) and .usdz packages that hold it
- Meshes come in where the file puts them, coloured by their materials and grouped by layer
- Re-scale it, redefine its up axis, offset it or bring it in as a symbol
- Binary USD isn't read yet`,
    "solids",
  ),
  release(
    "2026-11-02T12:23:00Z",
    "export-usd",
    "Export USD",
    `Send the model to USD apps such as Omniverse, Blender and Houdini.
- File > Export > Export USD… writes a .usdz package or USD text (.usda or .usd)
- Organize it by layer or by texture, and combine each texture's objects into one mesh if you like
- Each object keeps its name, type, class and layer, and its record data if you ask
- Colours and textures go as USD materials`,
    "solids",
  ),
  release(
    "2026-11-02T12:22:00Z",
    "set-sun-position",
    "Set Sun Position",
    `Light a model with the sun for a place, date and time.
- View > Set Sun Position… takes the site's latitude, longitude and time zone, page north, the date, the time and daylight saving
- It shows the sun's azimuth, elevation and true solar time as you type
- OK turns the selected directional lights to the sun, or adds a directional light where you are looking`,
    "site",
  ),
  release(
    "2026-11-02T12:21:00Z",
    "hatch-from-local-mapping",
    "New Hatch from Locally Mapped Hatch",
    `Keep a hatch you laid by hand as a hatch of its own.
- Right-click an object whose hatch you moved, turned or skewed with Attribute Mapping
- New Hatch from Locally Mapped Hatch saves it as a new hatch with that laying built in
- The object takes the new hatch and looks as before, and other objects can use it too`,
    "records",
  ),
  release(
    "2026-11-02T12:20:00Z",
    "locate-in-resource-manager",
    "Locate in Resource Manager",
    `Find the resource an object uses from its right-click menu.
- Right-click a symbol, or an object with a hatch, gradient, tile, line type, text style or texture
- Locate … in Resource Manager opens Resources with that resource selected and scrolled to
- A symbol becomes the one the Symbol tool places, without switching tools`,
    "records",
  ),
  release(
    "2026-11-02T12:19:00Z",
    "add-dimensions",
    "Add Dimension(s)",
    `Click more witness lines onto a chain dimension.
- Right-click a chain or a linear dimension and choose Add Dimension(s)
- Each click adds a witness line: inside the chain it splits that dimension, past an end it extends the chain
- Double-click or Enter ends, Backspace takes back the last one`,
    "grid",
  ),
  release(
    "2026-11-02T12:18:00Z",
    "chain-dimension-menu",
    "Chain dimension commands",
    `Right-click a chain dimension to split it or drop a witness line.
- On a witness line: Split Dimension makes two chains meeting there, Delete Witness Line joins the dimensions either side
- On a dimension: Split Dimension takes it out between two chains, Edit Dimension opens it alone in Object Info
- Joined dimensions measure again, and a chain left with one dimension is just that dimension`,
    "grid",
  ),
  release(
    "2026-11-02T12:17:00Z",
    "select-vertex-in-oip",
    "Select Vertex in Object Info",
    `Right-click a vertex to edit it by numbers.
- Right-click a polygon's or polyline's vertex and choose Select Vertex in Object Info Palette
- Object Info opens on its Shape tab at that vertex, ready to type its position, type or radius
- A selected polyline's arc vertex works too, at its handle off the curve`,
    "shapes",
  ),
  release(
    "2026-11-02T12:16:00Z",
    "light-to-view",
    "Set Light to View",
    `A light's right-click menu turns it on or off and lines it up with the view.
- Right-click a light: Turn On or Turn Off
- Set Light to View aims a spot or directional light the way the view looks
- Set View to Light turns the 3D view to look the way the light shines; both are Object Info buttons too`,
    "camera",
  ),
  release(
    "2026-11-02T12:15:00Z",
    "radius-smoothing",
    "Radius vertices",
    `Convert Arc to Radius Polyline now works as Vectorworks' does, and Radius Smoothing joins Poly Smoothing.
- Right-click a polyline with arc vertices: they become radius vertices on the curve, the curve unchanged
- Drag a radius vertex to reshape its arc; fillets on one circle become one radius vertex
- Modify > Smoothing is now Poly Smoothing, with Vectorworks' names and Radius Smoothing`,
    "shapes",
  ),
  release(
    "2026-11-02T12:14:00Z",
    "arc-to-radius-polyline",
    "Two right-click commands",
    `Right-click an arc or a symbol for two more Vectorworks commands.
- Convert Arc to Radius Polyline turns a circular arc or circle into a polyline of radius vertices
- Each vertex covers at most 90° of the curve, so its radius can be edited on its own
- Select Objects of Same Symbol selects every instance of the symbol right-clicked`,
    "shapes",
  ),
  release(
    "2026-11-02T12:13:00Z",
    "create-polys-from-walls",
    "Create Polys from Walls",
    `AEC > Create Polys from Walls… draws room and outline polygons from walls.
- Select walls and choose AEC > Create Polys from Walls…
- Net Area (Room) Polys fills each room the walls close; Gross Area Polys goes round their outside
- Door and window gaps are bridged, and a toast gives the total area
- Object Info names types in words: "3D polygon", not "3d-polygon"`,
    "walls",
  ),
  release(
    "2026-11-02T12:12:00Z",
    "validate-3d-data",
    "Validate 3D Data",
    `AEC > Terrain > Validate 3D Data checks 3D polygons before they become a site model.
- Select 3D polygons (or groups of them) and choose AEC > Terrain > Validate 3D Data
- It finds copies, points repeated in a row, points one above another and points used twice
- Delete or Remove corrects a problem in one step; Select picks the polygons to look at`,
    "site",
  ),
  release(
    "2026-11-02T12:11:00Z",
    "2d-polys-to-3d-source-data",
    "2D Polys to 3D Source Data",
    `AEC > Survey Input > 2D Polys to 3D Source Data… lifts drawn contours into 3D polygons at their elevations.
- Select the contours (polygons, polylines, lines, arcs, circles...) and give a start elevation and interval
- Set Elevation steps through them from the backmost, each highlighted: Up and Dn move it by the interval
- Delete the originals or keep them; the 3D polygons are ready as a site model's source data
- In Conductor Sizing Calc… the Size box now shows the wire size it works out`,
    "site",
  ),
  release(
    "2026-11-02T12:10:00Z",
    "conductor-sizing",
    "Conductor Sizing Calculator",
    `AEC > Electrical > Conductor Sizing Calc… sizes a wire run by its voltage drop.
- Choose what to work out: wire size, voltage drop, current, length of run, voltage, phase factor or resistivity
- Copper or aluminum, 18 AWG to 1000 kcmil, at the temperature you give
- The answer follows as you type, with the nearest AWG and the next size up for a wire size`,
    "plug",
  ),
  release(
    "2026-11-02T12:09:00Z",
    "simplify-3d-polygons",
    "Simplify 3D Polygons",
    `AEC > Terrain > Simplify 3D Polygons… thins out 3D polygons into copies.
- Select 3D polygons and choose AEC > Terrain > Simplify 3D Polygons…
- Give a tolerance and the layer the simplified copies go to; the originals stay as they are
- Copy and Paste now work on 3D polygons straight after Convert to 3D Polygons, Create Contours or Create Helix-Spiral makes them`,
    "solids",
  ),
  release(
    "2026-11-02T12:08:00Z",
    "helix-spiral",
    "Create Helix-Spiral",
    `Model > 3D Power Pack > Create Helix-Spiral… coils a 3D polygon round a path.
- Select lines, arcs, polygons, polylines or 3D polygons and choose Model > 3D Power Pack > Create Helix-Spiral…
- Give the turns or the pitch, the start and end radius (different for a spiral), the start angle and which way it turns
- Sweep a circle along the coil with Extrude Along Path to make a spring`,
    "solids",
  ),
  release(
    "2026-11-02T12:07:00Z",
    "section-solids",
    "Section Solids",
    `Model > Section Solids… cuts a solid with a plane or another solid.
- Select a solid and a flat 3D polygon larger than it, or a second solid, and choose Model > Section Solids… (⌥⌘T)
- The polygon cuts away the side its normal points to, a solid the part inside it; Reverse Direction cuts the other way
- What is left becomes a mesh, its cut faces in the sectioning object's colours`,
    "solids",
  ),
  release(
    "2026-11-02T12:06:00Z",
    "extrude-along-path",
    "Extrude Along Path",
    `Model > Extrude Along Path… sweeps a profile along a path.
- Select a closed shape and a line, arc, polygon, polyline or 3D polygon, and choose Model > Extrude Along Path… (⌥⌘X)
- Pick which is the path, an even scale toward its end and whether the profile stays upright: the two become one mesh`,
    "solids",
  ),
  release(
    "2026-11-02T12:05:00Z",
    "tapered-extrude",
    "Tapered Extrude",
    `Model > Tapered Extrude… extrudes shapes with leaning sides.
- Select rectangles, polygons, polylines, circles or ellipses and choose Model > Tapered Extrude… (⌥⌘U)
- Give the height and the taper angle: a positive angle leans the sides in, a negative one out`,
    "solids",
  ),
  release(
    "2026-11-02T12:04:00Z",
    "intersect-solids",
    "Intersect Solids",
    `Model > Intersect Solids keeps only where solids overlap.
- Select two or more extrudes, sweeps or solids and choose Model > Intersect Solids (⌥⌘I): they become one mesh of the volume they share
- Solids that don't all overlap are left as they are`,
    "solids",
  ),
  release(
    "2026-11-02T12:03:00Z",
    "aec-calculators",
    "Beam, belt and chain calculators",
    `The calculators from the AEC menu.
- AEC > Framing > Simple Beam Calculator… works out a beam's reactions, moments, shear, stress and deflection as you type, for simple, fixed, propped and cantilever beams
- AEC > Machine Design > Belt Length and Chain Length Calculators find a belt's or chain's length round two pulleys or sprockets, or the center distance it fits, and can place the data on the drawing
- AEC > Machine Design > Centroid… shows where a shape's centroid lies and can put a locus there
- AEC > Machine Design > Conversion Factors… and Solution of Triangles…`,
    "gears",
  ),
  release(
    "2026-11-02T12:02:00Z",
    "rotate-3d-commands",
    "Rotate 3D, Simplify Mesh and more commands",
    `More of the menu commands.
- Modify > Rotate 3D… turns 3D objects about the X, Y or Z axis of the layer or the working plane, about their middle, the working plane's centre or a point you click
- Modify > Unrotate 3D Objects turns tilted 3D objects back square to the layer
- Modify > Simplify Mesh… draws meshes with fewer faces and keeps their textures in place
- Modify > Join and Fillet, and Align/Distribute Leader Lines
- Edit > Paste as Bitmap and Text > Find-Replace Text
- View: Fit to Objects, Shaded Options and Line Render Options
- Model > Create Animation makes orbit, spin and walkthrough movies; File > Export > Export Panorama
- Tools > Compress Images makes the images in a drawing smaller`,
    "solids",
  ),
  release(
    "2026-11-02T12:01:00Z",
    "rigging-irrigation-event-tools",
    "Rigging, irrigation, event design and more tools",
    `Many more tools from the tool sets.
- Building Shell: Simple Stair, Ramp, Elevator, Escalator, Structural Member, Railing/Fence, Stake and Pilaster
- Event Design: Stage Deck, Stage Plug, Stage Steps, Stage Ramp, Rope and Stanchion, Soft Goods, Television, Video Screen, LED Screen, Blended Screen, Speaker and Speaker Array
- Rigging: Straight and Curved Truss, Lighting Pipe, Pipe Ladder, House Rigging Point, Hoist, Hoist Origin, Bridle, Mother Grid and Rigging Load
- Spotlight: Lighting Device, Focus Point, Cable Path and Cable, Distributor, Electrical Component, Ganging, and Align and Distribute
- Irrigation: Outlet, Drip Outlet, Pipe, Valve, Point of Connection, Controller, System Component, Design Zone and Hydrozone
- Site Planning: Parking Along Path, Parking Area, Roadways, Fence and Curb
- MEP: Receptacle, Switch, Comm Device and Incandescent Fixture
- Dims/Notes: Dimension Tape, Geom Dim and Tol Note, Title Block Border, Hyperlink, Section-Elevation Line and Leader Lines
- Detailing and more: Linear Material, Framing Member, Torsion Springs, Countertop, Compartment Sink, Custom Cabinet, Triangle and Quarter Arc
- ConnectCAD: Rack Ruler and HopOver; Visualization: Flyover, Translate View and Walkthrough`,
    "site",
  ),
  release(
    "2026-11-01T12:12:00Z",
    "welding-grid-redline",
    "Welding symbols, grid lines and redlines",
    `More Detailing and Dims/Notes tools.
- Welding symbols for fillet, flange, groove, slot or plug, and other welds, each in an AWS and an ISO version
- Grid Line draws structural grid lines with bubbles, parallel, radial or through corners, each taking the next label
- Reference Marker places a drawing and sheet bubble with a note, on a leader
- Redline rings a change in red and runs a leader to a dated tag saying who asked for it and who it's for
- General Notes places a titled block of numbered or lettered notes, in columns
- Detailing: Carriage Bolt, Lag Screw, Wood Screw, Sheet Metal Screw, Bulb Flat, Shaft Break and Shaft Break 2`,
    "grid",
  ),
  release(
    "2026-11-01T12:11:00Z",
    "agents-2d-to-3d",
    "Agents model in 3D from 2D drawings",
    `Ask an agent to turn a floor plan, an elevation or an axonometric sketch into a 3D model.
- It reads walls, doors, windows and rooms from a plan's line work, and measures axonometric drawings even when they aren't exact
- It builds walls with their openings, windows and doors, floors, roofs in tile, slate or thatch with dormers, chimneys and steps
- And the garden: lawns, paths, driveways, hedges, fences and trees
- It looks at its model from the drawing's own direction to check it
- It can model in any drawing, including a new blank one
- Fixed: an agent's answer could stop part way through`,
    "plan3d",
  ),
  release(
    "2026-11-01T12:10:00Z",
    "fasteners",
    "Fasteners",
    `A Fasteners tool set, drawn to the sizes in the ASME, ISO and DIN standards.
- The Fastener tool: bolts and screws (hex, socket head, flange, cap, machine, set and shoulder screws) with washers, lock washers and a nut, or nuts and washers on their own
- Pins: clevis, cotter, dowel, parallel and taper
- Rivets: large, small, DIN and tubular
- Acorn, hex cap, knurled thumb and wing nuts
- Retaining rings and retaining washers
- Eye, swing, swing eye, T-, U- and J-bolts, and thumb screws`,
    "fasteners",
  ),
  release(
    "2026-11-01T12:09:00Z",
    "machine-components",
    "Machine Components",
    `A new tool set of machine parts, each drawn from the sizes you set in its Preferences.
- Spur gears and racks, bevel gears, and worms with their worm gears
- Sprockets with linear, circular and offset-link roller chains, and pulleys
- Ball, roller, needle, tapered roller and thrust bearings, pillow blocks, flanged bearings and bearing lock nuts
- Keys and Woodruff keys
- Compression, conical, die, extension and Belleville springs
- Shafts built segment by segment in the Shaft Configuration dialog, with tapers, threads, keyways, grooves and wrench flats`,
    "gears",
  ),
  release(
    "2026-11-01T12:08:00Z",
    "vectorworks-plugins",
    "Vectorworks plug-ins",
    `Install the menu commands, tools and objects made with Vectorworks' Plug-in Manager, in Python or Vectorscript, and use them in Rodeo.
- Install a plug-in from its files or a zipped plug-in folder; it stays in this browser
- Commands and tools run from Plug-ins > Vectorworks Plug-ins, and a tool takes its clicks in the drawing
- Plug-in objects are placed with the Plug-in Insertion tool and draw again when you change them in Object Info
- An object that lays out its own Object Info shows that layout, with its dividers, lines of text, buttons, and greyed or hidden fields
- The dialogs a plug-in's script builds open as real dialogs
- Encrypted plug-ins can't be run`,
    "plug",
  ),
  release(
    "2026-11-01T12:07:00Z",
    "furniture-detailing",
    "Furniture, fixtures and detailing tools",
    `More of Vectorworks' tool sets.
- Furniture/Fixtures: Desk, Shelving Unit, Clothes Rod, Bath-Shower, Grab Bars, Fireplace, Toilet Stall, Ceiling Grid, Cabinet and Seating Section
- Detailing: steel tubing and I-beams, Z-sections, drilled and tapped holes, slots, hole patterns, screw threads and keyways
- Dims/Notes: Symmetry Label, Center Mark, Arc Length and Slope dimensions, and Feature Control Frame`,
    "furniture",
  ),
  release(
    "2026-11-01T12:06:00Z",
    "exports-file-health",
    "More exports, and a check-up for files",
    `New ways to get pictures and drawings out, and to see how a file is doing.
- Export Image File as PNG, JPEG, TIFF or BMP, and Export EPSF
- Export Metafile and Import Metafile
- Text > Convert Text to Polylines, Text Along Path and Convert Object to Dimension
- Shear and Fixed Point Resize tools, and Align/Distribute 3D
- File Info and Tools > Check File Health
- A floating view pane, and wide palettes that lay their sections out in columns`,
    "filecheck",
  ),
  release(
    "2026-11-01T12:05:00Z",
    "scripts",
    "Python and Vectorscript",
    `Plug-ins > Run Script runs scripts written for Vectorworks on the open drawing, right in your browser.
- Python, with a vs module of Vectorworks calls for objects, attributes, records, selection, layers, classes and dialogs
- Vectorscript, translated as it runs, with any error shown at the script's own line
- A script's changes are one undo step, and a script that fails or is stopped changes nothing
- File > Export > Export Script writes a drawing out as a Vectorscript, and Import Script runs one`,
    "code",
  ),
  release(
    "2026-11-01T12:04:00Z",
    "render-effects",
    "Render effects",
    `Realistic and Path Traced pictures gain the finishing touches.
- Shiny surfaces reflect the model, not only the sky
- Depth of field
- White balance, highlights and shadows, sharpening, fringing and grain
- Looks presets, clay mode and outlines`,
    "reflection",
  ),
  release(
    "2026-11-01T12:03:00Z",
    "selection-visibility",
    "Selection, visibility and drafting",
    `Commands for finding, showing and hiding what you need.
- Force Select, Activate Layer and Activate Class for objects a click can't select
- Hide Selected Objects, Show Selected Objects Only and Unhide; hidden objects stay out of viewports, exports and printing
- Quick Search (F), Select Coincident Objects, and duplicating a layer or class
- Modify > Join, Even Divide, Hatch and Create Dividing Lines
- Engineering and Volumetric Properties, Change One Field and Change All Fields, and Save as Template
- Align/Distribute, Export Database, Save View, and Window > Home Screen to come back to this page`,
    "marquee",
  ),
  release(
    "2026-11-01T12:02:00Z",
    "docking-view-cube",
    "Docking, the view cube and screen tips",
    `Palettes and views that work the way newer versions of Vectorworks do.
- A docking guide, palettes docked side by side in columns or to each other, and docking bars along the top and bottom
- Palette tabs pull out as palettes of their own, with a choice of icon, text or both on the tabs
- Data Bar options and the SmartCursor datum (G)
- The view cube in a corner of the drawing, with a 2D/3D toggle on its top face
- A Notification Center behind a bell on the status bar, and screen tips over tools and modes`,
    "viewcube",
  ),
  release(
    "2026-11-01T12:01:00Z",
    "views-sections-exchange",
    "Views, sections and file exchange",
    `More ways to look at a model and to trade files with other software.
- Bottom and all eight isometric views, two-point perspective, obliques, Set 3D View and Rotate 3D View
- Model > Cut 2D Section and Cut 3D Section
- Worksheets out to CSV, tab-delimited text, Excel, DIF and SYLK, and back in
- Import and export STL and Shapefiles; Save a Copy As and Save All
- View > Rulers, the Protractor and Visibility tools, Create Similar Object and the Select Similar tool
- Convert to Polylines, Simplify Polys, Rotate Each, Repeat Last Command and Align to Grid`,
    "section",
  ),
  release(
    "2026-11-01T12:00:00Z",
    "doors-windows",
    "Doors, windows and title blocks",
    `Openings go into walls.
- The Door and Window tools set a door or window in a wall, cutting its opening
- Click a door or window in a wall to pick it out, and slide it along the wall
- File > Title Block Manager edits the project and sheet data in your title blocks`,
    "door",
  ),
  release(
    "2026-10-31T12:07:00Z",
    "detailing-site",
    "Detailing, site and space planning tools",
    `New tool sets for details, sites and interiors.
- Detailing: Break Line, Insulation, Repetitive Unit, Steel Section, Lumber, Bolt, Weld, Screw, Nail and Anchor
- Dims/Notes markers: section-elevation, interior elevation, detail callout, drawing label and benchmark
- North Arrow, Scale Bar, Data Tag, Graphic Legend and Stipple
- Site Planning: Plant, Hardscape, Landscape Area, Property Line and Parking Space
- Column and Stair, and the Furniture/Fixtures and Space Planning tool sets
- Tools > Reports > Create Report, Create Color Chart and List Symbols`,
    "site",
  ),
  release(
    "2026-10-31T12:06:00Z",
    "view-panes-tabs",
    "View panes, document tabs and a tidier workspace",
    `See more at once, and keep the workspace out of the way.
- View panes: the plan and the 3D view side by side, stacked, or in three or four panes, each with its own view and render mode
- Document tabs: several drawings open at once
- The palettes in one sidebar, palette sections that fold, and docks that slide out on hover
- The View, Mode and Snapping bars move and roll up, and a Classic workspace keeps the tools in palettes
- A menu bar with every menu in a row
- The Working Planes palette, Quick Preferences and the Snap Loupe (Z)`,
    "panes",
  ),
  release(
    "2026-10-31T12:05:00Z",
    "cloud-renders",
    "Cloud renders",
    `Render Image can run on a cloud GPU instead of your computer, paid from your credit.
- A 4K path-traced picture takes under a minute
- Keep working while it renders, or choose Finish now or Cancel
- File > Export > Cloud Renders lists your jobs and their pictures
- A graphics reset on your own computer no longer saves a blank picture`,
    "cloud",
  ),
  release(
    "2026-10-31T12:04:00Z",
    "big-drawings",
    "Big drawings stay quick",
    `Huge drawings, with hundreds of thousands of objects, are much quicker to work in.
- Zooming a big drawing is fast
- Moving an object no longer freezes the editor, and dragging stays smooth
- An edit only redoes the part of the drawing it changed, so snapping straight after is quick too
- Opening a drawing shows its progress from the click, and you can cancel it`,
    "speed",
  ),
  release(
    "2026-10-31T12:03:00Z",
    "agents",
    "Agents",
    `An Agents panel where you ask for changes to your drawing in plain words.
- An agent reads, looks at and edits the drawing, renders views, runs commands and scripts, and imports and exports files
- It hands parts of a bigger job to helper agents
- The models run on Rodeo's server, so you don't need a key of your own
- Agents need a signed-in account and AI credit, topped up from your account`,
    "agent",
  ),
  release(
    "2026-10-31T12:02:00Z",
    "phone-new-drawing",
    "Rodeo on your phone, and File > New",
    `Rodeo now fits a phone screen, and you can start a drawing from nothing.
- On a phone the tools sit in a scrolling bar along the bottom, and palettes open one at a time from a Palettes button
- Menus step down into their submenus, and dialogs fit the screen with their buttons in reach
- The 3D view orbits, pinches and pans by touch
- File > New and New drawing open a blank drawing, in feet and inches or millimetres to suit where you are`,
    "phone",
  ),
  release(
    "2026-10-31T12:01:00Z",
    "rendering",
    "Realistic and Path Traced rendering",
    `The 3D view can now render.
- Realistic: materials lit by the sun and sky, with soft shadows, ambient occlusion, bloom and fog
- Path Traced: a path-traced picture that refines while the view is still
- The Render palette (View > Render Settings) sets the sky, ground, sun, lights, exposure, camera, materials and quality
- File > Export > Render Image renders the view or your cameras from HD up to 8K, as PNG or JPEG`,
    "sphere",
  ),
  release(
    "2026-10-31T12:00:00Z",
    "walls-slabs",
    "Draw walls, slabs and dimensions",
    `Building objects you can draw and edit, not only open.
- The Wall tool draws walls in the drawing's wall styles, mitred at corners and joined to walls already there
- The Slab tool, the Camera tool, the Heliodon tool and the Plug-in Insertion tool
- Linear dimensions as real dimension objects, edited in Object Info
- Edit a wall's ends, length, heights and style in Object Info, even with doors and windows in it
- Walls joined to a wall you move, turn or mirror follow it; the Wall Join tool makes T, L and X joins, and Split cuts walls
- AEC > Create Objects from Shapes: walls along a shape's sides, slabs over rectangles
- Design-layer viewports drawn in 2D and built in 3D`,
    "walls",
  ),
  release(
    "2026-10-30T12:05:00Z",
    "lights-cameras",
    "Lights, cameras and walls that move",
    `Light the model, look through its cameras, and move its walls.
- The Visualization palette lists the drawing's cameras and lights; look through a camera in the 3D view
- The Light tool, and lights that light the 3D view and cast shadows
- Walls move, turn, mirror and duplicate; slabs and roof faces move, lift, turn and duplicate
- Edit > Preferences in Vectorworks' panes, with Appearance
- A compact interface density and a Dense workspace, and docks that fold to a rail of palette icons
- Smart Options at the cursor, Duplicate Along Path, Format Text, Replace Font, and Previous and Next View`,
    "camera",
  ),
  release(
    "2026-10-30T12:04:00Z",
    "modelling",
    "Modelling in 3D",
    `Build and change 3D objects.
- Model > Extrude, Multiple Extrude and Sweep, and Add and Subtract Solids
- The 3D Modeling tools: Extruded Rectangle, Extruded Polygon, Sphere, Hemisphere and Cone
- Move, rotate, mirror, scale and copy 3D objects, and Modify > Move 3D
- Convert to 3D Polygons and Convert to Mesh, and Model > Create Contours
- Import OBJ, glTF, 3DS and IFC
- Edit symbols in place, and import symbols, textures, text styles and record formats from another file`,
    "solids",
  ),
  release(
    "2026-10-30T12:03:00Z",
    "meet-rodeo",
    "Meet Rodeo",
    `The editor has a name, Rodeo, and a logo to go with it.
- A start screen with Open and New, your recent drawings, your cloud drawings and news
- One Save menu with Save As, Save to Cloud, Export, Share, Publish and Print, and a top bar that always keeps Save and Sign in in view
- Report a bug or suggest a feature from the Help menu or the start screen`,
    "lasso",
  ),
  release(
    "2026-10-30T12:02:00Z",
    "resources-formats",
    "Resources, records and file formats",
    `Manage a drawing's resources and data, and swap files with other software.
- The Resource Manager creates, edits, imports, duplicates and deletes hatches, gradients, line types, text styles and record formats
- Text fonts and styles read, edited, drawn and exported
- Attach data records, edit record formats and worksheets, and check spelling
- Export OBJ, glTF, IFC and 3DS; publish saved views as PDF pages; import PDFs and images
- Stories and their levels, Page Setup, and Document Settings > Units
- Trace Bitmap, Purge, Batch Rename and File > New from Template`,
    "records",
  ),
  release(
    "2026-10-30T12:01:00Z",
    "accounts-cloud-collaboration",
    "Accounts, cloud drawings and live collaboration",
    `Sign in to keep drawings in the cloud and work on them together. Everything else still works without an account.
- Sign in with an email link, or with Google, Microsoft or GitHub
- Cloud drawings with version history, sharing, invites, public links and embeds
- Live collaboration in 2D and 3D, with everyone's cursors and selections, and layers you can check out
- Crit mode: pins, redlines, comment threads and voice notes
- Open and save with Google Drive and OneDrive
- Site Context: buildings, roads, water, trees and terrain contours from OpenStreetMap around your site
- Sun Study with GIF and video export, Timelapse, and USDZ export
- Touch and Apple Pencil on iPad, and an app you can install
- Rodeo Plus, a supporter plan that helps pay for hosting`,
    "cursors",
  ),
  release(
    "2026-10-30T12:00:00Z",
    "snapping-shortcuts",
    "Smarter snapping, and shortcuts you can change",
    `Faster, more precise drawing, set up the way you like.
- Snapping to smart points, extension lines, tangents and perpendiculars, with a snap radius and fixed grid spacing
- Change the key for any tool or menu command in Tool Shortcuts and Menu Shortcuts
- Rectangle, Polygon and Lasso selection, the Reshape tool, and reshaping by numbers in Object Info
- The Organization dialog for classes, layers, viewports and saved views, and Tools > Find and Modify
- Edit the workspace's tool sets and menus, and export and import workspaces
- A calmer look across the whole interface`,
    "snap",
  ),
  release(
    "2026-10-29T12:03:00Z",
    "workspace",
    "A workspace laid out like Vectorworks",
    `The editor's bars, palettes and menus follow Vectorworks, so your habits carry over.
- The View bar with standard views, render modes, saved views, and layer and class options
- The Mode bar with each tool's modes and preferences, and the Snapping palette
- Context menus, palette tabs, the Text menu and named workspaces
- Autosave with recovery, and Edit > Preferences
- The Clip tool, Custom Selection, Find and Replace, Callout and Revision Cloud
- File > Open Recent and Revert`,
    "workspace",
  ),
  release(
    "2026-10-29T12:02:00Z",
    "3d-sheets-viewports",
    "3D view, sheets and viewports",
    `See the model in 3D, and the sheets as they print.
- A 3D view of the model
- Sheet layers with live plan viewports, their annotations, and viewport editing
- Worksheets, data records, and data visualisations in viewports
- Wall component hatches, bitmap fill patterns, line markers and drop shadows drawn as Vectorworks draws them
- Section and detail sheets, and drop shadows in PDF exports`,
    "sheet",
  ),
  release(
    "2026-10-29T12:01:00Z",
    "everyday-commands",
    "The everyday drawing commands",
    `Four rounds of the commands you reach for every day.
- Menus with Vectorworks' shortcuts, move, rotate, mirror and scale, cut, copy and paste, snapping, and PDF export
- Symbols, text formatting, Offset, Fillet and printing
- Trim, Split, Connect/Combine, surfaces, arrays and dimensions
- Ellipses and more drawing tools, DXF import and PNG export`,
    "shapes",
  ),
  release(
    "2026-10-29T12:00:00Z",
    "vwx",
    "Open Vectorworks files in the browser",
    `The first version: open a Vectorworks .vwx drawing in your browser, edit it and save it back, with nothing to install.
- Layers, classes and 2D objects, selected on any visible layer, moved and reshaped by their grips, and edited inside groups
- Drawing tools, attributes and line types, undo and redo, grid and snapping
- Export to DXF and SVG`,
    "browser",
  ),
];
