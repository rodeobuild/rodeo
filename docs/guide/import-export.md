# Importing, exporting and printing

This page covers bringing other drawings, images, 3D models, GIS data and worksheets in with **File › Import** or by dropping them on the window, opening Revit files, the 2D and 3D export formats, and a live link that keeps Blender's scene in step with the drawing. Export and print to PDF and paper, and publishing, come first. Whatever the format, an import of more than one object is grouped, the group named after the file.

Writing a drawing out as a script, and running one back in, is covered in [Scripts](scripting.md).

## Printing and PDF

### PDF export

PDF export is vector, one page per layer at its scale, or fitted to A4–A0, Letter or Tabloid. Hatched fills print with their lines and gradients as smooth gradients. A 3D mesh is drawn from above as its edges, in PDF and in SVG. Choose the layers and whether hidden classes print. A sheet layer prints on its own page, 1:1, unless a paper size is picked. Each layer is a PDF layer you can turn on and off in Acrobat or another PDF reader (a sheet's viewports show the design layers they draw); PDF 1.4 has no layers.

**Version** picks the PDF version: 1.4, 1.5, 1.6 (as before) or 1.7. PDF 1.4 and 1.5 can't hold a page larger than 200 inches, so such a page is scaled to fit and a message says so.

- Images and viewport renders go in as images, each written once: JPEG as it is and PNG with its transparency.
- Text is set in Helvetica, bold or oblique as it is, and narrow fonts are set narrow. Accented letters of any European language, Greek and Cyrillic come out as written, and Japanese, Korean and Chinese text is set in the PDF viewer's own font for that language (it isn't embedded): a drawing labelled in simplified Chinese is set in a Chinese font throughout, and Han characters alone otherwise read as Japanese. Arrows and maths signs are set in the Symbol font. Thai, Hebrew, Arabic, Devanagari, Georgian, Armenian and emoji are set in Noto fonts put into the PDF (only the glyphs used, shaped and right to left where the script is), fetched the first time a drawing has that script; emoji are black and white, and those scripts are set in the regular weight. Other characters no font covers, or one of these with no connection to fetch its font, print as `?`, and the export says how many.

### Print and Page Setup…

Print with **File › Print** (<kbd>⌘P</kbd>).

**File › Page Setup…** sets a sheet layer's page: an ARCH, ISO or US size or a custom one, for one sheet or all. The page is drawn as an outline centred on the sheet's origin.
A new sheet layer starts with a page too: ISO A3 landscape in a metric drawing, Tabloid (17 × 11 in) in feet and inches.

### Publish…

**File › Publish…** exports chosen sheets and layers at once: one PDF with a page each, or a PDF, SVG or DXF file each, written into a folder where the browser can (else downloaded in turn).

Saved views publish to PDF too, a page each after the layers. Each page is what opening the view would show (its layers and classes, with its display options and, when its Visibility box is ticked, its visibility), cropped to the area it shows on the canvas at its present size.

Publishing sets keep a choice under a name, per drawing, in this browser.

## Exporting 2D drawings and images

Drawings export as DXF and SVG (an SVG at its size in millimetres, with gradient fills, hatch lines and font names), and with **Export EPSF…**, **Export Metafile** (.emf, its text in Arial) and **Export Image File…**.

### Export DXF…

**File › Export › Export DXF…** asks which AutoCAD the file is for: Release 11 and 12 (as before), 2000, 2004, 2007, 2010, 2013 or 2018 and newer. The choice is kept for next time. The newer versions keep more of the drawing: polylines as one object each, ellipses as true ellipses, layer names of any length, and text in any alphabet. Every version keeps each object's pen colour (2000 and newer as the exact colour, Release 12 as AutoCAD's nearest index colour), and 2000 and newer keep its line weight, rounded to AutoCAD's list of weights. 2004 and newer keep how see-through a line, a fill or a 3D face is. Your saved views go with it as named views.

Solid fills come out as hatches (2000 and newer; Release 12 keeps the outline), and hatched fills as their hatch lines, one hatch for each set of lines in its own colour, over a filled one in the hatch's background colour unless that is white; gradients come out as AutoCAD gradients (2004 and newer, with their first and last colours). Rounded rectangles keep their round corners, smooth polylines come out as splines, and text of several lines as one multi-line text (2000 and newer). Symbols on design layers come out as AutoCAD blocks, one per symbol, with each placed copy an insert of it (turned, scaled or mirrored as it is), so editing the block in AutoCAD changes every copy; a symbol placed skewed is drawn out in full where it sits. In 2000 and newer each sheet layer comes out as an AutoCAD layout, a tab named after the sheet at its page size, with what is drawn on it (title block symbols as blocks) and its viewports looking at the model at their scale, the layers they hide frozen in them; a viewport cropped to a shape comes out as its rectangle, and section and elevation viewports are left out. Release 12 has no layouts, so there a sheet's drawing goes in with the model. Linear, angular, radius and diameter dimensions on design layers and inside symbols come out as AutoCAD dimensions, which AutoCAD can edit, restyle and re-measure (one inside a symbol is part of its block, so every copy of the symbol shows it); dimensions on sheet layers, and ordinate dimensions, come out as their lines and text. The 3D model comes along too: each layer's 3D objects go on a layer of their own named after it with "-3D" on the end, as meshes. A symbol's 3D parts come out once, as a block of their own named after the symbol with "-3D" on the end, and each copy as an insert of it on the 3D layer, turned, tilted, scaled or mirrored as it is; a copy placed skewed is drawn out in full where it sits. Where a layer has 2D drawing on it too, its 3D layer is turned off so the plan looks as it did; turn it on in AutoCAD to see the model. A drawing of 3D alone has its 3D layers on. Pictures are left out, and the export says how many.

The file's coordinates are always millimetres, whatever units the drawing shows, and the file declares them so.

A hidden design layer comes out frozen, unless a sheet viewport shows it: then it is written on, so the drawing is there in model space and in the viewports (a file whose design layers are all hidden, seen only through its sheets, would otherwise open empty).

Lights come out as AutoCAD lights (2007 and newer): point lights, spot lights with their cone and distant lights, with their name, colour, brightness and whether they are on.

**Limits:** a Release 12 file keeps layer names to 31 plain characters and draws an ellipse as a polyline, and its text beyond plain Latin letters may show wrongly in older programs. Images are left out. AutoCAD 2004 and older have no lights, and lights inside symbols or groups aren't written yet; the export says how many it left out.

### Export Vectorworks…

**File › Export › Export Vectorworks…** asks which Vectorworks the file is for: the drawing's own year (a new drawing's is 2026), written as it is, or an older one: 2025 down to 2021, 2019, 2018, 2017, 2016, 2013, 2010 or 2008. The file is named as Vectorworks names its own, "plan v2024.vwx", and the drawing you have open stays as it is. A file for an older year opens in every newer Vectorworks too, so a 2019 file is the one for Vectorworks 2020, a 2013 file for 2014 and 2015, and a 2010 file for 2011 and 2012. **Save As…** and **Save a Copy As…** a `.vwx` ask the same.

**Limits:** each year's file has been compared record by record with files Vectorworks saved for that year, and none has yet been opened in Vectorworks itself, so check an exported file before relying on it. After an export, a note says when something didn't come through as it is. The further back the year, the more is lost:

- **2022 and 2021:** walls, and styles other than the default ones, keep the newer layout, which the older Vectorworks may not read.
- **2019 and 2018:** wall, slab and roof styles are left out, as Vectorworks' own 2018 export leaves them out.
- **2017:** roof faces, images and worksheets aren't written.
- **2016 and 2013:** 2D drawing, extrudes and sweeps come through. Walls, dimensions, roofs and plug-in objects become groups of their lines and shapes. Line types, viewports, 3D bodies, images and worksheets are left out.
- **2010 and 2008:** 2D only. Symbols and plug-in objects become groups of their lines and shapes. Loci, lights, sheet layers, text of several lines, dimensions and viewports are left out, and 2008 lines are all solid. No file from either year has been opened in Vectorworks.

Vectorworks 2020 isn't written: use 2019, which 2020 opens.

### Versions of the files Rodeo writes

Every export, and **Save As…** or **Save a Copy As…** to another format, asks for a **Version**: Vectorworks, DXF, PDF, IFC, STEP, FBX, Collada, Rhino, SketchUp, STL and PLY offer several. Pick the one the person receiving the file can open; an older version opens in every newer program, at the cost of what that version couldn't hold, which the export says. Where Rodeo writes one version, the dialog shows it greyed out: glTF 2.0, 3DS, SVG 1.1, EPSF 3.0, IGES 5.3 and KML 2.2. OBJ, metafiles, Shapefiles and USDZ have no versions and ask nothing, and a `.rodeo` is Rodeo's own. **Save** over a file written by **Save As…** writes the version picked then. The [version ledger](../VERSIONS.md) lists every version of every format and whether Rodeo reads and writes it.

### Export EPSF…

**Export EPSF…** writes the layers shown on one page at the active layer's scale, as Encapsulated PostScript: vector line work, fills, Helvetica text and PNG and JPEG pictures, with see-through colours mixed with white (or kept see-through by a printer that can). A grey preview of the page goes in the file, so layout programs show it before printing.

**Limits:** drop shadows and CMYK JPEGs are left out, Japanese, Chinese and Korean text is left out (export PDF to keep it), and Cyrillic may not draw in every PostScript program.

### Export Metafile

**Export Metafile** writes the same page as a Windows enhanced metafile (.emf), its text in Arial and its pictures as bitmaps, turned ones too (an arithmetic-coded or lossless JPEG is left out, and it says how many).

### Export Image File…

**Export Image File…** writes PNG, JPEG, TIFF or BMP at a typed resolution and the layer scale. It writes all the visible objects or the part the window shows, in colour, greyscale or black and white. PNG and TIFF can optionally go on a transparent background. TIFF and BMP files are not compressed, so they come out much bigger than the same picture as a PNG; the dialog says so when either is chosen.

## Importing 2D drawings and images

### Import DXF…

