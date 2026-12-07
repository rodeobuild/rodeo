# SVG (.svg)

Scalable Vector Graphics: an XML picture format, with shapes, paths, text and pictures written as elements and attributes. Rodeo reads and writes SVG. Export SVG (and the converter) draws the chosen layers as one standalone `<svg>` document: each layer an Inkscape layer group, each class a `<g data-class>`, with fills, strokes, text, pictures, clips, drop shadows and gradients. File › Import › Import SVG…, File › Open and a drop read it with `web/src/import/svg.ts` (`parseSvg`, which returns the DXF drawing that DXF and DGN also return), through the DGN path in `web/src/app/dxfImport.ts` (`readBinary`), and the converter reads it through `web/src/convert/read.ts` (`cad`). A `.svgz` is unpacked first (`web/src/import/gzip.ts`). The format is W3C's: SVG 1.1 (2003, Second Edition 2011) and SVG 2 (a draft, 2018). Rodeo's output is SVG 1.1 structure with the SVG 2 `href` spelling on pictures, and the SVG 1.1 `xlink:href` beside it.

| | |
|---|---|
| Kind | page |
| Extensions | `.svg`, `.svgz` (gzipped; read only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#svg-svg) has the rows for SVG 1.1 and SVG 2 |
| Byte notes | none in FORMAT.md. The spec is the W3C SVG 1.1 Second Edition and the SVG 2 draft, both free to read |
| Rodeo code | read: `web/src/import/svg.ts` (`parseSvg`, `parseSvgReport`, `expandEntities`, `parseTransform`, `parsePath`, `arcCenter`, `parseColor`, `parseSheet`, `viewBoxMatrix`, `Reader.image`); pictures: `web/src/import/svgImage.ts` (`dataUrlBytes`, `hrefFileName`, `pictureSize`, `sniffMime`); write: `web/src/export/svg.ts` (`exportSvg`, `exportSvgParts`, `renderLayer`, `lookOf`, `gradientPaint`, `shapeSvg`, `arcSvg`, `textSvg`, `familyOf`, `imageSvg`, `clipDefs`, `shadowFilter`, `dashedSvg`, `markersSvg`); `web/src/convert/write.ts` (the svg case); routing: `web/src/app/dxfImport.ts` (`readBinary`, `isSvgName`, `importDgnFile` with kind `"SVG"`), `web/src/app/fileio.ts` (`pickSvg`, `SVG_TYPES`), `web/src/app/app.ts` (Open and drops of `.svg`/`.svgz` go to `openDwg`, `importSvg`), `web/src/app/menubar.ts` (Import SVG…), `web/src/convert/read.ts` (`cad`, id `svg`) |
| Checks | `web/src/import/svg.check.ts` (read: hand-worked arcs, transforms, units, cascade, layers, text, pictures placed by hand, DOCTYPE entities, `cap`/`ch`/`ic`, gradient fills laid as Rodeo gradients (bounding box, user space with percent and `gradientTransform`, `href` for stops and layout, radial, focal point noted, spread noted, zero length, stop opacity, a stroke's middle stop), and a round trip through the writer; `SVG_SAMPLES` walks files: the 46 radial and 6 linear resvg gradient files read, every fill laid or noted); `web/src/import/svgImage.check.ts` (picture headers and data URLs, built in the check); `web/src/export/svgFill.check.ts` (fill and opacity output); `web/src/export/svgWriter.check.ts` (the root's size and xlink namespace, gradients and their layout, a picture both ways, the font name, the writer's whole element and attribute list, and a round trip); `web/src/export/parts.check.ts` (the parts the export is built from). Viewer check, by hand: `rsvg-convert` draws the writer's linear gradient red to blue across its rect, and a picture written with `xlink:href` alone and with `href` alone the same. A reader check against `rsvg-convert` (picture-only renders of 10 resvg image files): the placed corners of the 7 PNG and GIF files agree with the rendered picture to 0 user units (a rotated one to 0.43 units, its anti-aliased edge); the 3 JPEG files are not compared (this rsvg draws no JPEG) |
| References | W3C SVG 1.1 (Second Edition) and SVG 2 drafts. The open-source survey in the scratchpad lists no SVG reader or writer entry, so the references here are the specs and the resvg test suite (MIT), whose reference renders are the expected output |
| Test files | 110 files from resvg's test suite (MIT; shapes, structure, painting, text, paint servers) in `version-samples/svg/resvg/`, and 92 more from resvg's `paint-servers/radialGradient` (46 SVG and their 46 reference PNG renders) in `version-samples/svg/resvg/paint-servers_radialGradient/`; 112 files from resvg's `structure/image` (56 SVG and their 56 reference PNG renders) and 10 shared resources (the pictures the external references name) in `version-samples/svg/resvg-image/`; rows in `version-samples/svg/SOURCES.tsv` (324 rows); `docs/learn/files/shapes-export.svg` (Rodeo's own export, for the tutorials). The logo and icon SVGs in `brand/` and `web/public/` are Rodeo's own art, not outside files |
| Last swept | 2026-12-06 against `aab7f9d2` |

## Versions

The writer puts no version attribute on the root. A file is SVG 1.1 by its structure (the SVG namespace, `viewBox`, no SVG 2 features), and the SVG 2 spelling appears only on pictures, beside the 1.1 one. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#svg-svg).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| SVG 1.1 (2003, Second Edition 2011) | root `svg` with `xmlns="http://www.w3.org/2000/svg"` and `viewBox`; no `version` attribute | the element set Rodeo writes: `g`, `path`, `ellipse`, `text`, `tspan`, `image`, `clipPath`, `filter`, `linearGradient`, `radialGradient`, `stop` | 🟡 written (VERSIONS.md ticks export); 🟡 read (the writer's set plus the rest of 1.1's shapes, `use`, `symbol`, `switch`, `style` sheets, pictures and entities; 110 resvg shape and text files and 56 resvg image files parse, and the picture placement agrees with `rsvg-convert` on 7 of the PNG and GIF ones, not compared in the app yet) |
| SVG 2 (draft, 2018) | `href` without `xlink:` on `image`, `use` and gradients | the picture reference form Rodeo writes (beside `xlink:href`, so SVG 1.1-only viewers also show the picture) | 🟡 read: `href` on `use`, `image` and paint servers; mesh gradients, `paint-order`, `mix-blend-mode`, `transform-origin` and CSS units are not read (no file in the suite uses the last two); `cap`, `ch` and `ic` are read as approximations |

## Ledger

Every part of the SVG Rodeo writes, from the root down. Names are the SVG 1.1 names unless marked.

### Root element and document

Code: `web/src/export/svg.ts` (`exportSvg`, `exportSvgParts`, `viewBox`)

- [ ] 🟡 **XML declaration and `svg` root** (`xmlns`, `xmlns:inkscape`, `xmlns:xlink`, `width`, `height` in mm, `viewBox`, `fill="none"`) — SVG 1.1 — Rodeo: writes — `viewBox` is the union of the layers' boxes with a 2 % margin, y flipped, in world millimetres; `width` and `height` are the viewBox's size in mm, so a viewer or a print dialog sees the page's size
- [ ] 🟡 **Parts of one export** (`exportSvgParts`) — SVG 1.1 — Rodeo: writes — the same drawing split into several documents' worth of pieces of a few MB each, joined in order; clips and gradients are written after the layers
- [ ] ⬜ **`title`, `desc` and `metadata`** — SVG 1.1 — Rodeo: — — not written; the layer labels carry the names
- [ ] 🟡 **Inkscape layer attributes** (`inkscape:groupmode="layer"`, `inkscape:label`, on the `inkscape` namespace) — Inkscape extension — Rodeo: writes — each layer is a layer group with its name and the drawing's title in brackets when it has one

### Groups and classes

Code: `web/src/export/svg.ts` (`renderLayer`, the `data-class` groups, `GRAYED_OPACITY`)

- [ ] 🟡 **Layer group** (`g id` from the layer name, made unique) — SVG 1.1 — Rodeo: writes — one per exported layer, in the order given
- [ ] 🟡 **Class group** (`g data-class`) — SVG 1.1 (`data-*` attribute) — Rodeo: writes — one per class with its name; objects of hidden classes are skipped; grayed classes are drawn at 30 % opacity (`opacity`)
- [ ] 🟡 **Viewport crop** (`clip-path` on a group) — SVG 1.1 — Rodeo: writes — objects inside a viewport are cropped to its box; a plan viewport's design layers are carried onto the sheet
- [ ] ⬜ **`use` and `symbol` (instancing)** — SVG 1.1 — Rodeo: — — not written; symbol instances are drawn out in full

### Lines and outlines

Code: `web/src/export/svg.ts` (`shapeSvg`, `pathData`, `visiblePathData`, `strokeOf`, `fillOf`)

- [ ] 🟡 **`path` outlines** (`d` with `M`, `L`, `Z`) — SVG 1.1 — Rodeo: writes — polylines and closed outlines; hidden line segments are left out by `visiblePathData`
- [ ] 🟡 **Arcs and circles as sampled paths** (`arcSvg`, `arcSamples`, 64 samples) — SVG 1.1 — Rodeo: writes — arcs and ellipses are polylines of 64 samples, not `A` or `C` curves; full ellipses use `ellipse` with its radii
- [ ] 🟡 **`stroke`, `stroke-width`, `stroke-opacity`** (`strokeOf`) — SVG 1.1 — Rodeo: writes — pen colour and width in drawing units, as thick as the weight on paper, matching Export PDF; a pen with less than full opacity gets `stroke-opacity`
- [ ] 🟡 **Dashed lines as geometry** (`dashPattern`, `dashPolyline`, `dashedSvg`) — Rodeo's own — Rodeo: writes — dashes are written as separate short paths, not `stroke-dasharray`, so the dash length is in document units
- [ ] 🟡 **Line markers as paths** (`markersSvg`) — Rodeo's own — Rodeo: writes — end and tick marks written as small filled paths of the paper size; there are no `marker` elements
- [ ] ⬜ **`stroke-linecap`, `stroke-linejoin`, `stroke-miterlimit`** — SVG 1.1 — Rodeo: — — not written; the default butt caps and miter joins apply. Blocked: the pen has no cap or join field in the model (`Attributes` in `core/types.ts` and the record notes in `core/attrs.ts` name none), so there is nothing to write until the record bytes that hold them are decoded (see Open questions)

### Fills

Code: `web/src/export/svg.ts` (`fillOf`, `shapeFill`, `hatchGrounds`, `lookOf`, `gradientPaint`)

- [ ] 🟡 **Solid fills** (`fill`, `fill-opacity`, `stroke="none"`) — SVG 1.1 — Rodeo: writes — the canvas's fill colour; `fill-rule="evenodd"` only when the shape has holes
- [ ] 🟡 **Hatch fills as ground plus lines** (`hatchGrounds`) — SVG 1.1 — Rodeo: writes — the hatch's ground colour as a fill with its lines drawn over; no `pattern` element
- [ ] 🟡 **Bitmap pattern fills as a mix of the two colours** — SVG 1.1 — Rodeo: writes — a solid colour mixed from the pattern's two colours; the pattern itself is not drawn
- [ ] 🟡 **Gradients** (`linearGradient`, `radialGradient`, `stop`) — SVG 1.1 — Rodeo: writes — a gradient fill with its layout (origin and u end, in mm, y down; a radial one centred on the origin, reaching u) and its stops in order, with their colours and opacity; one element per resource and layout, in the defs. Drawn only when the object has a fill mapping and its gradient has length and stops; otherwise the flat colour is used; a viewport's objects keep the flat colour. Not written: the midpoint of each blend (SVG has none) and the v axis of a radial gradient. Checked: `rsvg-convert` draws a linear gradient from its origin colour to its end colour (sampled red to blue across the rect, purple at the middle); the radial one is not yet looked at in a viewer
- [ ] ⬜ **`pattern` element** — SVG 1.1 — Rodeo: — — not written

### Text

Code: `web/src/export/svg.ts` (`textSvg`, `familyOf`, `FONT_FAMILY`)

- [ ] 🟡 **`text` at a point** (`x`, `y`, `font-size`, `font-family`, `text-anchor`, `fill`, `stroke="none"`) — SVG 1.1 — Rodeo: writes — one `text` per run at its baseline, with a rotation when the text is turned; the family is `Arial, Helvetica, sans-serif`
- [ ] 🟡 **Multi-line text as `tspan`** (`x`, `y` per line) — SVG 1.1 — Rodeo: writes — the lines of a text object, each as a `tspan`; the size is the box height over the number of lines times 0.8
- [ ] 🟡 **Text font names** — SVG 1.1 — Rodeo: writes — a text with a font of the drawing names it first, `'Font', Arial, Helvetica, sans-serif` (both the baseline and the `tspan` paths); a text with no font keeps the fixed family. Checked: the name is written (`svgWriter.check.ts`). Not yet: the glyph widths in a viewer against the drawing's font, so the layout is not measured
- [ ] ⬜ **`textPath`, `tref`, `altGlyph`, `glyphRef`** — SVG 1.1 — Rodeo: — — not written; text on a path is drawn flat

### Pictures

Code: `web/src/export/svg.ts` (`imageSvg`, `sniffMime`, `toBase64`)

- [x] ✅ **`image` with `href` and `xlink:href`** (`x`, `y`, `width`, `height`, `preserveAspectRatio="none"`) — SVG 2 and SVG 1.1 — Rodeo: writes — the picture's bytes base64-encoded in the file, once in `href` and once in `xlink:href`, so an SVG 1.1-only viewer shows the picture too; the MIME type is sniffed from the bytes; `preserveAspectRatio="none"` stretches the picture to its box. Checked: `rsvg-convert` draws the picture from `xlink:href` alone and from both spellings, with the same pixels (the SVG 1.1 form works without the SVG 2 one). Cost: the data is in the file twice (a large picture doubles)
- [ ] ⬜ **Pictures the sniffer does not know** — SVG 1.1 — Rodeo: — — the MIME type falls back to `image/png` when the bytes are not PNG, JPEG, GIF or WebP-like; not checked in a viewer

### Clipping

Code: `web/src/export/svg.ts` (`cropped`, `clipDefs`)

- [ ] 🟡 **`clipPath` with a `rect` or `polygon`, referenced by `clip-path="url(#…)"`** — SVG 1.1 — Rodeo: writes — a cropped object or viewport gets a clip in `defs`; the clip is a rectangle for a box and a polygon otherwise
- [ ] ⬜ **`mask` element** — SVG 1.1 — Rodeo: — — not written

### Drop shadows

Code: `web/src/export/svg.ts` (`shadowed`, `shadowFilter`)

- [ ] 🟡 **`filter` with `feGaussianBlur`, `feOffset`, `feFlood`, `feComposite`, `feMerge`** — SVG 1.1 — Rodeo: writes — a blurred copy of the outlines and text, offset and flooded with the shadow colour, merged under the object; `filterUnits="userSpaceOnUse"`
- [ ] ⬜ **Other filter primitives** (colour matrix, lighting, displacement, morphology) — SVG 1.1 — Rodeo: — — not written

### Reading

Code: `web/src/import/svg.ts` (`parseSvg`, `parseSvgReport`, `expandEntities`, `Reader.image`); `web/src/import/svgImage.ts`; placed by `web/src/app/dxfImport.ts` (`readBinary`, `placeDrawing`) and read by the converter in `web/src/convert/read.ts` (`cad`). All 110 resvg shape and text files read through the converter with objects (2026-12-06); Rodeo's own `shapes-export.svg`, a gzipped resvg file and `painting_stroke-linejoin/arcs.svg` opened in the dev server (Playwright) and drew

- [ ] 🟡 **Root, viewBox and size** (`width`, `height` with mm, cm, in, pt, pc, px, em, ex, cap, ch, ic and %, `viewBox`, `preserveAspectRatio`) — SVG 1.1 — Rodeo: reads — user units from the viewBox, scaled to mm (`mmPerUnit`); `none` stretches; any other value scales uniformly and ignores the alignment; the y axis is flipped about the viewBox so the drawing is upright. `cap`, `ch` and `ic` are read as 0.72, 0.5 and 1 em of the 16 px initial font (approximations: no font is measured; `resvg`'s `cap-values`, `ch-values` and `ic-values` files now draw)
- [ ] 🟡 **Not-SVG refusal** (a root that is not `svg`, or text that is not XML) — SVG 1.1 — Rodeo: reads — refused with an Error that names what it is; checked with `<html>` and broken text
- [ ] 🟡 **Shapes** (`rect` with `rx`/`ry`, `circle`, `ellipse`, `line`, `polyline`, `polygon`) — SVG 1.1 — Rodeo: reads — a fill as a `fill` entity of its rings; an outline as a `polyline` or an `arc` (a circle, or one arc, under a transform that keeps circles); a rounded rect is flattened
- [ ] 🟡 **`path` commands** (`M L H V C S Q T A Z`, absolute and relative, arcs in centre form, compact flags) — SVG 1.1 — Rodeo: reads — a path reads up to its first error; checked by hand (arc centres and sweeps) and by a relative path equal to its absolute form
- [ ] 🟡 **Groups, `svg` nested, `symbol` and `use`** (`href` and `xlink:href`, `x`, `y`, `width`, `height`) — SVG 1.1 — Rodeo: reads — `defs` and `symbol` are not drawn unless a `use` draws them; a use that uses itself is counted (`use (cycle)`)
- [ ] 🟡 **`switch`** (the first child with no required extension and English or no `systemLanguage`) — SVG 1.1 — Rodeo: reads — `requiredFeatures` is taken as applying
- [ ] 🟡 **`transform` lists** (`matrix`, `translate`, `scale`, `rotate` with a centre, `skewX`, `skewY`, nested) — SVG 1.1 — Rodeo: reads — checked by hand (translate then scale, rotate(90 5 5), skewX(45), matrix)
- [ ] 🟡 **Text** (`text`, `tspan` with `x`, `y`, `dx`, `dy`, `rotate`, `text-anchor`, `font-size`) — SVG 1.1 — Rodeo: reads — one `text` per run; the cap height is 0.72 of `font-size`, as in the DXF path; a run with no `x` is placed where the last run ended (not measured); `textPath` is drawn flat at its start (noted); text width and font are not measured
- [ ] 🟡 **Presentation attributes, `style` attribute, and `<style>` sheets** — SVG 1.1 — Rodeo: reads — cascade: attribute, then sheet by specificity and order, then `style`; colours: names, `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `transparent`, `currentColor`, `inherit`; sheets: element, `.class`, `#id` and compound selectors in comma lists; not handled and noted: descendant, child and sibling combinators, attribute selectors, pseudo-classes, at-rules (`@media`, `@import`), and `!important` precedence
- [ ] 🟡 **Fill rules and opacity** (`fill-rule`, `fill-opacity`, `opacity`) — SVG 1.1 — Rodeo: reads — a nonzero fill with holes is drawn even-odd (noted); a fill's or stroke's colour alpha, `fill-opacity` or `stroke-opacity`, the shape's `opacity` and every enclosing group's `opacity` multiply into the shape's opacity (`DxfStyle.opacity`), which the import places as the object's fill or pen opacity (text too). A group's opacity is carried onto each shape, so overlapping shapes in a see-through group show through each other, where a browser composites the group first. Checks: `svg.check.ts` (stroke-opacity 0.5; alpha, fill-opacity, own and group opacity multiplying to 0.1; an opaque fill has none). Opened in the app: `resvg/structure_symbol/opacity-on-symbol.svg`
- [ ] 🟡 **Strokes** (`stroke`, `stroke-width` as mm by the transform, `stroke-dasharray` as a `DxfLineType`, `stroke-opacity`) — SVG 1.1 — Rodeo: reads — `stroke-dashoffset`, `stroke-linecap`, `stroke-linejoin` and `stroke-miterlimit` are not read (the default caps and joins apply)
- [ ] 🟡 **Visibility** (`display: none` left out; `visibility: hidden` left out, a visible child kept) — SVG 1.1 — Rodeo: reads
- [ ] 🟡 **Layers** (Inkscape `g` with `inkscape:groupmode="layer"`, named by `inkscape:label`; top-level `g` with an `id` as in Illustrator; else `"0"`) — Inkscape / Illustrator — Rodeo: reads
- [ ] 🟡 **Paint servers** (a gradient fill is laid as a Rodeo gradient, its colour the middle stop's as the fallback; a gradient on a stroke or text takes the middle stop's colour, noted; a `pattern` fill is not drawn, noted; a fill of a missing server is not drawn) — SVG 1.1 — Rodeo: reads, places — the stops (offset, colour, opacity; through `href`), `gradientUnits` (bounding box and user space, with percentages), `gradientTransform`, and the layout through `href` (geometry only from a gradient of the same kind). Placed through `addGradientFilled` (`placeDrawing`). Not laid, noted: the focal point (the centre is used), `spreadMethod` reflect and repeat (padded), a radial ellipse (drawn as a circle of its x radius), `fr`. Laid with the drawing's own fill mapping or Rodeo's built-in one, so a new drawing takes it too; seen in the app on `paint-servers_radialGradient/stops-via-xlink-href-from-linearGradient.svg` (radial, white to black, as resvg's reference)
- [ ] 🟡 **Clipping, masks and markers** (`clip-path`, `mask`, `marker-*`, `filter`) — SVG 1.1 — Rodeo: reads (counted) — the clipped or masked content is drawn unclipped; markers are not drawn; filters are not applied; all noted
- [ ] 🟡 **Pictures** (`image`: a data URL, or a file given beside the SVG by its name without folders or case) — SVG 1.1 and SVG 2 — Rodeo: reads — a picture is a `picture` entity on the corners of its box after every transform (bottom left, bottom right, top right, top left, as DXF's IMAGE), fitted by `preserveAspectRatio` (`meet` centres, `slice` is clipped to the box, `none` stretches) with the picture's size read from its header (PNG, JPEG, GIF, WebP; `width` or `height` left out takes the picture's own, in proportion). A picture that is not given, or an SVG picture, is its outline, its file listed in `missingImages` and `image` counted in `skipped`. The app places them (`dxfImport.ts`: the pictures picked or dropped with the SVG go to `parseSvg`, and `placeDwg` fits and places what it read), and says which files to drop for the ones not given; checked in the browser on resvg's `embedded-png`, `preserveAspectRatio=none` (both where resvg's reference renders put them) and `external-png` (its outline and the note). Checked: `svgImage.check.ts` (headers and data URLs) and `svg.check.ts` (placed corners by hand); `rsvg-convert` agrees with the reader on 7 PNG and GIF files (`none`, `meet`, `slice` in each alignment, a transformed picture, a picture of a set float size); the 3 JPEG ones are not compared (`rsvg-convert` here draws no JPEG)
- [ ] 🟡 **Foreign content and animation** (`foreignObject`, `animate`, `set`, `animateMotion` and the rest) — SVG 1.1 — Rodeo: reads (counted) — `foreignObject` is counted in `skipped`; animations are not played (noted); an unknown element is counted in `skipped` by its name
- [x] ✅ **SVGZ** (gzip) — SVG 1.1 — Rodeo: reads — `gunzip` (`web/src/import/gzip.ts`, shared with VRML's `.wrz`) unpacks a file that starts with 1F 8B before `parseSvg`; checked with a gzipped resvg file in the converter and in the dev server
- [ ] 🟡 **Entity references declared in the DOCTYPE** (`<!ENTITY name "value">`) — SVG 1.1 — Rodeo: reads — the internal entities are expanded in the text before the XML reader (`expandEntities`), so an entity that holds markup adds its elements; an entity the DOCTYPE does not declare is left as written; a file whose entities would expand past 16 MB is refused. Not read (noted): external (`SYSTEM`, `PUBLIC`) and parameter entities. All three resvg entity files read in full (`elements-via-ENTITY-reference-1` and `-2`, `attribute-value-via-ENTITY-reference`)

## Open questions

- **Pictures are drawn as outlines in the app until the placement diff lands.** The reader places them; `readBinary` and `placeDrawing` in `web/src/app/dxfImport.ts` do not yet take the sibling pictures or decode them (see Next).
- **Viewers that take only `href`.** Rodeo writes both spellings on a picture now, and the reader takes both. A viewer that reads only the SVG 2 `href` has not been tested.
- **Fonts: widths.** A text is written in its drawing's font, then the fixed family. The widths a viewer gives are not measured against the drawing's font, so the layout is not known to match.
- **Hatches and bitmap patterns are approximated.** A hatch is its ground and lines, and a bitmap pattern is one mixed colour. Whether that matches the canvas for dense hatches is not checked.
- **Gradients on write.** A blend's midpoint is not written, and a radial gradient's v axis is not written (SVG has no ellipse gradient in the form Rodeo keeps).
- **Masks are flattened.** A mask is not written, and the export does not tell the user which were lost.
- **Pen caps and joins have no field.** `Attributes` (`core/types.ts`) has no cap or join, and the record notes (`core/attrs.ts`, +0x50 to +0x67) name none; byte +0x55 is unknown and set on some 2023+ objects. The caps and joins could live there or in another record; until they are decoded, `stroke-linecap` and `stroke-linejoin` cannot be written.
- **A picture's data keeps one byte past its end in the document.** A picture given as a 35-byte PNG comes back from the drawing as 36 bytes (the last one zero). The writer encodes what the drawing keeps, and a PNG decoder ignores bytes past IEND, so the picture still reads; the core's picture storage is the place to look (`core/`, not owned here).
- **Reading gives approximations, not a viewer's picture.** Shapes and text are compared by eye and by hand (the Checks row), not numerically; only the pictures are compared with `rsvg-convert`.
- **Text positions are not measured.** A run with no `x` is placed where the last run ended, and no glyph advance is known, so a tspan that depends on the advance lands in the wrong place.
- **`transform-origin` and `paint-order`.** No file in the resvg suite uses either, so neither is read; they stay out until a public file shows them in use.

## Next

1. Compare the reader's shapes and text with `rsvg-convert` the way the pictures were compared (picture-only renders, the reader's corners, ink bounding boxes): `shapes_*`, `structure_transform` and `text_*` files, to put numbers in the Checks row.
2. Write the picture's data once, not twice: a `<defs>` `<image id>` referenced by a `<use>` with `xlink:href` and `href`, so a large picture is not in the file twice. Moves nothing on the ledger; it fixes the cost noted on the pictures line.
3. Stroke caps and joins on write (`stroke-linecap`, `stroke-linejoin`) once the pen's record bytes that hold them are decoded (see Open questions). Moves the caps line from ⬜ to 🟡.
4. Radial gradients in a viewer, and the midpoint of each stop: compare the `paint-servers_radialGradient` fixtures with `rsvg-convert`; decide whether a midpoint can be approximated by an extra stop, and whether a focal point or a radial ellipse can be kept.
5. Measure the text widths in a viewer against the drawing's font, so the font names line can go to ✅.
6. Read `transform-origin` and `paint-order` when a public SVG uses them (none of the test files does).
