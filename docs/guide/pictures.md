# Pictures: painting, selecting, adjusting and layers

Rodeo edits the pixels of a picture in the drawing: a photo you imported, a pasted image or a Photoshop document. The tools are in **All Tools › Bitmap** and the commands under **Modify › Bitmap**. With **View › Work Like › Photoshop** on they are laid out as Photoshop lays them out (see [Work Like Photoshop](#work-like-photoshop)).

## Pictures as layers

A picture's layers are image objects on the active design layer, stacked as the objects are stacked: the bottom image is the canvas, and every image above it is a layer. A group of images is a layer group.

- The **target** is the image the tools and commands change: the one selected image. With nothing selected, it is the top image.
- A layer's opacity, fill and blend mode (Multiply, Screen, Overlay and Photoshop's other modes) are kept with the image and drawn in the drawing, in exports and in Photoshop documents you save.
- Hiding a layer hides its image object for now, as **Hide** does; it is not saved.
- Each stroke, fill, adjustment or filter is one undo step.

Opening a PNG, JPEG, WebP or Photoshop file on its own makes a drawing of it that fills the window, as an image editor opens a picture.

## Painting and retouching

The **Paint** tool (**All Tools › Bitmap**) paints on the target. Its modes are Photoshop's painting and retouching tools; its settings (size, hardness, opacity, flow, blend mode and the tool's own) sit in the Tool bar.

- **Brush**, **Pencil**, **Color Replacement** and **Mixer Brush** paint with the foreground colour. **[** and **]** make the tip smaller and bigger, **{** and **}** softer and harder, and the digit keys set the opacity (1 is 10%, 0 is 100%).
- **Eraser**, **Background Eraser** and **Magic Eraser** make pixels clear: the Background Eraser those near the colour under the tip's centre, the Magic Eraser every pixel like the one clicked.
- **Paint Bucket** fills the pixels like the one clicked (Tolerance, Contiguous); **Gradient** drags a Linear, Radial, Angle, Reflected or Diamond gradient.
- **Spot Healing Brush** and **Remove** paint over a flaw and fill it from around it; **Healing Brush** and **Clone Stamp** copy from a point you Alt-click, the Healing Brush blending it into what is there; **Patch** moves a shape you draw over a source; **Red Eye** clicks a red pupil dark.
- **Pattern Stamp** paints a pattern; **History Brush** and **Art History Brush** paint back the picture as it was when the tool was picked.
- **Blur**, **Sharpen** and **Smudge** soften, sharpen or drag the pixels; **Dodge** and **Burn** lighten and darken shadows, midtones or highlights; **Sponge** takes colour out or puts it in.
- **Eyedropper** picks the foreground colour from the picture (Alt: the background colour).

The foreground and background colours are the squares at the foot of the Photoshop look's toolbox: **D** puts back black and white, **X** swaps them, and a click on a square picks a colour.

**Limits:** brushes are round, with no brush presets, textures or pressure. The Spot Healing Brush can streak along hard edges, and the Healing Brush and Patch are slow on very big pictures.

## Selecting pixels

The **Pixel Selection** tool (**All Tools › Bitmap**) selects part of the target, shown with marching ants. Every command and tool then changes only the selected pixels.

- **Rectangular** and **Elliptical Marquee** (Normal, Fixed Ratio, Fixed Size), **Single Row** and **Single Column Marquee**.
- **Lasso** (drag a shape), **Polygonal Lasso** (click corners, double-click to finish) and **Magnetic Lasso**, which follows edges as you move.
- **Object Selection** (drag a box or lasso round an object), **Quick Selection** (paint over an area and it grows to its edges), **Magic Wand** (click a colour: Tolerance, Contiguous, Sample All Layers) and **Selection Brush**.
- New Selection, Add to Selection, Subtract from Selection and Intersect with Selection; Shift adds and Alt subtracts as you start. Feather softens the edge.