**File › Import › Import DXF…** (or dropping a `.dxf` on the window) brings a DXF drawing into the active layer. It reads the same objects as [DWG files](#dwg-files), polylines with their bulges, points as 2D loci (a point at a height as a 3D locus, and a 3D polyline that rises as a 3D polygon), curve-fit and spline-fit polylines as their curves, closed splines closed, wipeouts as white fills, custom objects as their proxy graphics, and the arrays of the oldest DXF files (AutoCAD 2.10) repeated. A drawing from before AutoCAD 2007 that isn't UTF-8 is read in the code page its header names, so Japanese, Chinese, Korean, Cyrillic and other texts come in right. Each DXF layer becomes a class, and the import is one undo step. Binary DXF files open too. Text in an older file's own code page (Japanese, Chinese, Korean, Johab included, Thai and the Windows pages) comes in as written.

Binary DXF files open and import as ordinary ones do. A raster image (IMAGE) comes in as a picture when you drop the DXF or DWG together with its picture file, cut to its clip, mirrored when the drawing mirrors it, and at its angle when it is turned (a turned or clipped picture is redrawn as a new picture with see-through corners). A clip set to inside mode shows the picture outside its boundary instead, and a faded picture comes in see-through by its fade (you can change its opacity after). Brightness and contrast come in with the file but are not applied yet; one whose picture isn't there comes in as its outline, and the message names the picture to drop with it. Converting a DXF or DWG on the command line takes its pictures from the files beside it in its folder.

### DWG files

**File › Open** (or dropping a `.dwg` on the start screen) opens an AutoCAD DWG file as a new drawing, and **File › Import › Import DWG…** (or dropping one on the window) brings one into the drawing you have open. It reads every release from R13 to the 2018 format AutoCAD still saves, and the older AutoCAD 1.4, 2.10, 2.5, 2.6 and Release 9, 10, 11 and 12 drawings, with no need to save it as DXF first. An AutoCAD 1.4 drawing brings its lines, points, circles, arcs, traces, solids, text and block inserts, all on one class: its layers and shapes aren't read. A drawing from AutoCAD 1.0, 1.2 or 2.0 is refused with what to do. In a 2.10 drawing, a REPEAT array comes in as its first item.

- Lines, arcs, circles, ellipses, polylines, splines, points, text, blocks (dynamic blocks too), dimensions, leaders, multileaders, tables and hatches come in at the drawing's own size, each DWG layer becoming a class.
- Rays and construction lines come in drawn across the drawing, multilines as their lines, each in its style's colour and line type with the style's fill, joints and end caps, tolerance frames as a box with their text, and the graphics a custom object keeps for programs that don't know it (proxy graphics) as lines, circles, texts, filled areas and 3D faces.
- A PDF underlay is drawn in place when its PDF comes with the drawing (pick or drop them together): the page at its place, scale and angle, cut to its clip and faded as the underlay is. Without its PDF, and for DWF and DGN underlays, the clip outline comes in and the import names the file it needs; a live section's line comes in on a class named Section.
- Text takes its text style's TrueType font (Arial, Times New Roman…); AutoCAD's own SHX fonts come in in your drawing's font. Multiline text whose colour or size changes part way comes in as one text per run, in its own colour and size, the runs set along their line.
- A see-through object keeps its transparency (AutoCAD 2004 on) as its opacity; a layer's own transparency isn't read from a DWG yet. A Release 9 to 12 block insert brings its attribute values, turned as the drawing turns them, and a 2018 multi-line attribute brings its whole text.
- A polyline that tapers (its width changing from one end of a segment to the other) comes in as filled shapes. One the same width all along comes in as a filled band of that width when it is wider than 0.25 mm, and keeps a thinner width as its line weight.
- A multileader comes in as its leader lines, landing and arrowheads (AutoCAD's closed arrow unless it names another), with its text or block.
- Objects keep their colour (the nearest in your palette) and line weight. Solid hatches come in filled, gradient ones as gradients (linear, cylinder and spherical; curved ones in their first colour), patterned ones as their lines, and layers that are off or frozen become hidden classes.
- Dashed line types come across: each line type the drawing has with the same dashes, or a new one named after the file's (a new drawing too).
- Each layout (paper space) comes in as a sheet layer of its paper size, named after it, with its title block and notes, and its viewports as viewports onto the model at their scale, the layers frozen in them hidden there. A viewport turned on its paper stays turned, and one clipped to a shape is cropped to it. A viewport looking at the model from an angle is drawn as a plan, and the import says so, unless it is set to hidden line or shaded: then it is the model's hidden-line drawing from its view.
- A drawing with nothing in model space comes in from its paper space.
- Wipeouts come in as white fills that hide what is under them, and a drawing's objects are drawn in AutoCAD's draw order (Draworder): a DXF's, and a DWG's from AutoCAD 2004 on.
- A DXF's or DWG's named views become saved views, each opening in 3D through its camera.
- Objects keep their transparency (AutoCAD 2004 on), their own or their layer's, as their opacity.
- Lines, circles, arcs, polylines, solids and traces with a thickness stand up in 3D as AutoCAD shows them: walls, with a top and bottom on a circle, solid or trace.
- A DXF's or DWG's groups become Rodeo groups (named ones keep their name), its point lights, spot lights and distant lights become lights, and the extended data programs attach to objects (XDATA) is kept on each object as a data record named after the program. Each block attribute's text carries an **Attribute** record with its tag and block (a title block's DRAWING_NO, a door tag's MARK), and an attribute definition drawn on its own an **Attribute definition** record with its tag, prompt and default.
- An arc so shallow it looks straight (it bulges less than a ten-thousandth of its length) comes in as a line, so its circle, which can be kilometres across, doesn't pull the view away from the drawing.
- A big drawing shows a bar while it is read, and one of 300,000 objects comes in within a few seconds.
- 3D faces, polyface and polygon meshes, MESH objects, and 3D solids, regions, bodies and surfaces (planar, extruded, lofted, revolved and swept) come in as meshes in their colour, and Top/Plan shows them from above. One in colour 7 (white on AutoCAD's screen, black on paper) is filled light grey so its shape shows in 3D, its edges black. They go in a group of their own beside the 2D objects'. The solids are meshed through [OpenCascade](#step-and-iges), which loads the first time a drawing has one. A solid in a block that the drawing places more than once, as an array does, comes in once as a symbol, with a copy of it at each place; thousands of copies show with less detail in 3D. A drawing's solids can hold 2 million triangles, each counted once, and draw 4 million in 3D; the ones past that are left out and counted.
- A block or xref clipped with XCLIP shows only what is inside its boundary, as in AutoCAD: lines, arcs and outlines are cut where they cross it, fills are cut to it, and a text or point stays when its insertion point is inside. An inverted clip (one that hides what is inside) is drawn whole.
- External references (xrefs) are drawn from their own files, their layers coming in as classes named like AutoCAD's, `SITEPLAN|WALLS`. Drop the files with the drawing to use them straight away; otherwise the import lists the ones it needs and asks for them, and **Import Without Them** leaves them out. An overlay isn't drawn inside another xref, as in AutoCAD.

**Limits:** a clip doesn't cut 3D faces, meshes or solids, or a block's text letter by letter. A DWG from AutoCAD 2000 or earlier keeps the order its objects are saved in, which can differ from AutoCAD's draw order. A DWF or DGN underlay's sheet isn't drawn, only its clip outline, nor is a PDF underlay on a sheet layout or one tilted out of the plan, and objects of AutoCAD's vertical apps with no proxy graphics are left out; the import says how many. Faces of a solid on a spline surface (a loft, a sweep, a blend between curved faces) come in from the B-spline the file keeps with them; the few that keep none, and elliptical cones, are left out of its mesh.

### MicroStation DGN files

**File › Import › Import DGN…**, **File › Open** or dropping a `.dgn` brings a MicroStation V7 design file in the way a DWG comes in: lines, line strings, shapes, curves, arcs, ellipses, texts, complex chains and shapes, the contents of cells (scaled and turned as placed), shared cells placed wherever the file places them, B-spline curves drawn along the curve (and a pole set with no curve as its control polygon), B-spline surfaces as 3D surfaces (cut to their trim loops), each in its colour (from the file's colour table, or MicroStation's default one), weight and line style, each level a class ("Level 7"), in the file's master units. A 3D file's tilted shapes come in as 3D faces, and its arcs, ellipses and texts sit where they are turned to in plan. A V7 file's saved views come in as saved views, with their names and the levels each one hides; where the views draw by level symbology, each element takes its level's colour, weight or line style as MicroStation shows it. Its reference attachments (other files it shows) are counted, not opened.

A MicroStation V8 file (MicroStation 2004 on, including V8i and CONNECT) comes in the same way, read with [cadkit](https://github.com/TNYCL/cadkit) (MIT or Apache-2.0, loaded only when a V8 file is opened): its levels as classes with their names, its lines, line strings, shapes, arcs, ellipses, curves, text and cells, in the element's own colour and line style, at the file's units, and its meshes as 3D surfaces. A file's sheets come in as sheet layers at their own size.

**Limits:** dimensions are left out and counted, a B-spline surface whose trim loop crosses or touches itself and a closed B-spline curve with its own knots are left out and counted, a 3D solid comes in as its outline shapes and lines (its faces aren't filled in), cones are left out and counted, levels in a V7 file come in as numbers (V7 files carry no level names), and levels a view hides are shown. In a V8 file, an element drawn in its level's colour comes in black, arcs inside complex chains and splines come in as polylines, cells lose their names, tags and some element types are left out and counted, 3D elements other than meshes lie flat in plan, and a mesh inside a cell is left out.

### SVG files

**File › Import › Import SVG…**, **File › Open** or dropping a `.svg` (or a gzipped `.svgz`) brings an SVG drawing in as lines, shapes, fills and texts, in the size the file gives (millimetres, inches, points or pixels at 96 to the inch). Rectangles, circles, ellipses, lines, polylines, polygons and paths (curves and arcs too) come in with their stroke colour, width and dashes, and their fill, see-through where the SVG makes them so. Groups, `use` copies and symbols are drawn where they are placed, and a symbol or an SVG inside the SVG shows only what lies inside its frame, as a browser shows it. Style sheets are read (by element, class, id and attribute, and rules for what sits inside something else, such as `g .wall` or `g > rect`), and each Inkscape or Illustrator layer is a class. Pictures come in as pictures, in their place and size: one inside the SVG always, one the SVG names as a file when you pick or drop the picture with it (else its outline, and a note says which file to drop). A shape that crosses itself with an even-odd fill, such as a star, comes in with its middle open, and a clipping path on the SVG itself cuts the whole drawing.

**Limits:** a gradient fill comes in as a gradient, but a radial one spreads from its centre as a circle (a focal point or an ellipse is not kept), and one on a line or text comes in as its middle colour. A pattern fill comes in as no fill. A clipping path of any shape cuts the shapes it clips (an even-odd star in one cuts with its middle open); a picture under one that isn't a rectangle comes in whole, and a clipping path made of text cuts nothing (both counted). The `clip` property of a nested SVG or picture is not applied (noted). Masks, markers and filters are left out and counted. A see-through group makes each shape in it see-through, so its shapes show through each other where they overlap. Text keeps its place and size but not its font.

### HPGL plot files

**File › Import › Import HPGL…**, **File › Open** or dropping a `.plt`, `.hpgl`, `.hpg` or `.hgl` brings an HP-GL or HP-GL/2 plot file in as lines, circles, arcs, fills and labels at the size it plots, each pen a class ("Pen 1") with its colour and width. Encoded polylines (`PE`) and the HP-GL/2 part of a PCL print file are read.

**Limits:** hatched fills come in solid, and line patterns other than dashes, the plotter's own fonts and later pages of a multi-page plot are left out (later pages are counted).

### Import Image File(s)… and Paste as Bitmap

**File › Import › Import Image File(s)…** places one picture or several on the active layer at 72 dpi. It takes PNG and JPEG, and GIF, WebP and BMP come in as PNG. Pictures dropped on an open drawing come in the same way. A new blank drawing takes pictures too.

The **Image Import Options** dialog asks once for all the pictures:

- **Compression Method:** JPEG or PNG. The line under it says how big each would make them.
- **Import as black and white** (PNG): each pixel becomes black or white.
- **Import alpha channel** (PNG, when a picture has transparent parts): keeps the transparency. Without it, the picture is laid on white, as JPEG always is.

Several pictures go in a row across the middle of the view, all selected, and one undo takes them all away.

**Edit › Paste as Bitmap** does the same with a picture on the clipboard, or else turns the objects last copied or cut into one picture their own size.

Each copies its settings from an image the drawing already has.

### Photoshop documents (.psd, .psb)

**File › Open**, **File › Import** and dropping a file take Photoshop documents and large documents. Each layer comes in as a picture in its place on the active layer, with its name, opacity, fill, blend mode and visibility, and layer groups as groups; opened on its own, the document fills the window. **File › Export › Export Photoshop (PSD)…** saves the active layer's pictures as a document, each a layer, or as a large document (.psb). See [Pictures](pictures.md#photoshop-documents) for editing them and what doesn't come through.

### Import PDF…

**File › Import › Import PDF…** (or dropping a `.pdf`) places a page of a PDF as vector objects, grouped and centred in the view.

The PDF import brings in one page's line work and fills as lines and polygons (holes kept) in their own colours at their line weights, and its text as text objects on their baselines, angles and sizes.

Each PDF layer (optional content) becomes a class of the same name; a layer the PDF hides by default stays out. Dashed lines come in on a line type with the same dashes (one is made, named "PDF dash …", when the drawing has none like it). A page with a `/UserUnit` comes in at its true size. Text in the standard 14 fonts is spaced by their real widths, the Symbol font's letters come in as Greek and ZapfDingbats' symbols as their characters, and text in an embedded font with no text table of its own is read through the font's own character map. Japanese text set in Adobe's Japan1 fonts, and simplified Chinese in Adobe's GB1 fonts, comes in with its characters, through Adobe's own character maps, which load only when a PDF needs them; so does text in a font that carries its own character map. Stamps and other annotations with a look of their own are drawn; hidden ones aren't.

The page comes in at its paper size at a chosen scale (the layer's by default), as one group and one undo step.

Its pictures come in as image objects where they lie on the page, over or beneath the line work as the page paints them, with the text on top: a JPEG as it is, other pictures as PNG, a JPEG with a soft mask (transparency) composited into a PNG, and a stencil (a one-colour mask, as scanned text and stamps often are) in its fill colour over clear. A form's text field shows its value where the form has no drawing of it. A picture whose edges lie along the page's axes is placed; the summary counts the ones left out. This works in a new blank drawing too.

Form XObjects are followed. The reader (`web/packages/pdf/src/read.ts`, no dependencies) finds objects by scanning, so damaged cross-reference tables don't matter, a file whose page list is broken still opens from the pages it holds, and an object a later edit of the file deleted stays deleted. Colours in ICC profiles are converted to the screen's, CMYK ones through the profile's own table where it has one. Annotations shown only when printed are left out, as on screen.

A rectangular clip cuts the lines, fills and pictures it crosses; a line of text outside it is left out, one inside or across it is kept whole. A straight gradient whose end colours carry on past both ends, and a round one spreading from its centre, comes in as one shape with a gradient fill (a gradient named "PDF gradient …" is made for it). Any other gradient (a round one between two circles, a function-based shading, or a mesh of triangles or curved patches) comes in as bands or pieces of solid colour, each its colour where it lies, filling its clip or the shape it fills, however that is shaped. Spot colours (Separation and DeviceN) come in as the colour the file gives for them, in fills, gradients and pictures. A pattern comes in as one colour (its average), and the summary says how many. See-through lines, fills, gradients, text and pictures come in with the same opacity; a see-through group makes each shape in it see-through, so its shapes show through each other where they overlap.

**A PDF page placed in a Vectorworks drawing** shows where it was placed, at its size and angle and cut to its crop. It is a picture of the page, drawn sharper as you zoom in, and it goes into PDF, SVG, EPS, metafile and image exports as a picture (300 dpi at most). A DXF leaves it out, as it does every picture, and it doesn't show in 3D. The page itself can't be edited, and saving keeps it as it was.

An encrypted PDF that opens without a password (one that only stops printing or copying, say) comes in like any other; one that asks for a password to open is refused. Annotations come in as they look on the page; those with no drawn look of their own (a link, a pop-up note) are left out and counted.

Pictures come in from JPEG, JPEG 2000, fax-coded (CCITT) and JBIG2 scans as well as plain ones, with their soft masks as transparency.

Text in a Type 3 font (a bitmap font, or letters the file draws as shapes) comes in drawn as the page shows it, with the letters' text kept hidden behind them. A letter drawn under a soft mask, or one whose drawing holds a picture Rodeo can't read, comes in as plain text instead, and the summary counts it.

**Limits:** turned pictures, pictures in other formats (arithmetic-coded or lossless JPEG, and ICC colours of other than 1, 3 or 4 components) and an indexed picture over CMYK or Lab colours are left out and counted. A JBIG2 scan with a part Rodeo can't decode yet (a refinement with typical prediction, or a halftone coded the fax way) comes in without that part, and the summary counts it. Blend modes and soft masks aren't applied. A clip that isn't a rectangle isn't applied to lines, fills and pictures (the summary says so), a shading whose colour can't be worked out is left out and counted, text in a font with neither a text table nor a character map comes in blank, and a file that needs a password is refused.

### Import Metafile…

**File › Import › Import Metafile…** (or dropping a `.emf` or an older `.wmf`) does the same with a Windows metafile, playing its drawing records as Windows would: its pictures (with their masks and see-through colours), dashed and wide pens, hatch brushes as their lines, gradients, and clipping, and its text in the file's font, bold and italic as the file has it. A metafile written in EMF+ (as Office and newer programs save) plays its EMF+ lines, fills, paths, curves, text, PNG and JPEG pictures, metafiles placed inside it, arrowheads and other custom line ends, gradient brushes and clipping (regions too); a file with both kinds of records draws its plain EMF ones, or its EMF+ ones when the plain ones draw nothing.

**Limits:** text that a clip crosses is drawn whole and gradient triangles are filled flat. In an EMF+ file, gradient brushes come in as bands or nested layers of their two colours (their blend and angle aren't read), and a WMF placed inside a picture record is left out and counted.

## Importing 3D models

A big model (100,000 faces and objects or more) shows a card while it comes in: a Rhino file counts its objects as they are read, then the card says how many faces are being placed and counts down the seconds left. Placing holds the page still until it is done, so the count is a reckoning: the first big import reckons from how fast the file was read, and later ones from how long the last big one took on the same computer.

### OBJ, glTF and 3DS

**File › Import › Import OBJ…**, **Import glTF…** and **Import 3DS…** (or dropping a `.obj`, `.glb`, `.gltf` or `.3ds`) bring a 3D model in as meshes on the active layer, grouped and at the model's own coordinates, so a model exported from here comes back where it was. Each part is a mesh:

- an OBJ object or group
- a glTF mesh, as its node places it (each instance of a mesh placed with `EXT_mesh_gpu_instancing` too; a mesh placed more than once comes in as one symbol, each placement an instance of it), in the shape its morph targets' weights give it and a skinned mesh in its bind pose; a glTF's cameras become saved views when it opens as a drawing of its own
- a 3DS object's faces of one material.

OBJ and 3DS files' units and up axis are asked for (metres, y up for OBJ and z up for 3DS at first); glTF is metres, y up.

A part's colour (an OBJ vertex colour or material colour, a glTF material's base colour, a 3DS material's diffuse colour) becomes its fill, in the drawing's nearest colour. An OBJ reads its materials from the `.mtl` files it names: pick or drop them with the `.obj`, with the pictures they name (PNG, JPEG, GIF, BMP, WebP or Targa), or a zip of them all. Then each material's colour, opacity and picture come in, the picture as a texture mapped by the file's texture coordinates, and an object of several materials is one mesh each. An OBJ's lines and points come in as 3D polygons and loci, and its Bézier and B-spline curves (`curv`) as 3D polygons along the curve; its surfaces and rational curves are left out and counted. A glTF material's base colour texture comes in as a texture on its meshes, mapped by the file's texture coordinates, and a see-through material (`BLEND` or `MASK` with an alpha below 1) keeps its opacity. A `MASK` or `BLEND` material's picture with see-through pixels (a leaf, a fence) is cut out by them: its texture gets an image mask, cut where the picture is less than half opaque. A glTF's lines and points come in as 3D polygons and loci, each on a class named for its material; its vertex colours come in as face colours; an older specular-glossiness material gives its diffuse colour and picture; and each part's node extras and material (metallic, roughness and the `KHR_materials_*` values Rodeo doesn't draw) show in Object Info. A glTF opened on its own keeps its cameras as saved views. A 3DS material's transparency comes in as its opacity, and its picture (PNG, JPEG, GIF, BMP or Targa) as a texture, tiled and offset as the material says, when the picture is picked or dropped with the `.3ds`, or the `.3ds` and its pictures come as one zip. A 3DS opened on its own keeps its cameras as saved views, in the units and up axis you choose for it.

New meshes copy their settings from a mesh in the drawing, or, in a drawing that has none (a new one), a built-in mesh.

Lights come in as lights where they stand in the model, from glTF (`KHR_lights_punctual`), 3DS, and, below, Collada, FBX and USD files: point lights, spots with their cone and directional lights, in their colour. A file of lights alone comes in as its lights. Ambient lights and area lights are left out and counted.

**Limits:** a 3DS picture that is mirrored or a decal (drawn repeating, and said so), 3DS master scale (not applied), OBJ normals and smoothing groups (faces are flat), rational OBJ surfaces (counted) and OBJ trim loops on rational curves (that surface comes in whole, and the import says so), a glTF's KTX2 pictures (the model opens without them). glTF skins and animations are counted and left out: a skinned model comes in at its bind pose, an animated one at its rest pose. A `.gltf` whose buffers or pictures are separate files opens when you pick or drop it together with them, or in one `.zip`; without them it says which file it needs. The command line takes them from beside the file. A model brought in as a symbol leaves its textures out.

### STL

**File › Import › Import STL…** (or dropping a `.stl`) reads binary and ASCII STL the same way, a mesh per ASCII solid, in millimetres with z up at first. A binary STL's face colours (as VisCAM, SolidView and Materialise write them) come in as a mesh per colour.

Import as symbol makes a symbol named after the file holding the meshes, its instance at the origin showing them where they were (the drawing needs a symbol to copy settings from too).

### USD

**File › Import › Import USD…** (or dropping a `.usda`, `.usdc`, `.usd` or `.usdz`) reads USD, text or binary (crate versions 0.4.0 on), alone or as a .usdz's root layer.

- Each Mesh (and Cube, Sphere, Cylinder and Cone) comes in through its transforms.
- A GeomSubset with its own material is a part of its own.
- Parts are coloured by their material's diffuse colour or their display colour, and see-through where the material's opacity says so.
- A `.usdz`'s PNG and JPEG textures come in on the parts that map them, through their texture coordinates, moved, scaled and turned by the texture's UV transform and clamped or mirrored as its wrap mode says.
- The variant each prim selects comes in, and references and payloads to other files inside the `.usdz`.
- Every rotation order (XYZ to ZYX) is applied as USD applies it.
- Parts are grouped by the prims under the default prim (layers, as Export USD writes them).
- Curves (BasisCurves and NurbsCurves) come in as lines and Points as points, coloured by their display colour; a PointInstancer's prototypes come in as symbols placed at each instance; Capsules and Planes as meshes.
- A material's other preview inputs (roughness, metallic, emissive colour and the rest) show in Object Info under USD material; a skinned mesh comes in at its bind pose.

The file's units per metre and up axis are used unless the dialog re-scales or redefines them. The dialog can also offset the model or bring it in as a symbol, as Vectorworks' Import USD Options do.

**Limits:** references and payloads to files outside the `.usdz` are left out, and textures outside a package, and child prims under an instancer; skeletons are not posed, curve and point widths are not read, and past 64 curve and point colours the rest are left out (and counted); an animated value comes in at its default, or at its first time when it has none, and a texture's colour scale and bias are not applied (and counted).

### IFC

**File › Import › Import IFC…** (or dropping a `.ifc`, an IFC-ZIP `.ifczip` (or a plain `.zip` holding one `.ifc`), an IFC-XML `.ifcxml` or an IFC-JSON `.ifcjson`, or an IFC-JSON file named `.json`, known by what it holds) brings a building model in the same way, read with [web-ifc](https://github.com/ThatOpen/engine_web-ifc) (MPL-2.0, loaded only when a file is imported). It reads IFC2x, IFC2X3, IFC4, IFC4X1, IFC4X2 and IFC4X3, in the file's own units (millimetres, metres, inches or feet, as its unit assignment says). Each element is a mesh, split by colour (colours given face by face too), grouped by the building storey that holds it, each storey's group named after it, or by its site or building when no storey holds it, and in a class named for its IFC class (IfcWall, IfcSlab…). Its property sets and quantities come with it as records, one record format per set, with those of its type too (merged into the set of the same name, the element's own value winning), enumerations, lists, ranges and tables as text, so Object Info and worksheets show them, and so do its materials (a Material record: the material set, its materials, its layers with their thicknesses, and the total) and its classification codes (a Classification record, one field per system). Openings are cut out of their walls and slabs.

Each element is drawn from its body (its Body representation); the clearance boxes, bounding boxes and reference shapes some files give an element as well are left out. Each element's GlobalId, IFC class, name, description, object type, predefined type (a door's GATE, a slab's ROOF) and tag, where the file gives them, are the first set in its Object Info. Spaces come in as their room volumes on an IfcSpace class that starts hidden: show the class to see them. A space's Object Info lists the walls, slabs and openings that bound it, with the bounded area of each kind, second-level boundaries apart from the first. Grids come in as 2D lines on an IfcGrid class, their axis labels at both ends. Annotations bring their lines, their texts and their filled areas, each on a class named for the annotation's type. A space's boundaries show in Object Info, counted by the element each bounds and its kind (physical or virtual, internal or external), with their areas, and so do a wall's connections to other walls. Textured faces bring their pictures: a picture held in the file, or one beside it in an IFC-ZIP (a lone `.ifc` whose picture is a separate file comes in plain, and says so). A file that places none of its types, such as a type library, shows each type's shape once, in a row. An element with no shape of its own whose parts carry it, such as a roof made of slabs, comes in as its parts; one with neither, such as a virtual element, is counted as left out.

**Limits:** opening elements are left out and counted; the elements come in as meshes, not as walls, slabs or doors; a terrain (TIN) comes in as a mesh coloured as the file says, and a road or rail alignment as 2D lines in plan (straights, arcs and clothoids; other curve kinds are left out and counted); an element web-ifc gives no 3D body for (a wall drawn only as a box or a plan line) is left out and counted by its class. IFC-XML and IFC-JSON files are read by turning them into an ordinary IFC file first, and the import says so; an IFC-JSON file saved as `.json` must be renamed `.ifcjson` to open as IFC.

### BCF issues

**File › Import › Import BCF…** (or dropping a `.bcf` or `.bcfzip`) brings in the issues from a BIM Collaboration Format file, from BCF 2.0, 2.1 and 3.0. Import the IFC model the issues were raised on first: each issue's view comes in as a saved view named after it, which opens in 3D looking where the issue was raised. Every issue is listed in a **BCF Issues** worksheet, with its status, priority, who it's assigned to, its due date, its description, the models it was raised on, the documents it links to, the issues it's related to, and its comments.

**Limits:** the components an issue selects, hides or colours aren't picked out yet, and its snapshot pictures, markup lines and section planes are left out (the message counts them). A view keeps z up, so a view turned on its side comes in upright.

## Models from other design and 3D apps

Models from other design and 3D apps come in the same way, each file saying its own units and up axis, so nothing is asked. Dropping the file works too, and a model dropped on the start screen comes into a new drawing.

**File › Export › Export BCF…** writes the comments made on a cloud drawing in Crit mode as BCF issues, in 2.1 or 3.0, for BIM programs that read BCF. Send it with the drawing's IFC. Each comment is an issue, open or closed, with its author, its date and its replies. A comment on a plan opens as the plan, cut 2 m over its layer, with its redline as lines and a picture of the place; a pin on the model opens looking at the pin the way the 3D view does. An issue keeps its ID, so a later export updates it. A voice note is named, not included.

### Rhino 3DM

**File › Import › Import Rhino 3DM…** reads Rhino files with McNeel's [rhino3dm](https://github.com/mcneel/rhino3dm) (openNURBS as WebAssembly, MIT, loaded only when a `.3dm` is first imported or exported).

- Meshes come in, and polysurfaces, extrusions and surfaces through the render meshes Rhino saves with them. Rhino saves those only for what has been shown shaded, a file saved with **Save Small** has none, and a Rhino 9 file often has none Rodeo can read, so whatever has none is meshed when the file opens, with [OpenCascade](https://dev.opencascade.org) (the STEP reader's, loaded only for such a file), about as finely as Rhino meshes it.
- SubDs come in smooth, as Rhino shows them: Rodeo subdivides each one's control net, with its creased edges and corners kept sharp.
- Lights come in as lights: point lights, spots with their cone, directional lights, and a linear or rectangular light as a point light at its middle, in their colour and intensity.
- Dashed curves keep their linetype, a printed one as the same dashes on paper whatever the layer's scale.
- Blocks come in as symbols, placed where Rhino places them. A linked block whose objects are in another file comes in empty, and the import names the file it needs.
- Curves, text and points come in as 2D objects in plan: lines, polylines, arcs and circles, other curves as polylines, and a text dot's size taken as points, scaled by the layer. A curve or point off the ground keeps its height, as a 3D polygon or 3D locus, and a point cloud comes in as one point-cloud object with its colours (see Point clouds; one in a block definition comes in as 3D loci, at most 100,000).
- Dimensions (linear, aligned, angular, radial and ordinate) and leaders come in as their lines, arrowheads and text, at their style's sizes. Solid hatches come in filled in their colour, with their holes left open; patterned hatches come in as their outlines with the pattern's lines drawn inside, at the hatch's scale and angle, and lines and open curves never take a fill. Curves keep their plot weight (their own, their layer's or their block's).

Rhino's layers become classes named after their layer paths (`Walls::Interior`), in the file's order and in their Rhino colours, empty layers included, so they are in the Classes list, and in the Layers panel with **View › Work Like › Rhino**. A layer that is off in Rhino comes in as a hidden class. Objects on Rhino's Default layer come in on None, which the Rhino look calls Default. Rhino's groups come in as groups, nested as in Rhino, so a click picks one object or its group, as in Rhino. Opening a `.3dm`, or importing one into an empty drawing, puts its objects loose on the layer; importing into a drawing that has objects puts them in one group named after the file.

Each object looks as Rhino renders it: the colour, transparency and texture image of its render material, or its display colour when it has none. A texture lies where Rhino puts it: by the render mesh's mapping, or, when its projection is **Planar (WCS)** or **Planar (WCS box)**, by the model's own coordinates, repeating every texture size in the file's units. A face Rhino would show black, as on the black layers Rhino starts with, comes in light grey like Rhino's shaded view. Lines and curves keep their colours, black included.

Objects hidden in Rhino (with **Hide**) come in shown, in a class named **Hidden in Rhino**; hide that class to hide them again.

Objects come in the order Rhino draws them (**Bring to Front** and **Send to Back** kept), and lines, curves, text and hatches in the colour Rhino prints them in. An object's user text (its **Attribute User Text**) shows in Object Info as **User strings**, with its layer's as **Layer user strings**.

A Rhino file's layouts come in as sheet layers, in Rhino's page order, each on its paper with its title block, notes and other page objects. Text fields in them show what Rhino would show that day: the document's text (`DocumentText`), the date, the layout's name and number, the number of layouts and the file's name; a field Rodeo can't work out shows `####`, as Rhino does. A layout named as a layer of the model (Rodeo's sheet layers need names of their own) comes in as "101 Layout" with Rhino's name as its title, and the Rhino look still calls it 101. Each detail comes in as a viewport in the detail's rectangle: a detail looking straight down is a live plan viewport at the detail's scale; one looking from any other side, or in perspective, is a hidden-line drawing of the model from the detail's camera. The file's named views become saved views (**Named Views** in the Rhino look), each opening in 3D through its camera.

A drawing opened from a `.3dm` exports back over that file with **Export Rhino 3DM…**, keeping what Rodeo didn't change as Rhino saved it (see **Rhino 3DM** under [Exporting 3D models](#exporting-3d-models)).

**Limits:** a very big file (96 MB or more) is read a part at a time, so its size is not a limit by itself; one object of more than 400 MB can't be read, and the import says so. A drawing opened from a file of more than 300 MB exports as a new Rhino file, not back over that one. A SubD is subdivided three times (fewer for a very big one), which comes within a fraction of a per cent of Rhino's surface, and its sharp edges come in fully creased. A surface or SubD Rodeo meshes has no texture coordinates of its own, so its texture shows only with a **Planar (WCS)** or **Planar (WCS box)** projection or a sphere, box, cylinder or planar mapping set on the object, and otherwise it comes in in its material's colour (a ray-projected mapping, or one on an object in a block or moved by its channel's transform, isn't applied). A texture image is read only when it is saved inside the file; a material that only links to an image on the computer it was made on comes in as its colour, and the image is counted. Only a material's colour image is read, not its bump, transparency or reflection maps. Where Rhino saved texture coordinates in an object's render mesh, those are used; a mapping set on the object itself (**Properties › Texture Mapping**) lays the texture only on a mesh without them.

### STEP and IGES

**File › Import › Import STEP…** and **Import IGES…** (or dropping a `.stp`, `.step`, `.igs` or `.iges`, or a zipped or gzipped `.stpz`) read the solids and surfaces of mechanical CAD files, through [OpenCascade](https://www.opencascade.com) as WebAssembly (LGPL-2.1, loaded only when such a file is first imported). Units and up axis come from the file, and STEP and IGES are z up. Rodeo reads an IGES file's own header for its unit, and when OpenCascade has read the file in another unit (a header it can't parse, as some exporters write) the model is scaled back to the file's own size.

- Each assembly comes in as a group named after its node, and each part as a mesh named after it.
- A part's faces keep the colour the file gives them, the same numbers the file writes, so a part with coloured faces comes in as one mesh per colour.
- A STEP part on one of the file's layers comes in on a class of that layer's name. A part placed several times in an assembly comes in without one.
- An AP242 file's triangulated parts (tessellated solids and shells) come in as meshes placed as the assembly places them. A triangulated copy of a part the file also gives as a solid is left out.
- An AP242 file's drawn dimensions and tolerances (graphical PMI) come in as lines on the class **PMI**, with their filled text and symbols as surfaces, in a group **PMI** holding a group for each of the file's annotation planes. A part's validation properties (such as its area and volume) and its tolerances show in Object Info as the sets **Validation properties** and **Tolerances and dimensions**: a line for each tolerance, read like a feature control frame (its kind, value in millimetres, modifiers such as Ⓜ, and datums A|B), and a line for each dimension with its value and ± limits or fit (such as G6), inch files turned to millimetres. A validation property given on a drawn callout goes on the part its tolerance or dimension is on, named after the callout. An AP242 file's saved views (MBD_A, Top, Front and so on) come in as saved views when the file is opened as a drawing of its own, each looking at the model as the file's camera does and showing only its own PMI. Each annotation comes in on a class for the views that show it (**PMI-MBD_A**, or **PMI-MBD_A+MBD_B** for one two views share, **PMI-Not in a view** for one no view shows), and opening a view shows its own classes and hides the other PMI classes; turn them all on to see every annotation at once.
- An IGES solid comes in on a class for its level, named as the file's level definitions name it (else Level 3, say). A trimmed surface's level isn't matched yet, so a model of surfaces comes in on one class.
- Curves are triangulated to within 0.1% of a part's size and 14° of its surface, so a large or finely curved part makes many triangles.
- **File › Open** takes them too, as a drop does: into a new drawing when none is open.
- A big STEP file, a whole building's of a gigabyte or more included, is read in batches of its solids, each by a fresh OpenCascade, with the card saying which part of the file it is on. OpenCascade's memory stops at 2 GB and runs out past about 25 MB of STEP at once, so each batch is kept to about 12 MB.

An IGES file's own curves, points and notes come in as 3D polygons, loci and texts, each on a class for its level, beside its shapes; a file of curves alone opens with them.

**Limits:** a STEP file with no shapes in it (wires only) is refused with that said. An IGES file is read whole, so one far past 25 MB can come in with shapes missing. OpenCascade reads some IGES files at the wrong unit; Rodeo puts them back to their own size by measuring the file's lines, points, arcs, ellipses and curves, so a file of untrimmed surfaces of revolution alone can still come in at the wrong size.

### OpenCascade BREP

**Import OpenCascade BREP…** reads OpenCascade's own shape files (`.brep`, and FreeCAD's `.brp`), as written by FreeCAD, CadQuery, build123d and pythonocc: each solid of the shape comes in as a mesh, meshed by OpenCascade as STEP files are. A BREP file has no unit, so its numbers are taken as millimetres, OpenCascade's own. A `.brep` also opens with **File › Open** or a drop.

**Limits:** a shape of edges or wires alone, with no faces, is refused. Binary BREP files (written by OpenCascade's BinTools) are refused: write the shape as text BREP, or export STEP.

### ACIS (SAT and SAB)

**File › Import › Import ACIS…** (or **File › Open**, or dropping a `.sat` or `.sab`) reads an ACIS solid file, the kind many CAD programs export (Inventor, SpaceClaim, ANSYS and others write it). Each body comes in as a mesh, coloured as the file colours its faces and bodies, meshed by the same OpenCascade reader as STEP. The file's own units are kept, scaled by the size its header gives.

**Limits:** faces on some procedural surfaces (blends, sweeps and the like with no stored approximation) are left out, and the import's note counts them by kind. ACIS solids inside DWG and DXF files come in with the drawing, as before.

### SolidWorks, Inventor, FreeCAD, Fusion 360, NX, Creo, Solid Edge, CATIA, Alibre, IronCAD, eDrawings, Creo View, Parasolid, Shapr3D and Plasticity parts

**File › Import › Import CAD Parts…** (or dropping a `.sldprt`, `.ipt`, `.FCStd`, `.f3d`, `.prt`, `.par`, `.psm`, `.CATPart`, `.AD_PRT`, `.AD_SMP`, `.ics`, `.eprt`, `.pvz`, `.x_t`, `.x_b`, `.shapr` or `.plasticity`) reads a part from these apps' own files, without exporting it first. [cadmpeg](https://github.com/cadmpeg/cadmpeg) (Apache-2.0), as WebAssembly, turns the part into STEP, which then comes in as a STEP import does: in millimetres, z up, triangulated the same way. Each app's reader (3 to 11 MB to download) loads only when its first file is imported, and the conversion runs beside the page, so the drawing stays usable meanwhile.

- The group holding the part is named after the file and its app: "Bracket (SolidWorks part)".
- A `.prt` is an NX or a Creo part; Rodeo tries NX's reader, then Creo's.
- An IronCAD `.ics` scene comes in with each of its parts in place.
- A Solid Edge part whose solid cadmpeg can't read (Solid Edge 2026 keeps it in a form cadmpeg doesn't yet) is meshed by Rodeo's own Parasolid reader, the one that draws Vectorworks solids: its shape comes in, without colours.
- **File › Open** takes them too, as a drop does: into a new drawing when none is open.

**Limits:**
- Colours mostly don't come through, so most parts come in grey.
- Assemblies (`.sldasm`, `.iam`, `.asm`, `.CATProduct`, `.AD_ASM`) point at their part files, which don't come with them. For these Rodeo says to export STEP from the app instead.
- Solid Edge has been tried on public ST5 and 2026 parts. eDrawings and Creo View files are read the same way, but no file saved by those programs has been tried yet, and CATIA has been tried on one V5 part only.
- Shapr3D and Plasticity files are read, but no file saved by those programs has been tried yet. A Parasolid text file (`.x_t`) written by a newer program can come in empty, and is then refused: save it as `.x_b`, or export STEP.
- A file holding only sketches or drawings has nothing to import, and is refused with that said.
- cadmpeg is young: it reads most parts whole, but some come in missing faces. Check a part against its app before relying on it.

### FBX

**Import FBX…** reads binary and ASCII FBX from 6.1 (2006) to 7.7 (Blender, 3ds Max, Maya, Revit, Unity, Unreal), each model through its full transform chain (Maya's scale-compensating and componentwise inherit modes too), split by material (per face or per corner). Pictures embedded in the file come in as textures, see-through materials come in see-through, and models hidden in the file come in on a hidden class. NURBS surfaces (Maya's and 3ds Max's) come in as meshes, as finely as the file's own display setting asks, and NURBS curves and 3ds Max lines as 3D polygons. An FBX 6.1 file names no units, so it is taken as centimetres. A texture's own placement (its translation, rotation and scale) moves the picture on the faces as the file says, and a skinned mesh comes in at its bind pose, as Blender places it. A texture the file clamps comes in repeated, and the summary says so.

### Collada (SketchUp)

**Import Collada (SketchUp)…** reads `.dae` and `.kmz`, which SketchUp exports, and `.zae` packages: components instanced from the library, nested transforms (lookat and skew too), materials' diffuse colours and textures, and vertex colours (each face takes the mean of its corners' colours, in up to 16 colours per material), grouped by the model's top-level nodes. Collada 1.4.0, 1.4.1 and 1.5 files read, in UTF-8 or UTF-16. A `.dae` picked or dropped with its pictures (Targa ones too) shows them on its textured faces. An animated model comes in at its rest pose. A `.kmz` holding only placemarks, with no model, comes in as GIS data (see [GeoJSON and KML](#geojson-and-kml)).

### VRML, X3D and AMF

**Import VRML or X3D…** reads VRML 1.0 and VRML 97 (`.wrl`, gzipped or not) and X3D in XML or classic text (`.x3d`, `.x3dv`, `.x3dz`): each shape is a mesh in its material's colour, placed by its transforms, with boxes, spheres, cones, cylinders, extrusions and elevation grids made into faces. Line and point sets come in as 3D polygons and loci, prototypes are drawn as their bodies, and textures and `Inline` scenes come in when you pick or drop their files with the scene (else a note names the file). VRML and X3D are metres with y up. **Import AMF…** reads the 3D printing format AMF, zipped or plain, in its own unit: each object's volumes are meshes in their colour, and constellations place them.

**Limits:** text, routes and animation are left out and counted, and X3D binary files are refused. An AMF's textures and curved triangles are left out.

### Navisworks

**Import Navisworks…** reads Navisworks cache and document files (`.nwc`, `.nwd`): each object of the model tree comes in as a mesh in its colour, grouped as the tree groups it, with its Navisworks properties in Object Info. A Navisworks file also opens with **File › Open** or a drop.

**Limits:** a `.nwf` holds no geometry of its own, so Rodeo names the models it lists for you to open instead. Lines, points, text and review data (viewpoints, markups, clashes) are left out, and a file made by something other than Revit, which doesn't say its unit, is taken as metres.

### Maya

**Import Maya…** reads Maya scenes, ASCII (`.ma`) and binary (`.mb`): each polygon mesh comes in placed by its transforms, with its pivots, rotate order and instances, in its shading group's colour, in the scene's own unit (centimetres unless it says otherwise) and turned from Maya's y up. Cubes, spheres, cylinders, cones, planes and tori that Maya keeps as their settings are made from them. A Maya file also opens with **File › Open** or a drop.

**Limits:** a mesh that Maya keeps as a chain of modelling steps (extrude, split, delete and so on) comes in only when those steps are a primitive with tweaks: otherwise the message counts it, so delete its history in Maya before saving. NURBS, deformers, skinning and animation are left out and counted, and textures are named, not read.

### JT

**Import JT…** reads Siemens JT files (`.jt`): each part of the assembly comes in as a mesh in its colour, placed by the assembly's transforms and named from it, in the file's own unit. A JT file also opens with **File › Open** or a drop.

**Limits:** JT 8, 9.5 and 10 files draw. Smooth-shading normals and textures in a compressed (9.5 or 10) file aren't read, so their curved faces show their facets. Exact B-rep, PMI annotations and line sets are left out.

### 3ds Max

**Import 3ds Max…** reads 3ds Max scenes (`.max`): each Editable Poly and Editable Mesh object comes in as a mesh, placed where its node sits in the scene, in its Standard or Physical material's colour, in inches and z up. Boxes, spheres, cylinders, cones, tubes, tori and planes that Max keeps as settings are built from them, and a shape under an Extrude or Bevel comes in as a solid of its height. Other lines, shapes and text come in as 2D curves. A `.max` file also opens with **File › Open** or a drop.

**Limits:** other modifiers (TurboSmooth, Shell, Wave and the rest) aren't applied, so a mesh comes in as it is under them, and a bevel's chamfers are left straight. Teapots, the extended primitives, lights and cameras are left out and counted. Multi/Sub-Object materials and textures aren't read, so those parts come in uncoloured. To bring everything in exactly, collapse the stack in Max (Convert to Editable Poly) or export FBX.

### Tekla

**Import Tekla…** reads Tekla Structures model databases (`.db1`, from the model folder): beams, columns, braces, angles, channels, tubes and bars come in as steel members, each swept along its frame with its profile section and set by its start and end offsets, and contour plates come in as their outlines at their thickness. Each is named with its profile and on a class from its Tekla class. A `.db1` also opens with **File › Open** or a drop.

**Limits:** Tekla Structures 2020 models read; older and newer releases are refused naming their version, so export IFC from Tekla for those. Concrete parts, bolts, welds and reinforcement are left out and counted, and so are contour plates whose outline isn't read. Sections come from standard steel tables (HEA, HEB, HEM, IPE, UB, UC, W, HP, C and L); a profile with no table, such as a cold-formed lipped channel, is drawn close to its size and named in the import's notes. Plate chamfers and a member's plane, depth and rotation settings are not applied.

### Sweet Home 3D

**Import Sweet Home 3D…** reads Sweet Home 3D homes (`.sh3d`): walls (sloping and curved ones too), each room's floor and ceiling, and the furniture, doors, windows and lights with their models, colours and textures, each level at its elevation. Walls, floors, ceilings, furniture, and doors and windows each come in on their own class, and the ceilings' class starts hidden so you can see into the rooms from above; turn it on to close them. A `.sh3d` also opens with **File › Open** or a drop.

**Limits:** homes saved by Sweet Home 3D 5.3 (2016) or later read; an older home is refused, so open it in a current Sweet Home 3D, save it and import it again. Doors and windows cut the walls they sit in, straight or curved, each to its own cut-out shape (an arched door cuts an arch); a door with no cut-out shape cuts the outline of its model's front, and a cut-out given as an SVG drawing cuts its box, as Sweet Home 3D does. A staircase cuts its opening in the floor and ceiling it passes through. A piece's colours and textures set on one of its materials (a sofa's cushions) are shown on that part. Dimensions, labels, polylines, baseboards and hidden levels or pieces are left out and counted. Furniture libraries, texture libraries and plug-ins (`.sh3f`, `.sh3t`, `.sh3p`) are refused.

### 3D Tiles

**Import 3D Tiles…** reads OGC 3D Tiles, the city and site models Cesium and other globes stream: a single tile (`.b3dm`, `.i3dm`, `.pnts`, `.cmpt`, or a `.glb` in a 3D Tiles 1.1 tileset), a `tileset.json` with its tiles picked or dropped beside it, or a zip of the tileset's folder (best for a tileset whose tiles sit in folders). Each tile is placed by its tileset's transforms at its finest detail, an earth-centred model is turned to stand up where it is (east, north and up), instanced models come in once per instance, and point clouds (`.pnts` tiles, and the points of glTF tiles) come in as one point cloud with their colours (see Point clouds). A tile also opens with **File › Open** or a drop.

**Limits:** batch tables (the buildings' attributes), implicit tiling and metadata aren't read. Past 40 million points a cloud is thinned, and the import's notes say by how much.

### Esri scene layer packages

**Import Scene Layer Package…** reads Esri I3S scene layer packages (`.slpk`, from ArcGIS Pro and ArcGIS Online): 3D object layers (buildings and other models) and integrated meshes, each node at its finest detail. A layer in a projected coordinate system keeps its coordinates and is moved to the origin, and the message says from where; a layer in latitude and longitude is turned to stand up where it is; a Web Mercator layer is scaled to true metres at its latitude. A `.slpk` also opens with **File › Open** or a drop.

**Limits:** textures and feature colours aren't read. Point cloud layers (LEPCC-compressed) are refused.

### Alembic

**Import Alembic…** reads Alembic archives (`.abc`, from Maya, Houdini, Blender, Cinema 4D and most animation tools): each polygon mesh comes in placed by the transforms above it, named by its object and grouped under its top-level object. Subdivision surfaces come in as their cage. Alembic doesn't store units, so the import asks which unit the file is in. A `.abc` also opens with **File › Open** or a drop.

**Limits:** only the first frame is read; the import's notes name the meshes and transforms that move. Hidden meshes, points, curves, cameras, face sets and materials are left out and counted, and UVs, normals and colours aren't read. Archives in the old HDF5 layout (Alembic 1.0 and 1.1) are refused, so re-export them from any current Alembic exporter.

### LightWave

**Import LightWave…** reads LightWave objects (`.lwo`, LightWave 5 to 2015): each layer's faces, one mesh per surface, coloured and see-through as the surface says. Pick or drop the object's pictures with it and UV-mapped surfaces show their images. A `.lwo` also opens with **File › Open** or a drop.

**Limits:** subdivision surfaces come in as their cage, not smoothed. Pictures projected without UVs (planar, cylindrical, spherical, cubic), vertex colours, curves, bones and metaballs are left out. Scenes (`.lws`) aren't read; import their objects one by one. LightWave 2015 and later objects (LWO3) are read the same way but haven't been tested.

### Houdini

**Import Houdini…** reads Houdini geometry (`.geo` and `.bgeo`, and gzipped `.geo.gz` and `.bgeo.gz`) from Houdini 13 on: each polygon and polygon soup comes in, one mesh per material or group, coloured by its Cd colours, and packed geometry is placed by its own transform. Open polygons come in as 3D polylines, and a file of points alone (particles) as point clouds (see Point clouds), one for each point group, in their Cd colours. Houdini works in metres with y up, so nothing is asked. A `.geo` or `.bgeo` also opens with **File › Open** or a drop.

**Limits:** volumes, packed disks (which name another file), packed fragments, spheres, NURBS and other primitives are left out and counted, and normals and UVs aren't read. Compressed `.bgeo.sc` files and Houdini 12 and older files are refused: save as `.bgeo` or `.geo` from a current Houdini.

### AVEVA RVM

**Import AVEVA RVM…** (or File › Open, or dropping a `.rvm`) reads a plant model written by AVEVA PDMS, E3D or Review: each group comes in as a group of its name, and its boxes, pyramids, tori, dishes, cones, cylinders, spheres and facet groups as meshes in their material's colour, its lines as 3D polylines. A model in metres comes in at its true size.

Pick or drop the `.att` attribute file with the `.rvm`, and each element's attributes show in its Object Info as **AVEVA attributes**.

**Limits:** the text form of RVM that some converters write is refused, and `.rev` review files aren't read. The material colours follow the open-source table, not checked against AVEVA's own.

### AC3D, DirectX and MilkShape 3D

**Import AC3D…**, **Import DirectX…** and **Import MilkShape 3D…** read the older game and modelling formats: AC3D models (`.ac`, `.acc`), DirectX meshes (`.x`, text or binary) and MilkShape 3D models (`.ms3d`). Each object or group comes in as meshes on the active layer, one per material, coloured and see-through as the material says; pick or drop the model's pictures with it (PNG, JPEG, GIF, BMP, WebP or Targa) and textured faces show them. None of these files say their units, so the import asks the unit and which way is up. Each also opens with **File › Open** or a drop.

**Limits:** animation, bones and skin weights are left out and counted, and AC3D lines and lights are counted. Compressed DirectX files (`tzip`, `bzip`) are refused: save them uncompressed. AC3D files newer than AC3Db are refused.

### OFF

**Import OFF…** reads Object File Format meshes (`.off`, from Geomview and research shape sets such as Princeton's and ModelNet): the faces, concave ones too, with their colours when the file has them. OFF doesn't say its units or which way is up, so the import asks. A `.off` also opens with **File › Open** or a drop.

**Limits:** normals and texture coordinates are passed over. n-dimensional files (`nOFF`) are refused.

### OpenSCAD

**Import OpenSCAD…** runs a `.scad` script and brings in what it builds: a mesh for each top-level object, named by the module that made it and in its `color()`, in millimetres. The shapes, transforms, booleans, extrusions, hull, offset, projection, modules, functions and list comprehensions work, with `$fn`, `$fa` and `$fs`; `$preview` is false, as in a final render, and `echo` output goes to the log. A `.scad` also opens with **File › Open** or a drop.

**Limits:** a script is one file, so `include`, `use`, `import()` and `surface()` are left out and named, with what would have come from them. `text()` is left out, and `minkowski` sums convex shapes only. A script that does more than 20 million steps is stopped.

### MagicaVoxel

**Import MagicaVoxel…** reads MagicaVoxel models (`.vox`): the voxels come in as meshes on the active layer, one per palette colour, with only their outside faces and neighbouring faces of a colour joined. A scene's models are placed as MagicaVoxel shows them, and hidden objects and layers are left out. One voxel is one unit, and the import asks which unit. A `.vox` also opens with **File › Open** or a drop.

**Limits:** metal, glass and glowing materials come in as their plain colours. Of an animation, only the first frame is read.

### 3D PDF and U3D

**Import 3D PDF or U3D…** brings in the 3D model inside a PDF (the one you can turn in Acrobat), or a `.u3d` file on its own: each mesh comes in placed as the model places it, coloured by its material. A `.u3d` also opens with **File › Open** or a drop; a PDF opened or dropped comes in as its 2D pages, so use the import for its 3D model.

**Limits:** U3D models read; a PDF whose 3D model is PRC (what most CAD programs write) is refused, so export STEP from the program that made it. Lines, points, textures, lights and views are left out and counted, and a mesh whose detail stream can't be read to its end is left out rather than brought in half built.

### DWF and DWFx

**Import DWF…** reads Autodesk DWF 6 and DWFx files, the sheet sets AutoCAD and Revit publish: each sheet comes in as a sheet layer with its lines, polylines, circles, fills and text in their colours, on its paper size, and the first sheet is shown. A DWF also opens with **File › Open** or a drop.

**Limits:** a DWF's 3D models (W3D and HSF) are not read, and a file with only 3D is refused with that reason; DWF 5.5 and older text DWFs are refused too. Line styles, viewport clips, pictures and the sheet's own fonts are left out (text is drawn in the default font), and shaded areas are drawn in one colour each.

### LandXML, CityGML and CityJSON

**Import LandXML…** reads a survey's or civil design's LandXML (1.0 to 2.0): terrain surfaces as meshes, breaklines, alignments, parcels and plan features as 3D polygons, and survey points as loci, in the file's units. **Import CityGML…** reads CityGML 1.0, 2.0 and 3.0 city models: each building's walls, roofs, ground and other surfaces as meshes in a class for its kind, terrain as a mesh, coloured by the model's appearance, with windows and doors cut from their walls and each building's attributes (class, function, height, address, generic attributes) in Object Info. **Import CityJSON…** reads CityJSON 1.0, 1.1 and 2.0 (`.json`, `.city.json`) and CityJSONSeq (`.city.jsonl`) the same way, each object at its highest level of detail, with its attributes in Object Info. LandXML and CityGML open from a `.xml` too (or a `.gml`), dropped or with **File › Open**, told apart by what the file holds, and CityJSON from a plain `.json`.

A model in a map's coordinates, kilometres from 0, is moved so its middle is at the origin (the import says from where), as 3D drawings lose precision far from it. That goes for every 3D format, and for a DWG or DXF with 3D in it. A later import from the same map is moved by as much, so two scan tiles or a site and its building line up. Export the drawing as DXF or IFC and it goes back to its place on the map.

Spirals come in as true clothoids, curves given only by their tangents are placed from them, each alignment's design profile comes in as a 3D line along it, and pipe networks as lines between their structures.

**Limits:** LandXML cross-sections are counted and left out, a circular vertical curve is drawn as a parabola of the same length, stationing equations are not applied, and surveys, monuments and the project come in only as names in the import's notes. CityGML textures are left out, code-list values come in as their codes, and a window or door is cut only from a wall polygon it lies within (not one across two wall triangles). CityJSON textures are left out, and only each object's highest level of detail comes in.

### gbXML energy models

**File › Import › Import gbXML…**, or dropping a `.gbxml` or a `.xml` whose root is `gbXML` (as Revit, OpenStudio and most energy programs write it, UTF-16 too), brings the energy model in as 3D: each surface (walls, roofs, floors, slabs, shading) a mesh with its openings cut out, each opening (windows, doors, skylights) a mesh of its own, grouped by space and building, in the file's length unit. Each surface and opening keeps its type, space, construction, window type, area, U-value and solar heat gain as a record. A model far from 0 is moved to the origin, and the message says from where.

**Limits:** zones, schedules, HVAC systems and results are not drawn. The location is shown, not used to place the model on the map. An opening that fills its whole surface is drawn over the surface rather than cut from it.

### Point clouds (LAS and E57)

**File › Import › Import LAS…** and **Import E57…**, or dropping a `.las`, `.laz` or `.e57`, bring a laser scan in whole, every point with its colour, intensity and class. Each LAS classification (ground, vegetation, buildings…) comes in as one point-cloud object in a class of its own. LAS 1.0 to 1.4 (every point format), compressed LAZ and COPC files, and E57 1.0 (every scan, placed by its pose) are read, in the unit the file's coordinate system gives (US state plane files in feet come in at the right size). A scan far from 0 is moved to the origin, and the message says from where. A PLY of points, a Rhino point cloud, a Houdini file of points, 3D Tiles points and glTF points come in the same way.

A point-cloud object is one object however many points it holds: click any of its points in plan or 3D to select it, then move, turn, copy, hide or delete it as one. The 3D view draws every point in its colour; plan draws up to a million of them. Object Info shows its points and source and two settings:

- **Colour**: Scan (the file's colours; grey when it has none), Intensity (grey, dark to bright returns), Height (blue at the bottom through green to red at the top) or Class (a colour for each LAS classification).
- **Point Size (px)**: how big each point is drawn, 1 to 64 pixels.

**File › Export › Export LAS…** writes the point clouds on the visible design layers as LAS 1.2, in metres, with their colours, intensities and classes, at the coordinates the scan came from (the move to the origin is taken back). Export PLY and Export glTF write them too, as points with their colours. PDF, SVG, PNG, EPS and EMF exports show a scan as plan does, as a picture of its points.

**Limits:** a `.laz` of waveform points (point formats 4, 5, 9 and 10) or from the first LASzip (1.x) is refused; unpack it with LAStools `las2las` or `pdal translate`. A scan of more than 40 million points keeps every second, third… point, and the message says so. E57 pictures are counted, not read. Point clouds don't show in Realistic or path-traced renders, in symbols, or in other formats' exports than these; Export DXF says when it leaves one out. A LAS export has no coordinate system record, so another program may ask for the projection.

### Blender

**Import Blender…** reads `.blend` files as Blender saves them, compressed or not, from Blender 2.48 to 5.0: each mesh object at its place in the scene, split by material slot (the Principled base colour, else the viewport colour), grouped by collection. A material's alpha comes in as its opacity, and a picture packed in the file as a texture mapped by the mesh's UV map. An Opaque material comes in solid whatever its alpha. Shape keys are applied at their current values (a key's vertex group weighting it), Bézier, poly and NURBS curves come in as 3D polygons as Blender draws them, NURBS surfaces as meshes at Blender's own resolution, curves with a round or custom profile bevel as their tubes, and curves with a bevel object as that object's shape swept along them (capped where Blender caps them, and with their extrusion, half, front or back fill as Blender gives them), extruded curves as their sheets, flat curves Blender fills as filled faces with their holes (bevelled too), hair curves as 3D polygons, and point, sun and spot lamps as lights.

- Objects hidden in Blender (hidden in the viewport, or in a hidden or excluded collection) come in on the class **Hidden in Blender**, so they are there and can be turned off together.
- Cameras come in as saved views, the scene's active camera first, framed as Blender frames them.
- An object's custom properties show in Object Info as the set **Custom properties** (a mesh's own with "Mesh: " before their names).
- Edges no face uses come in as 3D lines, and a colour attribute (Color Attributes) colours each face.

**Limits:** modifiers are not applied (a Subdivision or Array shows its base mesh, counted). Curves shaped by a taper object come in as their line, and bevelled curves whose points have a radius or tilt of their own are left out and counted, as are text, metaballs, area lamps, collection instances and pictures kept outside the `.blend`, speakers, light probes, lattices, armatures and force fields. A colour attribute of more than 64 colours is left out (the material colour is kept), and one given per face isn't read. Before Blender 2.90, an object hidden only by its collection comes in shown.

### Live link to Blender

The **Live Link to Blender** plug-in keeps Blender's scene in step with the drawing while you edit it. Start Blender with Rodeo's bridge (`rodeo_bridge.py` in `integrations/blender` in Rodeo's repository), install the plug-in in **Plug-ins › Plug-in Manager…**, and choose **Plug-ins › Start Live Link to Blender**.

Blender gets a Rodeo collection with a collection per design layer and an object per object the 3D view shows. Objects you add, change or delete in Rodeo are added, replaced or removed in Blender within about a second; hiding a layer, a class or objects takes them out, and another drawing in front takes the place of the last. Each Blender object keeps its Rodeo id, so materials, modifiers and lights you add in Blender stay through the changes, and saving the `.blend` keeps them for next time. **Plug-ins › Stop Live Link to Blender** stops it, and Blender keeps what it has.

**Limits:** one way only: changes made in Blender don't come back. Objects go as meshes with their colours, without textures, the Render palette's materials, light objects or the camera. A Blender following the drawing doesn't also render for Render Image: run a second bridge for that.

### PLY

**Import PLY…** reads ASCII and binary PLY (Blender, MeshLab, scanners), split by colour (a face's own or its corners'), with see-through parts where it has alpha. Its units and up axis are asked for (metres, z up at first). Pick or drop the picture its texture coordinates map with the `.ply` (the file names it in a `TextureFile` comment) and the faces come in textured. An edge list comes in as lines, and a file of points alone (a scan) as a point cloud with its colours (see Point clouds).

**Limits:** normals are read past, so a mesh is shaded from its faces.

### 3MF

**Import 3MF…** reads 3MF files from slicers (Bambu Studio, PrusaSlicer, OrcaSlicer) and other 3D printing tools, at the units and up axis the file says: each object placed where the build puts it, split by its colours, and grouped by build item when there are several.

Colours, base materials and textures come in (a texture mapped by the file's texture coordinates); a triangle whose corners have different colours takes their mean.

A beam lattice comes in as six-sided struts (each as thick as its beam) with sphere or half-sphere ends, and its balls as small octahedra. A lattice that names a representation mesh comes in as that mesh. A lattice with a clipping mesh is cut at its surface: struts, ends and balls are trimmed where they cross it, and each cut is closed in the clipping mesh's colour. Beams shorter than the lattice's minimum length are left out, and a lattice whose ball mode is "all" gets a ball at every beam end.

**Limits:** supports and other non-printing objects are left out and counted. Colour gradients are drawn in one colour per triangle, and an object built from slices comes in as its own mesh.

**Export 3MF…** writes the 3D model as a 3MF file for slicers, in millimetres, z up: each object a mesh with its colours (see-through ones keep their opacity), textures written with their coordinates, symbols as components placed by each instance, and each layer's name as its objects' part number.

### MVR lighting scenes

**Open, drop or Import MVR…** brings in a My Virtual Rig (`.mvr`) scene as a whole rig. Each layer of the file becomes a design layer of its name. Its fixtures come in as lighting instruments, placed at their positions with their unit numbers, DMX addresses, aim and focus, and their GDTF data (footprint, power, weight, beam). Its trusses, supports and other objects come in as meshes on the same layer, one group per object. The toast says what came in, for example "76 lights, 13 trusses, 2078 other objects".

**Limits:** a truss or other object without geometry is counted as skipped. Textures are not read yet, and a beam's direction is taken as the instrument's local −Z (not yet checked in a lighting program).

### GDTF lighting fixtures

**Import GDTF…** (or opening or dropping a `.gdtf`) brings a lighting fixture in as its 3D look: each part of the fixture (base, yoke, head, lens) where the file hangs it, scaled to the size the file gives, in metres. Fixtures from GDTF 1.0 to 1.2 open, as the GDTF Share library and manufacturers publish them.

**Stage › Lighting Paperwork › Import MVR** reads the GDTF files inside an MVR scene too: each instrument it places takes its DMX mode's footprint, its power and weight, and its beam and field angles from the fixture's GDTF.

**Stage › Lighting Paperwork › Export MVR** writes a GDTF for each instrument type into the MVR file, so the program that opens it finds every fixture. The GDTF is generic: one mode as wide as the instrument's footprint, with the dimmer first, and the type's beam, power and weight. An instrument that came in from an MVR keeps the DMX mode its file named, and the export names it again; the others use "Default". Each instrument's Vectorworks class goes out as its Classing. Importing that MVR into Rodeo gives back each instrument's type.

**Limits:** the DMX channels and their functions, wheels and gobo pictures are not read yet, and a GDTF stored with bzip2 compression is refused.

### SketchUp

**File › Import › Import SketchUp…** (or dropping a `.skp`) brings a SketchUp model in as 3D meshes, with no need to export it from SketchUp first. It reads models saved by SketchUp 6 to SketchUp 2027, with [OpenSKP](https://github.com/iamahsanmehmood/openskp) (MIT), which also writes Rodeo's SketchUp exports.

- Components become symbols, placed where the model places them, turned, mirrored or scaled. Groups stay groups with their names.
- Each tag becomes a class, and a tag hidden in SketchUp comes in as a hidden class.
- Textures become Rodeo textures, laid on each face as SketchUp lays them, and colorized ones keep their colour. Colours and see-through materials come in too.
- Edges that aren't part of a face come in as 3D polygons, and an arc lying flat on the ground as a true arc. Images come in as faces showing their picture. Guides come in on their own tag's class, else a Guides class; guides hidden in SketchUp are left out and counted.
- A face on a tag of its own goes on that tag's class, and faces with no material take the model's own face colour. A face painted only on its back shows that paint where the back is the side seen: a loose face, such as one drawn flat on the ground, or a shape whose faces are turned inside out. In a closed shape with its fronts outwards the back paint is on the inside, so the face takes its front's colour, as SketchUp shows it.
- Texts come in as 2D text where they point, with their leader, in 12 point (SketchUp's own size isn't read). A text inside a component comes in at each place the component is placed, beside it.
- Dimensions drawn in plan come in as 2D dimension drawings: the dimension line, its extension lines, a tick at each end and the length, in the model's own units (SketchUp 2021 and newer; millimetres for older files) or the dimension's own text. The ticks and the text keep their size on paper on a layer of any scale. A section plane standing upright comes in as a line across the model with its name and an arrow showing which way it faces.
- Scenes and the view the model was saved in become saved views.
- A section plane lying flat becomes a horizontal section viewport on a new sheet layer, cut at its height and looking down. An upright one comes in as a line on plan with an arrow.
- A model placed with **Add Location** opens with its place and north as the drawing's georeferencing (**File › Document Settings › Georeferencing…**), unless the drawing already has one. Its shadow date and time aren't used.

**Limits:** hidden geometry, screen texts (pinned to the window, not the model), dimensions that aren't drawn in plan are left out, and Rodeo says what it left out; radial dimensions aren't read. A dimension's length is shown as a decimal (SketchUp's architectural or fractional format isn't read). Arcs that are raised or tilted come in as lines.

### Archicad projects

**File › Open** (or dropping the file) opens a `.pln` project, `.pla` archive or `.tpl` template saved by Archicad 25 to 29 as a new drawing named after the project, with no Archicad or IFC export needed.

- Each story becomes a story with its own design layer at the story's level, and each Archicad layer a class, hidden when the layer is.
- Straight walls come in as walls you can edit, on their centreline with their thickness and heights. Slabs come in at their outline and thickness, open through their holes and the openings cut in them (a stair opening, a shaft).
- Walls trimmed to a roof (Archicad's **Trim Elements to Roof**) or cropped to a single-plane one stop under it.
- Beams and columns stand where their anchor puts them on their line or point, a complex profile by its own origin.
- Roofs, meshes, morphs, beams, columns, curtain walls and curved, slanted or polygonal walls come in as 3D, in the surfaces they override to, else their building materials'. A terrain mesh's edge points take the heights Archicad keeps in its own copy of the mesh, and its surface is Archicad's own triangles from that copy where they fit the outline, so a sloping site comes in as its slope, without cliffs down to its base level. A curtain wall's panels are as thick as in Archicad; its invisible frames and empty panels aren't drawn. A panel whose frames don't close round it (a louvre's slats crossing it, rails that miss each other by a few millimetres) is the flat rectangle its frames span.
- Floor plan lines, arcs, polylines, splines, fills, text, dimensions and zones come in as 2D in their pens' colours and weights. Lines, arcs, polylines, splines and fills' outlines are dashed in their Archicad line types, here and in sections, details and layouts, each made a line type of the drawing; a line type drawn with symbols (insulation, zigzags, revision clouds, drainage mats) has its symbols drawn along the line, one set per repeat, turned with the line and following arcs and corners, as separate lines and arcs in the line's pen, with the line parts between them dashed. Walls, slabs, zones and dimensions are drawn in solid lines.
- Doors, windows, objects and lamps come in as their real shapes: Rodeo runs each library part's GDL script from the project's own library, so a window comes in with its frame, sashes and glass, a chair as the chair, and each draws its plan symbol on its story's plan. Parts alike in their library part and settings become one symbol. Each keeps its library part's parameters as records, and doors and windows cut their walls. Parts whose 3D model is stored as binary data in the library part, as models converted from other programs are (the Designer Chairs), come in as that model. Photo trees, bushes and people show their photo, cut out; a tree or bush stands as two crossed photos, so it shows from every side.
- Labels, zone stamps, drawing titles and other 2D-only parts come in as their plan symbols, their text where their style puts it. A zone's stamp is drawn on its zone's story, with the name, number and area the stamp shows; a zone whose stamp isn't in the project is labelled with its name, number and area.
- Stairs come in with their treads, risers and stringers in 3D, and railings with their rails, posts, balusters, panels and connections, whatever language the project's library is in.
- Profiled rails, posts, beams and stringers take their section from the project's own complex profiles, in their building materials' surfaces. A beam or column takes its profile as the element keeps it (stretched where the profile stretches), so one whose profile the project has since deleted still comes in.
- Hotlinked modules come in wherever they're placed.
- Skylights come in as their library parts draw them, each with its hole through its roof, flat or pitched. One in a shell doesn't cut it yet.
- Each element keeps its classification ("Wall", "Ceiling", "Railing Post"…) and the classification system it comes from, shown in Object Info.
- Each element keeps the property values set on it in Archicad (its Property Manager properties: fire ratings, load-bearing, descriptions and the like), shown in Object Info as **Archicad Properties**, numbers with their units. Properties left at their default, calculated (expression) properties, whole-number properties and choices from a list aren't shown yet.
- Openings (Archicad's own holes, such as a shaft through a floor or a pipe's hole through a wall) are cut through their walls and slabs, rectangles, circles and outlines of their own alike. One across a slab's edge notches it, and one that cuts a slab in two leaves two slabs. An opening in a flat roof is cut through the roof, and one in a straight wall built from a profile or other bodies is cut through the wall; openings in sloped roofs, beams, columns, and curved or slanted body walls are not cut yet.
- The project's cameras become the drawing's saved views, each opening in 3D through its camera, as wide as its view cone; cameras of the same name are numbered.
- Lines, text, fills, dimensions, pictures and objects drawn in sections, elevations, details and worksheets come in on hidden design layers of their own, and layouts' on sheet layers. An object placed in one of those views is its plan symbol there, not part of the model.
- The plans, sections, elevations and details placed on a layout come in as viewports on its sheet layer, each at its scale, cropped to its frame, without the layers its view hides.
- The schedules and indexes placed on a layout stand there as Archicad last drew them, with their element pictures. Each is also a worksheet, with its texts in their rows and columns: as they were in Archicad, not recalculated in Rodeo. Schedules on no layout are left out, and counted.
- 3D views, drawings of other projects, pictures, PDFs and DWG files placed on a layout come in as Archicad last drew them, a PDF or DWG as lines and text. They don't follow changes to the model.
- A placed schedule, index, 3D view or file that Archicad hadn't drawn yet when the project was saved is left out, and counted.

**Limits:**
- Projects saved by Archicad 16 or earlier don't open: Rodeo says which Archicad saved the file. Open it in Archicad 17 or later and save it there, or save it as IFC and open that.
- A project saved by a trial copy of Archicad doesn't open anywhere but that copy, on the computer that saved it: Archicad locks such files, and Rodeo says so.
- Projects saved by Archicad 21 open with their stories, layers, walls, slabs and columns only: their curtain walls, roofs, doors, windows and objects aren't read yet. Projects saved by Archicad 22 open with their walls, slabs, openings, beams, objects and drafting, but some of their columns are left out for now, their surfaces don't come in, and their doors, windows and objects are boxes of their size. Projects saved by Archicad 17 to 20 haven't been tried.
- A part whose library part isn't packed in the project, or whose script stops on something Rodeo's GDL doesn't do yet, comes in as a see-through box of its size. In a `.pla` archive, which packs every library part it has, a missing part is left out of 3D, as in Archicad, and the summary counts it.
- A part's picture that isn't a PNG, JPEG or another picture the browser opens isn't brought in: a photo tree is then a see-through card.
- Treads, risers and stringers whose scripts are in Archicad's own library rather than the project are drawn plainly from the stair's data, each tread in the shape the project gives it (landings and turning steps included). A stair with no step lines saved in the file comes in without its treads and risers. A beam under a landing is left out: Archicad gives its script the landing's structure outline, which isn't read from the file.
- A railing post's ends are cut square: posts the project cuts on a slope come in cut square.
- Railings take their heights from the file: each segment's top rail height, and each rail's and handrail's own, with posts and panels reaching the segment's height. A railing point fixed to a slab's edge stands on that corner of the slab. One fixed to a stair or a wall, or to an element that's gone, has no position in the file, so the rails and panels of the segments to and from it are left out, and so are its posts that have no position of their own; rail ends are left out too.
- An opening in a curved, slanted or profiled wall isn't cut, as those walls come in as 3D rather than walls; an opening that lies past its wall's ends is cut in the wall in line with it there (where the wall has since been split), and isn't cut where no wall stands. The import summary counts the ones not cut.
- Revolved shells (domes, vaults, bells) come in as their profile turned about their axis. Extruded and ruled shells aren't brought in yet, and a note says how many were left out. The section and elevation cuts Archicad makes from the model aren't brought in either.

### Allplan drawing files

**Import Allplan…** (or **File › Open**, or dropping the file) reads an Allplan drawing file (`.ndw`, a Teilbild): Allplan 2027's, and the older layout the Open BIM Suite's specification describes.

- Each 3D body comes in where the file puts it, in millimetres, so the drawing files of one project line up when they're imported into one drawing.
- Bodies go in a class per element type: Walls, Slabs, Columns, Beams, Foundations, Stairs or Other, each named by its element. Openings and rooms go in an Auxiliary bodies class that comes in hidden.
- Macros (furniture, windows, doors, railings) become symbols in a Macros class, each placement an instance, turned or mirrored as Allplan places it.
- 2D lines and polylines come in on a 2D lines class, except those that draw a 3D element's plan, and 2D arcs and texts on classes of their own (2D arcs, Texts). Texts come in at their size, left-aligned or centred as Allplan places them.
- Pick or drop the project folder's `animation.cfg` with the drawing, and bodies that name a colour take it from that table.

**Limits:** surfaces are kept in the project folder and aren't read, and without its `animation.cfg` bodies take a colour per class. Hatchings, dimensions, layouts (`.npl`) and whole project folders aren't read, nor the arcs and texts that belong to a 3D element, and clip volumes are left out and counted. Large Allplan 2027 drawing files (over about 1 MB of elements) haven't been tried yet. For texts and dimensions, export DWG from Allplan; for colours and properties, IFC.

### Cinema 4D

**Import Cinema 4D…** reads Cinema 4D scenes (`.c4d`, R12 to 2026): editable polygon objects, and cubes, spheres, cylinders, cones, tori and planes built from their settings, each placed and named as in the scene, in the colour of the standard material its texture tag gives it. A `.c4d` also opens with **File › Open** or a drop.

**Limits:** most other generators (extrudes, lofts, sweeps, cloners, booles, subdivision surfaces), deformers, splines, lights and cameras are left out and counted, and a cube's fillet isn't drawn. A scene with none of the objects above, or one using data Rodeo can't read yet, is refused naming its Cinema 4D version: for those, make the objects editable in Cinema 4D (Current State to Object) or export FBX, then import that. Materials and textures aren't read, so everything comes in uncoloured.

## Revit files

### Revit projects

A Revit project (`.rvt`, dropped, or chosen with **File › Open**) opens as a new drawing of its model, named for the project and in its units:

- a story and a design layer at its elevation for each level
- a class for each Revit category
- a record format for each parameter group
- walls as Rodeo walls: their line, thickness and heights, with the openings of their doors and windows, the openings cut in them in Revit, and the holes and sloped tops of an edited profile, cut through their 3D and broken out of their plan where it is cut 1.2 m up; a wall Rodeo draws as a solid shape (curved, tapered, or with a mitred top or a reveal) has a hole cut in it for each door and window in it, at the size of the opening Revit cuts
- floors as extrudes of their outlines
- rooms as their outline and name
- grids as their lines and names, in a Grids class on the lowest level
- trees, people and vehicles as Revit saves them; one with no saved shape is a plain trunk and crown, figure or car body of its size
- reinforcing bars along their own lines, from Revit 2023 on
- doors, windows, curtain panels, furniture, fixtures, ducts and the rest as meshes in their materials' exact colours, glass as see-through as its material.

A family type placed more than once whose instances are alike (compared by their corners, whichever way each is turned or flipped) is a symbol, placed for each.

Each element keeps its parameters as records: lengths in drawing units, areas and volumes in m² and m³ or square and cubic feet, angles in degrees.

The model is read by rvt-rs (`web/vendor/rvt-rs`, Apache-2.0, WebAssembly loaded only for a Revit import) in a worker (`app/revitImport.worker.ts`), turned into a building model (`web/packages/rvt/src/rvtBuilding.ts`, `web/packages/vwx/src/building.ts`) and written by `app/buildingWrite.ts`. The Revit import is checked on Autodesk's sample projects saved by every Revit from 2015 to 2027 and on projects saved by 2024 and 2026 of up to 95 MB (`src/import/rvtBuilding.check.ts`).

**Limits:**

- Walls come in without their layers yet.
- Grids are read from Revit's own records and from the model rvt-rs gives, and come in only when every grid of the file is read, so a set is never shown with some missing; the note says how many were read. A curved grid isn't read, so a project with one comes in without its grids.
- Levels are read from Revit's own records when rvt-rs gives none (Revit 2016 on), so a project comes in with its storeys at their heights, foundation levels below zero included; the note says how many were read. Autodesk's structural samples bring three to eight of their nine levels, depending on the year (2026 only Level 1).
- The doors and windows aren't Rodeo door and window objects in their walls: a wall's openings are cut into its own geometry, so editing its heights or ends stretches them with it.
- An opening in a wall, floor or roof drawn as a mesh is left uncut where that mesh is already open in part; the note counts them.
- Elements whose geometry isn't decoded yet come in as their bounding box, drawn see-through, and a note says how many and what was left out. A door or window among them that sits in a wall is drawn as a plain panel inside the wall instead, as wide and tall as its opening, so it never sticks out of the wall.
- The reader has 4 GB of memory. A model whose saved meshes don't fit in it is read again, in the editor and on the converter page, with only the doors' and windows' meshes: the other elements drawn from meshes come in as boxes, and the note says the model was too big. The command line has no second reader, so there such a model stops with that reason. In the editor, a model that opened with less says so in its summary, and one that still doesn't fit says the reader ran out of memory; the error report records the file's size, its Revit year and how far the reader got.
- Revit keeps a railing's top rail and handrails as a profile and a path, with no faces, so they're swept from those and added to the railing, mitred or rounded at their corners as the rail's type says. A rail isn't swept where its profile is placed with an offset, a turn or a flip, where its corners are set one by one rather than by its type, where its profile isn't symmetric, or where it runs straight up or down (a return, or an extension to the floor) and its profile isn't centred on it. Such a railing comes in without those rails.

### Revit families and templates

A family or template (`.rfa`, `.rte`, `.rft`) shows what it says about itself instead: the Revit release and build that saved it, when, whether it is workshared, a family's category, parameters and types, and linked models and drawings. It also shows its thumbnail, which can be placed in a drawing that takes pictures.

The reader is `web/packages/rvt/src/rvt.ts`, with `cfb.ts` for the compound file around it.

## Exporting 3D models

### OBJ and glTF

**File › Export › Export OBJ** and **Export glTF…** write the 3D model of the design layers the 3D view shows, in metres, y up: an object per mesh under its layer, with its colour and opacity. When a mesh shows a PNG or JPEG texture by its own texture coordinates, Export OBJ downloads a zip of the `.obj`, its `.mtl` and the pictures, so the model opens textured in Blender or back in Rodeo; with no texture it is the plain `.obj`.

### IFC

**Export IFC…** asks for the version, IFC 2x3, IFC 4 (as before) or IFC 4.3, and writes the same model for BIM tools. IFC 2x3 is what older Revit, Archicad and most checking tools expect.

- a storey per design layer, each storey placed at its layer's elevation and named after its story when it is the story's only layer
- each object a wall, slab, roof, door, window, stair, column, beam or railing when its plug-in name says so (else a building element proxy); a door or window set in a wall is its own element, with its width and height and an opening in its wall that it fills
- a roof as its faces, each a roof slab under the roof, as Vectorworks writes one; a rectangular or polar grid object as an IFC grid of its lines and rings, and a parking space object as a space
- a model imported from an IFC goes back one element for each it came in as (an element whose faces have several colours too, each colour kept), each with the GlobalId and class it came in with (a wall, slab, door, window, member, plate, covering, furniture, a pipe, duct or cable segment or fitting, a terminal, pump, fan, valve, damper or boiler…; in IFC 2x3, which lacks the newer furniture and building-services classes, the class each falls under), and with its predefined type, object type, name, description and tag (a predefined type the written class has no place for becomes its object type); its rooms go back as spaces with their long names and kinds; a roof, stair, ramp or curtain wall made of parts goes back as that whole with its slabs, flights or panels under it; and an IFC 2x3 roof, stair or ramp keeps its shape type, so BIM tools and BCF issues find the same elements
- its faces as coloured face sets in millimetres: in IFC 4 and 4.3 each flat face is one polygon (a face with holes one polygon with its voids, and a face of several separate pieces one polygon each), in IFC 2x3 the faces are triangles
- each wall and slab with a material layer set as thick as it is, named after its style: one layer for each of its style's components (a wall style's layers, in order and in their place across the wall, or a flat slab's from its top down), else one layer of its whole thickness; and each wall with its length, height, areas and volume, gross and net of its doors and windows (Qto_WallBaseQuantities); IFC 2x3 writes such a wall as an IfcWallStandardCase
- a type for each wall and slab build-up (taking its layer set) and for each door, window, column and beam with the same parameters, so BIM tools list them by type; a door's or window's frame depth and width as its type's lining, and a single swing door's or casement window's panel and how it opens, written as Vectorworks' own IFC export writes them
- quantities for slabs (thickness, footprint, perimeter, area, volume), columns and beams (length, surface, volume) and doors and windows (width, height, perimeter, area), measured from their shapes and parameters
- each object's records (a plug-in's parameters too) as property sets, which ArchiCAD and Revit show as properties (a name a record repeats is written once)
- in IFC 4 and 4.3, textured faces with their pictures (PNG or JPEG) held in the file and their texture coordinates; IFC 2x3 has no texture maps, so its faces keep only their colour.

**Limits:** a wall of several layers is written as one layer of its whole thickness, other objects carry no material, a plane with several outlines and holes stays as triangles, and an opening has no shape of its own (the wall's faces already have the hole).

### Rhino 3DM

**Export Rhino 3DM…** asks which Rhino the file is for, 2 to 8, and writes a Rhino file in millimetres (a Rhino 4 or older file takes extruded solids as meshes, since those versions have no extrusion objects): a Rhino layer per design layer with a sublayer per class, and each object's pieces in their colours, named after the object. A drawing that reaches more than 100 m from its origin, such as an imported site, goes out in metres with a 1 mm tolerance instead. Rhino's own advice is to model sites in metres, because its Make2D, booleans and intersections can leave out objects in a millimetre model kilometres across.

- A piece that stands upright with a flat top and bottom (an extrude, a slab, a wall without openings, a building from **Import Site Context**) becomes a closed extrusion, courtyards and all. Rhino shows only its real edges, and it can be edited, booleaned and filleted as a solid.
- A piece whose triangles all lie in one plane (a lawn, a pond, a path, a floor, a roof plane) becomes a trimmed flat surface, holes and all, so Rhino shows its outline and holes and not its triangles. Roads, paths, water and green spaces from **Import Site Context** with Terrain off come out this way. A piece in up to 16 separate parts becomes a surface per part.
- Other pieces become meshes. Triangles that lie flat together are joined into four-sided faces, and edges sharper than 30° stay sharp in the shading, so flat faces don't show triangle diagonals.
- Each symbol becomes a block, placed where the drawing places it.
- Each colour, see-through amount and texture becomes a Rhino render material, so the model keeps its colours, glass and textures in Rhino's Rendered view: a texture's PNG or JPEG picture goes inside the file, laid on the faces as Rodeo lays it.
- Views saved while the 3D view shows (in the Navigation palette's **Saved Views**) become Rhino named views.
- A site model shown in 3D as a surface also goes out as its contour lines, at the heights its plan shows them, each line at its own height on the surface and named by it. Make2D draws only a smooth mesh's outline, so the contours are what gives a terrain lines in a Make2D drawing.
- The 2D linework that stands for nothing in 3D (lines, rectangles, polygons, polylines, arcs, circles, and text as text dots sized in points by its layer's scale) goes at its layer's elevation. A fill with holes goes out as its outline and each hole, without the cuts between them. 2D drawn in a group beside a 3D object is that object's plan drawing and is left out.
- rhino3dm, which writes the file, holds at most 2 GB, so a drawing of a million or more objects (a whole building's plans with every storey) may not fit; Rodeo then says so, and exporting fewer layers at a time does.

**A drawing opened from a Rhino file** (opened, or imported into an empty drawing) goes back over that file. Whatever wasn't changed in Rodeo is written as Rhino saved it: polysurfaces, extrusions and curves stay what they were, with their object ids, and the file's blocks, materials, textures, layers, groups, views and display modes stay. An object deleted in Rodeo is taken out of the file; one moved, reshaped or drawn in Rodeo is written as described above; one put in another class moves to that class's Rhino layer; one given another colour takes it as its object colour; and a symbol placed again places the file's own block. Rodeo keeps the link to the file while the drawing stays open. Once the drawing is saved and opened again, the page is reloaded, or the `.3dm` is moved or changed on disk, the export is Rodeo's own, as above. For Rhino 4 or older, the file's extrusions go as polysurfaces.

**Limits:**

- A piece whose outline touches itself at a corner stays a mesh.
- Ground, roads and water from Site Context imported with Terrain on follow the ground, so they stay meshes, and Rhino draws a mesh's edges.
- A flat piece in more than 16 separate parts, or one of more than 500 triangles that overlap each other, stays a mesh.

### FBX

**Export FBX…** asks for the version, FBX 7.2 (2012), 7.3, 7.4 (as before), 7.5 or 7.7 (2020), and writes binary FBX (centimetres, y up, a null per layer holding a mesh per object, a material per colour) for Blender, 3ds Max, Maya, Unity and Unreal.

### SketchUp

**File › Export › Export SketchUp…** writes the 3D model and 2D linework of the visible design layers as a SketchUp file (`.skp`). A drawing of 2D alone, such as plans or an axo, exports too. **Version** picks SketchUp 2017 (as before), the format SketchUp used from 2013 to 2020, which SketchUp 2017 and newer open, or SketchUp 2025, the zip format SketchUp saves from 2021 on, made for SketchUp 2025 and newer.

- Each symbol becomes a component, defined once and placed where the drawing places it, turned, mirrored or scaled, inside other components too.
- Each object becomes a group named after it, and the groups inside it stay groups. A symbol placed on its own goes out as that component.
- Classes become tags, and a hidden class a hidden tag. Colours, see-through fills and PNG or JPEG textures become materials, each texture laid on its faces as the 3D view lays it.
- Walls, extrudes, solids and the other objects the 3D view draws as triangles go out as whole faces, holes and all, with the edges across a curved surface softened so it reads smooth.
- 3D polygons go out as edges and 3D loci as guide points, on their class's tag.
- The 2D linework that stands for nothing in 3D (lines, rectangles, polygons, polylines, arcs and circles) goes out as edges at its layer's elevation: a group per design layer, named after it with "2D", holding the class None's edges and a group per other class on its tag. A fill with holes goes out as its outline and each hole, without the cuts between them. Circles and arcs of circles go out as SketchUp arcs (an ellipse as straight edges, at least 24 to a turn). 2D loci become guide points on their class's tag. 2D drawn in a group beside a 3D object is that object's plan drawing and is left out.

**Limits:** lights, text and dimensions are left out. Points of 2D linework closer than 0.001 inch (SketchUp's own tolerance) become one point. Rodeo's SketchUp files are checked by reading them back, with Rodeo's reader and, for SketchUp 2025, with [skpwright](https://github.com/hew3d/skpwright), but haven't yet been opened in SketchUp itself.

### Collada (SketchUp)

**Export Collada (SketchUp)…** asks for the version, COLLADA 1.4.1 (as before) or 1.5.0, and writes it in metres, z up, a node per layer and object, which SketchUp's **File › Import** and Blender read at full size with its colours. Names the schema can't take (spaces, accents, a digit first) are written with `_` in their place, and kept whole beside them, so a drawing's names come back as they were. A mesh that shows a texture by its own texture coordinates is written with its picture inside the `.dae`, so it comes back textured into Rodeo; Blender keeps the texture slot but not a picture held inside the file.

### PLY

**Export PLY…** asks for binary or text and writes PLY 1.0 in metres, z up, with vertex colours. Point clouds go as vertices in their colours. Binary is the smaller file; text is for scripts and older tools.

### 3DS

**Export 3DS…** writes a 3DS file for older 3D packages: metres, z up, a material per colour, objects numbered and split at the format's 65535 vertices.

### STL

**Export STL…** writes STL for 3D printing, as Vectorworks' Export STL does:

- the selected objects on the active layer (all of it when nothing there is selected), the active layer, or every visible design layer
- binary or ASCII
- in millimetres with z up, as the 3D view draws curved surfaces (no colours).

### STEP

**File › Export › Export STEP (3D only)…** writes the model for mechanical CAD, in millimetres, as AP214 (as before), AP242 or AP203, picked under **Version**. AP203 has no colours or layers, so they are left out: each object a solid where its flat faces close round it, else surfaces, or every face a body of its own (Export Solid as Trimmed Surfaces), coloured, by layer.

**Limits:** curved surfaces go flat-faceted. It has been read back by OpenCascade, the reader in FreeCAD, and not yet opened in a commercial CAD program.

### IGES

**File › Export › Export IGES (3D only)…** writes the same bodies as IGES 5.3 (millimetres), as Vectorworks does: solids as B-rep objects (Type 186), the rest as trimmed surfaces (Type 144), or every face a trimmed surface of its own (Export Solid as Trimmed Surfaces). Objects keep their names and colours, each layer a numbered level.

**Limits:** curved surfaces go flat-faceted, levels are numbered rather than named, and it hasn't been opened in a CAD program yet (only Rodeo's own IGES reader has checked it).

### USD

**Export USD…** writes the same model as Universal Scene Description, as Vectorworks' Export USD does, in metres, y up:

- organized by layer or by texture (combining each texture's objects into one mesh, if asked)
- each object with its name, type, id, class and layer (and its records' values, if asked) as `vw:` attributes
- colours and textures as UsdPreviewSurface materials
- as a .usdz package or as text (.usda, or .usd holding text; with textures, a zipped folder of the scene and its images).

**Limits:** no binary .usdc and no IFC data. **Export USDZ (AR)…** stays for AR viewers.

### KML for Google Earth

**Export KML…** writes a KML file for Google Earth, at the drawing's georeferenced place, or at a reference point's latitude and longitude typed in: a folder per layer and a placemark per object. It's plain polygons in the objects' colours.

**Limits:** no textures or KMZ, and it hasn't been opened in Google Earth itself.

## GIS data: shapefiles, GeoJSON and KML

### Import Shapefile…

**File › Import › Import Shapefile…** reads ESRI shapefiles for site and GIS data. Pick a `.shp` with its `.shx`, `.dbf`, `.prj` and `.cpg` (or several, or a zip of them). Each becomes a new layer with a class named `GIS-<name>` (or goes on the active layer and class):

- points as loci
- lines as open polygons
- polygons as filled outlines with their holes
- MultiPatch features (3D surfaces) as meshes
- a feature of several parts grouped.

The `.dbf` attributes can be attached as a record format named `<name> Data` (text, number, on/off and date fields).

Units come from the `.prj`, or are asked for without one. Data more than 10 km from the origin is centred. Longitude and latitude are projected equirectangular about the data's centre, as no other projection is read and the drawing keeps no georeference.

**Limits:** points, lines and polygons with heights (Z shapes) come in flat; a measure (M) all of a shape's points share comes in as a field named `M`.

Dropping a `.shp` with its other files, or a zip of them, imports it the same way.

### GeoJSON and KML

The same import reads GeoJSON (`.geojson`, `.json`) and Google Earth's KML and KMZ: pick them in **Import Shapefile…** or drop them on the window. Points, lines and polygons come in as for a shapefile, a set for each kind, with each feature's properties (GeoJSON) or name, description, folder and extended data (KML) as its record. GeoJSON's longitude and latitude, or the metre system its `crs` names, are placed as a shapefile's are; KML is always longitude and latitude.

**Limits:** KML heights, styles, ground overlays, network links and screen overlays are left out, and a GeoJSON feature crossing the date line isn't cut.

### Export Shapefile…

**Export Shapefile…** writes the other way: the selection, the active layer or the visible design layers as a zip of polygon, line and point shapefiles, in metres, feet or millimetres. A drawing placed on the earth in UTM or Web Mercator (Pseudo-Mercator) can also go out in that system's eastings and northings, with a `.prj` naming it.

- Each top-level object is a feature: a group of one kind as one, mixed groups by part, arcs and circles as segments.
- The shapefiles have Layer and Class columns and, optionally, a record format's fields.

**Limits:** no `.prj` is written in metres, feet or millimetres, and text, images, symbols, plug-in objects, walls and 3D objects are left out and counted.

## Worksheets and databases

### Export Worksheet…

**File › Export › Export Worksheet…** saves one of the drawing's worksheets (the selected worksheet image's, else the first) as:

- tab-delimited text, or CSV with commas or semicolons, in UTF-8
- DIF or SYLK (in Windows-1252, as Excel reads them)
- an Excel workbook (.xlsx, plain numbers as numbers, with the worksheet's bold, alignment and merged cells).

In a workbook, DIF or SYLK file a plain number goes out as a number, read the same way Import Worksheet reads one: a code with a leading zero, such as 007, stays text, and a number loses trailing zeros (1.50 goes out as 1.5).

The worksheet is worked out again from the drawing first. It writes database rows as their objects' rows (as on a sheet), and a merged cell's text in its first cell. A plain number with more than 15 digits, such as a long account number, goes out as text, as a spreadsheet keeps only 15.

### Export Database…

**Export Database…** saves every record of one record format the drawing's objects hold, a row per object and a column per field, as tab-delimited text or CSV, with the field names first when ticked.

### Import Worksheet…

**File › Import › Import Worksheet…** (or a dropped .csv, .tsv, .dif, .slk or .xlsx) brings any of those back as a new worksheet named after the file, which opens in the worksheet editor.

- A workbook of several sheets asks which (Excel Import Options), and imports each one ticked as a worksheet of its own. A sheet the workbook hides is marked so and left unticked.
- Plain numbers become number cells with their decimals.
- A workbook keeps its bold, alignment, merged cells and column widths, its dates as text and its formulas' last calculated values (a formula saved without one is left empty, and said so). Hidden rows come in with their values, and the message says how many.
- A SYLK file keeps its bold, alignment and column widths.
- Text files are read as UTF-8, UTF-16 when they start with a byte order mark, or Windows-1252 otherwise.

Like Create Report, the worksheet copies its settings and font from one the drawing has, or Rodeo's own when it has none.

**Limits:**

- Excel 97–2004 (.xls) workbooks aren't read yet, nor is a reference to the file kept.

## Saving in other formats

**File › Save As…** writes the drawing in any format Rodeo writes, with that format's options (see [Save As…](files.md#save-as-save-a-copy-as-and-save-all)). The **Export** commands on this page each write one format. A drawing opened from a file keeps that file's format, so **Save** writes back to it (see [Open, Save and Open Recent](files.md#open-save-and-open-recent)).

## Converting files

### Convert Files…

**File › Convert Files…** opens the converter, rodeo.build/convert, in a new tab; the start hub links to it too. Drop one or more files on it, or choose them, pick the format to write, and download what comes back; with several, **Download all (.zip)** zips them. A plain `.zip` is opened as the one file it holds that Rodeo reads, under its own name; pictures and PDFs beside a drawing don't count, and a zip holding several files is refused with how many.

It reads Vectorworks, Revit projects, Archicad, Allplan, Navisworks, Maya, JT, 3ds Max, Tekla, Sweet Home 3D, Cinema 4D, Alembic, 3D Tiles, LightWave, U3D and 3D PDF, DWG, DGN, DXF, DWF, PDF, SVG, EMF, IFC, SketchUp, Rhino, glTF, OBJ, FBX, Collada, STL, PLY, 3MF, 3DS, USD, Blender, STEP, IGES, VRML, X3D, AMF, OpenSCAD, LandXML, CityGML, gbXML, HPGL, LAS and E57 files, and writes Vectorworks, PDF, SVG, DXF, EPS, EMF, PNG, IFC, SketchUp, Rhino, glTF, OBJ, FBX, Collada, STL, PLY, 3MF, 3DS, USDZ, STEP, IGES and LAS (a drawing's point clouds; PLY and glTF take them too).

The conversion runs in your browser, so the file is never uploaded. A preview shows what came in, in 3D or in plan, with its units, layers, objects, size and what was left out.

The converter's pages are in each of Rodeo's languages: rodeo.build/de/convert in German, /ja/convert in Japanese and so on, with the same for each conversion (/fr/convert/dwg-to-pdf) and each file viewer (/es/viewer/rvt). A list under each page links to it in the other languages, and **File › Convert Files…** opens the page in the interface's language.

Each file's row shows two small pictures: the file as it came in, and the converted file for the format picked. Rodeo makes the second one by reading the converted file back in, so it is also a check that the file opens: when it doesn't, the picture says so in red. Under them a line compares the two (objects and layers before and after). Click either picture to see it large in the preview, where **Original** and **Converted** switch between them, each in 3D or in plan. SVG and PNG files are shown as they are; EPS files and converted files over 300 MB get no picture.

### Reporting a converted file

Under the pictures, **Does the PDF look right?** asks about each converted file. **Looks right** says so; **Report a problem** opens a short report: tick what's wrong (objects missing, wrong place or size, wrong colours or lines and so on), say where, and send. A file that couldn't be read or converted gets **Report this file** instead. The report starts with the original file and the before and after pictures attached, and lists everything else it sends (formats, sizes, object and layer counts, the browser); untick either attachment before sending. Nothing is uploaded unless you send a report, and attached files are deleted after 90 days.

OBJ, STL, PLY and 3DS files don't say their units: choose them, and whether Y is up, on the file's row.

### Open in Rodeo

**Open in Rodeo** on a converted file opens it in the editor in a new tab, as a drawing with no file behind it: **Save** asks where it goes.

### The rodeo command

`npx @rodeo.build/cli convert model.rvt model.ifc` converts on your own computer with Node 22 or later; the output's extension picks the format. `rodeo convert "plans/*.dwg" --to pdf --out pdfs` converts many files into a folder, `rodeo info drawing.dwg` lists its layers, object counts, extent and units, and `rodeo formats` lists what it reads and writes. `--json` prints results for scripts.

**Limits:** Rodeo doesn't write DWG: write DXF, which AutoCAD opens. A DWG's or DXF's layers become classes, its dashed line types the drawing's own line types, and its transparency the objects' opacity. A PDF converts one page (`--page` chooses it on the command line). A model's pictures come in as the drawing's textures on the parts that show them, as in the editor (PNG and JPEG as they are, GIF, WebP and BMP as PNG, which the command line can't read; a picture that can't be read leaves its parts in colour, and it is counted). A format that can't hold pictures (STL, PLY, LAS, STEP, IGES and FBX) leaves them out and says how many; OBJ writes them beside the .obj. Pictures in SVG, DXF and DWG files come through from the picture files beside the drawing, found by name, cut, mirrored and turned as the editor places them; a GIF, WebP or BMP picture, or one that isn't there, comes through as its outline, and the result names the files it didn't find. A PDF, EMF or WMF page converts with its pictures as the editor places them, and its colours, dashed lines, bold and italic texts and see-through objects as they are; a picture that can't be drawn is counted in the result. A drawing converted to .vwx is built on Rodeo's blank drawing, which Vectorworks hasn't been confirmed to open. A Revit model too big for the reader's 4 GB of memory comes in with many elements as boxes (see Revit projects).