**Modify › Bitmap › Pixel Selection** has All, Deselect, Reselect, Inverse, Subject (the main thing in the picture), Color Range…, Modify (Border, Smooth, Expand, Contract, Feather), Grow, Similar, and Save Selection… and Load Selection…, which keep selections by name in the drawing for this visit. **Fill…**, **Stroke…** and **Clear** under **Modify › Bitmap** fill, outline or clear the selection (Fill's Content-Aware fills it from around it).

With pixels selected in the Photoshop look, ⌘C and ⌘X copy or cut them and ⌘V pastes them as a new layer in the same place; with no pixels selected they copy and paste objects as usual.

**Limits:** Subject finds the main thing by its colour and contrast with the edges, so a dark subject near a dark border can be missed. Color Range approximates Photoshop's.

## Adjustments

**Modify › Bitmap › Adjustments** changes the target's colours: Brightness/Contrast, Levels, Curves, Exposure, Vibrance, Hue/Saturation, Color Balance, Black & White, Photo Filter, Channel Mixer, Invert, Posterize, Threshold, Gradient Map, Selective Color, Shadows/Highlights, Desaturate, Replace Color and Equalize. Each dialog shows the change on the picture as you move its sliders (turn off **Preview** to compare) and remembers its settings. **Auto Tone**, **Auto Contrast** and **Auto Color** stretch the tones and colours in one step. **Mode** turns the picture to Bitmap (black and white, with a pattern or dither), Grayscale or Indexed Color (fewer colours).

**Limits:** the results are close to Photoshop's, not the same to the pixel. Pictures stay 8-bit RGB: Grayscale and Indexed Color change the colours, not how they are stored.

## Filters

**Modify › Bitmap › Filter** has Photoshop's filters, each changing the target inside the pixel selection:

- **Blur:** Average, Blur, Blur More, Box Blur, Gaussian Blur, Motion Blur, Radial Blur, Smart Blur and Surface Blur.
- **Distort:** Pinch, Polar Coordinates, Ripple, Spherize, Twirl, Wave and ZigZag.
- **Noise:** Add Noise, Despeckle, Dust & Scratches, Median and Reduce Noise.
- **Pixelate:** Color Halftone, Crystallize, Facet, Fragment, Mezzotint, Mosaic and Pointillize.
- **Render:** Clouds and Difference Clouds (from the foreground and background colours), Fibers and Lens Flare.
- **Sharpen:** Sharpen, Sharpen Edges, Sharpen More, Smart Sharpen and Unsharp Mask.
- **Stylize:** Diffuse, Emboss, Find Edges, Oil Paint, Solarize, Tiles, Trace Contour and Wind.
- **Other:** Custom (your own 5 × 5 kernel), High Pass, Maximum, Minimum, Offset and HSB/HSL.

A filter with settings shows them in a dialog with a live preview. **Last Filter** (⌘⌥F in the Photoshop look) runs the last filter again with the same settings.

**Limits:** Oil Paint, Smart Sharpen's Remove choices, Smart Blur's edge modes, Mezzotint, Wind, Trace Contour, Lens Flare, Tiles, ZigZag and Fibers look like Photoshop's but are not the same to the pixel. Clouds differ on every run, as Photoshop's do. A large Median radius is slow on big pictures.

## Image size, canvas and cropping

The canvas is the bottom picture on the layer: its size in pixels is the document's size, and its size on the page sets the resolution.

- **Image Size…** changes the pixel size (in pixels or per cent, with Constrain Proportions) and the resolution. With **Resample** on, every picture on the layer is resampled (Automatic, Preserve Details, Bicubic Smoother, Bicubic Sharper, Bicubic, Nearest Neighbor or Bilinear) and keeps its size on the page; with it off, only the resolution changes.
- **Canvas Size…** grows or cuts the canvas round an anchor (the 3 × 3 buttons), as a new size or **Relative** to the old one, filling new space with the background or foreground colour, white, black, grey or clear pixels. The other pictures keep their pixels.
- **Image Rotation** turns every picture on the layer 180°, 90° Clockwise or Counter Clockwise, or by any angle (**Arbitrary…**, which grows the canvas to hold it), and **Flip Canvas Horizontal** and **Vertical** mirror it.
- **Crop** cuts the canvas to the pixel selection; **Trim…** cuts away clear pixels or the colour of a corner pixel from the chosen sides; **Reveal All** grows the canvas to hold every picture on the layer.

The **Crop Image** tool (**All Tools › Bitmap**; C in the Photoshop look) puts a box with eight handles over the canvas: drag a handle or the box, or drag outside it for a new one, then press Enter (or double-click inside) to crop, or Escape to stop. Its settings choose a ratio (Original Ratio, 1 : 1, 4 : 5, 5 : 7, 2 : 3, 16 : 9, and ⇄ to swap it), the Rule of Thirds or Grid overlay, and **Delete Cropped Pixels** (off: only the canvas is cut and the other pictures keep their pixels).

## Layer commands

Under **Modify › Bitmap**:

- **New Pixel Layer** adds a clear picture the canvas's size just above the target (it needs a picture to take the size from).
- **Layer via Copy** and **Layer via Cut** put the selected pixels (all of them with no selection) on a new layer above; Cut also clears them from the target.
- **Merge Down** draws the target onto the picture under it with its opacity and blend mode; **Merge Visible** merges every shown picture into the bottom one; **Flatten Image** makes one Background of everything shown, on white, and deletes the hidden ones.
- **Rasterize** turns the selected drawn objects into a picture in their place.
- **Layer Properties…** sets a layer's name, opacity, fill and blend mode.

**Limits:** Merge Down bakes the lower layer's opacity into its pixels and gives the result Normal blending. Flatten puts the Background at the bottom of the layer, under any drawn objects.

## Agents and pictures

The agents can paint too. Ask in the Agents panel: "put a figure on the canvas and draw a Victorian bodice on her", "fill the skirt deep red", "soften the shading", "make the background warmer".

For costumes, an agent can place a figure: an adult's outline in everyday proportions, from the front, the back or the side, standing or mid-stride, a woman or a man, with dashed centre, bust, waist and hip lines. It goes on its own locked layer named Figure, with a clear layer above it; on a drawing with no picture yet, a white canvas 2400 × 3600 pixels comes first. The agent reads where the figure's shoulders, bust, waist, hips, knees and ankles fall and paints the clothes to fit on the layer above.

Besides figures, an agent paints strokes with the brush, pencil, eraser, smudge, dodge, burn and the other painting tools, selects pixels (rectangles, ellipses, outlines, the Magic Wand, the subject), fills and clears selections, adds, names, hides, locks and reorders layers, sets their opacity and blend mode, and runs adjustments and filters with their settings filled in. It looks at the picture before and after each change, and can zoom in on part of it. Each change is one undo step with its name, as if you had made it.

An agent can also cut things out of photos and put them on other pictures. Ask: "put her head and hat on the mannequin head". It selects the object under a point it picks (a hat, a head, a mannequin), or the parts of a person (hair, face, skin, clothes, and accessories such as hats and glasses), copies the selection to a new layer, then moves, scales, rotates, flips or fits that layer onto the place it should go, and blends its colour and edges. The cut-out runs in your browser: the pictures are not sent anywhere for it. The first cut-out in a session loads its model (about 22 MB) first.

**Limits:** commands that open a dialog of their own (Image Size, Canvas Size and the like) need you to fill them in; an agent resizes a layer with its own transform instead. A cut-out is a pixel selection copied to a layer, not a layer mask: what is left out is not kept on the copy. Cut-outs of busy photos may need touching up. An agent paints in the drawing in front.

## Layers, Color and the other palettes

The Photoshop look's **Layers** panel lists the pictures and other objects on the active layer, top first: an eye to show or hide each, a thumbnail, and its name (double-click to rename). Click to select, Shift or ⌘ to add; drag a row up or down to move the layer, as one undo step. A group shows as a folder with a triangle to open it. Above the list, **Kind** filters the rows (All, Pixel, Group, Other), the blend mode, **Opacity** and **Fill** change the selected layers (drag a label to scrub), and **Lock** locks them. The buttons at the foot run an adjustment, group the selection, add a layer and delete. An unnamed picture shows as Background at the bottom and Layer above it.

The other palettes, also in **Window › Palettes**:

- **Color:** the foreground and background squares, a hue bar and a saturation and brightness square, and RGB and hex boxes; Alt sets the background colour.
- **Swatches:** greys and rows of hues; click for the foreground, Alt-click for the background. Colours you used lately are on top.
- **History:** every undo step of the drawing by the name of what made it (Brush Tool, Levels, Paste), with the file as opened at the top; click a step to go back or forward to it.
- **Channels:** RGB, Red, Green and Blue with thumbnails of the target, then the saved selections: click one to load it.
- **Histogram:** the target's levels, for RGB, each channel or luminosity.
- **Adjustments:** a button for each adjustment.

**Limits:** the adjustment buttons change the picture, as the menu does; there are no adjustment layers that stay editable. Locks are kept while the drawing is open, not saved in it.

## Photoshop documents

**File › Open** and **File › Import** take Photoshop documents (.psd) and large documents (.psb). Each layer comes in as an image object in its place, with its name, opacity, fill, blend mode and visibility; layer groups come in as groups; masks and vector masks are applied to their layers. Shape layers come in as polygons with their fill colour and stroke, and solid and gradient fill layers as filled rectangles (cut to their vector mask). A document with no layers comes in as one picture. Adjustment and pattern layers are left out, and layer effects (shadows, strokes, glows) aren't drawn; the import says how many layers had either.

**File › Export › Export Photoshop (PSD)…** saves the active design layer's images as a Photoshop document: each image a layer, with its name, opacity, fill, blend mode and visibility, and groups as layer groups. **Large Document Format (PSB)** writes a .psb.

**Limits:** adjustment and pattern layers, group masks, smart objects' contents beyond their picture, layer effects, clipping masks and text that can still be edited come in as pixels or are left out; dashed shape strokes come in solid; two layers with one name get " 2" after the second. Exported files have not been checked in Photoshop itself.

## Work Like Photoshop

**View › Work Like › Photoshop** lays Rodeo out as Photoshop's Essentials workspace in its dark theme: its menus (File, Edit, Image, Layer, Type, Select, Filter, View, Plugins, Window and Help), the options bar under them, the toolbar down the left (see below), the foreground and background squares, Color and Swatches, Properties and Adjustments, and Layers and Channels on the right, the picture on a dark grey pasteboard, and the zoom and document size at the foot.

The tab shows the document as Photoshop titles it: its name, the zoom, the target layer and RGB/8 (Quick Mask/8 while Quick Mask is on). Its other keys are Photoshop's: D and X for the colours; ⌘J Layer via Copy, ⌘E Merge Down, ⌘G Group, ⌘L Levels, ⌘M Curves, ⌘U Hue/Saturation, ⌘B Color Balance, ⌘I Invert, ⌘A and ⌘D to select all and deselect, ⌘⌥I Image Size, ⌘⌥C Canvas Size, ⌘⌥F the last filter again, ⌘0 and ⌘1 to fit and show actual pixels, F8 the Info panel, Tab to hide and show every panel and ⇧Tab the panels on the right. Escape cancels what a tool is doing and keeps the tool, as in Photoshop, instead of going back to Select.

**File › New** (and New drawing on the start screen) starts a document as Photoshop's default one: a white Background picture 2100 × 1500 pixels (7 × 5 inches at 300 ppi), shown whole. **Image › Canvas Size…** and **Image › Image Size…** change it. A drawing opened, imported or started from a template has no canvas added.

### The toolbar

The toolbar has Photoshop's tools in Photoshop's order, one column of them; the **»** at its top makes it two columns and **«** one again. A button with a small triangle holds a group of tools and shows the one last picked from it: hold the button down, or right-click it, and the rest of the group drops out beside it with their keys. A tool's key picks the one its button shows, and Shift with the key goes round the others of that group with the same key (⇧M, ⇧L, ⇧C, ⇧I…). Picking a tool any other way, from a menu or another look, makes its button show it too.

| Button | Tools behind it | Key |
|---|---|---|
| Move | Move, Artboard | V |
| Marquee | Rectangular, Elliptical, Single Row, Single Column | M |
| Lasso | Lasso, Polygonal Lasso, Magnetic Lasso | L |
| Object Selection | Object Selection, Quick Selection, Magic Wand | W |
| Crop | Crop, Perspective Crop, Slice, Slice Select | C |
| Frame | Frame | K |
| Eyedropper | Eyedropper, 3D Material Eyedropper, Color Sampler, Ruler, Note, Count | I |
| Spot Healing Brush | Spot Healing Brush, Remove, Healing Brush, Patch, Content-Aware Move, Red Eye | J |
| Brush | Brush, Pencil, Color Replacement, Mixer Brush | B |
| Clone Stamp | Clone Stamp, Pattern Stamp | S |
| History Brush | History Brush, Art History Brush | Y |
| Eraser | Eraser, Background Eraser, Magic Eraser | E |
| Gradient | Gradient, Paint Bucket, 3D Material Drop | G |
| Blur | Blur, Sharpen, Smudge | — |
| Dodge | Dodge, Burn, Sponge | O |
| Pen | Pen, Freeform Pen, Curvature Pen, Add Anchor Point, Delete Anchor Point, Convert Point | P |
| Type | Horizontal Type, Vertical Type, Vertical Type Mask, Horizontal Type Mask | T |
| Path Selection | Path Selection, Direct Selection | A |
| Rectangle | Rectangle, Ellipse, Triangle, Polygon, Line, Custom Shape | U |
| Hand | Hand, Rotate View | H, R |
| Zoom | Zoom | Z |

Under the tools are the foreground and background colours, **Edit in Quick Mask Mode** (Q) and **Screen Mode** (F), and the **…** that opens **Customize Toolbar**.

- **Quick Mask** (Q) shows the selection as a red tint over what isn't selected. Paint with black to take pixels out of the selection, white to put them back and grey for partly selected, with any painting tool or filter; Q again turns the tint back into the selection.
- **Screen Mode** (F, or hold the button for the list): Standard Screen Mode, Full Screen Mode With Menu Bar (no title bar, tabs or status bar) and Full Screen Mode (only the picture; Esc comes back). **Tab** hides the toolbar, options bar and panels, and **⇧Tab** only the panels on the right.
- **Customize Toolbar** (the **…**, or Edit › Toolbar…): drag a tool to another place or group, or into **Extra Tools** to take it off the toolbar; extra tools are under the **…**. **Restore Defaults** puts Photoshop's toolbar back, **Clear Tools** moves every tool to Extra Tools, and **Save Preset…** and **Load Preset…** keep a layout in a file. The layout is kept in this browser.

### The tools Photoshop adds

- **Artboard** (under Move) drags out a board: a group holding a white picture, named Artboard 1, 2… The **+** beside a selected board adds another next to it; drag a board's name to move it with everything on it. The options bar has Photoshop's size presets, W and H, Make Portrait, Make Landscape and Add New Artboard.
- **Perspective Crop** (under Crop): drag a box or click four corners, drag the corners onto something that should be square (a sign, a painting, a page), and press Enter. The picture is straightened and cropped to it. The options bar sets the result's W, H and Resolution, or **Front Image** takes them from the picture.
- **Slice** and **Slice Select** (under Crop) cut the picture into numbered pieces for the web, as Photoshop shows them: your slices in blue, the auto slices that fill the rest in grey. Slice Select moves, resizes and deletes slices; double-click one for **Slice Options** (name, URL, target, alt tag, position and size); **Divide…** splits one into equal pieces and **Slices From Guides** cuts along the drawing's guides. **Modify › Bitmap › Export Slices…** (File › Export Slices… in this look) saves each slice as a PNG in one zip, your slices only or every one.
- **Frame** (K) drags a rectangular or elliptical frame, shown crossed while it is empty. Double-click an empty frame to put a picture in it; a picture selected as you draw goes into the frame, cut to its shape.
- **Color Sampler** (under Eyedropper) puts up to ten numbered sample points on the picture; the **Info** panel (F8, or Window › Info) lists each one's colour, with the colour, position and selection size under the pointer. Drag a sampler to move it, Alt-click or drag it off the picture to delete it. Sample Size averages 3 × 3 to 101 × 101 pixels.
- **Note** (under Eyedropper) pins a note to the picture: click to place it and type in the **Notes** panel, which steps through them. Each note keeps its author and colour.
- **Count** (under Eyedropper) numbers what you click (trees, seats, cells): each count group has its own colour and numbering, and the options bar shows the total. Alt-click a number to take it out; the rest renumber.
- **Content-Aware Move** (under Spot Healing Brush): draw round something, then drag it. It moves to where you let go and the place it left is filled from around it. **Mode: Extend** copies it instead of moving it.
- **3D Material Eyedropper** (under Eyedropper) picks up the material of an object you click in 3D, and **3D Material Drop** (under Gradient) puts it on another, as one undo step.
- **Vertical Type** (under Type) types down the page, a column for each line, right to left. Click it again to edit it.
- **Horizontal** and **Vertical Type Mask** (under Type) type the outline of a selection: the picture is tinted red as you type, and Esc or ⌘Enter makes the letters the selection, to fill, cut or adjust.
- **Custom Shape** (under Rectangle) draws a shape from Photoshop-style sets (arrows, banners, speech bubbles, hearts, stars, nature…): drag to draw it, Shift to keep its proportions.

Samplers, notes, counts and slices are kept with the drawing, on the picture they were made on.

**Limits:** Content-Aware Move has no Transform On Drop and fills the place it left with Rodeo's content-aware fill rather than Photoshop's. The anti-aliasing choices of the type tools all give the same soft edge except None. Samplers, notes and counts live on the bottom picture of the active layer, so they hide while another layer is active. Export Slices takes the active design layer's pictures; slices and artboards are not moved when the canvas is cropped or resized. Smart objects, layer styles and the 3D and video features have no counterpart, so the look leaves them out.
