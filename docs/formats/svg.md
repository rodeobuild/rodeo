# SVG (.svg)

Scalable Vector Graphics: an XML picture format, with shapes, paths, text and pictures written as elements and attributes. Rodeo reads and writes SVG. Export SVG (and the converter) draws the chosen layers as one standalone `<svg>` document: each layer an Inkscape layer group, each class a `<g data-class>`, with fills, strokes, text, pictures, clips and drop shadows. File › Import › Import SVG…, File › Open and a drop read it with `web/src/import/svg.ts` (`parseSvg`, which returns the DXF drawing that DXF and DGN also return), through the DGN path in `web/src/app/dxfImport.ts` (`readBinary`), and the converter reads it through `web/src/convert/read.ts` (`cad`). A `.svgz` is unpacked first (`web/src/import/gzip.ts`). The format is W3C's: SVG 1.1 (2003, Second Edition 2011) and SVG 2 (a draft, 2018). Rodeo's output is SVG 1.1 structure with the SVG 2 `href` spelling on pictures.

| | |
|---|---|
| Kind | page |
| Extensions | `.svg`, `.svgz` (gzipped; read only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#svg-svg) has the rows for SVG 1.1 and SVG 2 |
| Byte notes | none in FORMAT.md. The spec is the W3C SVG 1.1 Second Edition and the SVG 2 draft, both free to read |
| Rodeo code | read: `web/src/import/svg.ts` (`parseSvg`, `parseSvgReport`, `parseTransform`, `parsePath`, `arcCenter`, `parseColor`, `parseSheet`, `viewBoxMatrix`); write: `web/src/export/svg.ts` (`exportSvg`, `exportSvgParts`, `renderLayer`, `lookOf`, `shapeSvg`, `arcSvg`, `textSvg`, `imageSvg`, `clipDefs`, `shadowFilter`, `dashedSvg`, `markersSvg`); `web/src/convert/write.ts` (the svg case); routing: `web/src/app/dxfImport.ts` (`readBinary`, `isSvgName`, `importDgnFile` with kind `"SVG"`), `web/src/app/fileio.ts` (`pickSvg`, `SVG_TYPES`), `web/src/app/app.ts` (Open and drops of `.svg`/`.svgz` go to `openDwg`, `importSvg`), `web/src/app/menubar.ts` (Import SVG…), `web/src/convert/read.ts` (`cad`, id `svg`) |
| Checks | `web/src/import/svg.check.ts` (read: hand-worked arcs, transforms, units, cascade, layers, text and a round trip through the writer; `SVG_SAMPLES` walks files); `web/src/export/svgFill.check.ts` (fill and opacity output); `web/src/export/parts.check.ts` (the parts the export is built from) |
| References | W3C SVG 1.1 (Second Edition) and SVG 2 drafts. The open-source survey in the scratchpad lists no SVG reader or writer entry, so the references here are the specs only |
| Test files | 110 files from resvg's test suite (MIT; shapes, structure, painting, text, paint servers) in `version-samples/svg/resvg/`, rows in `version-samples/svg/SOURCES.tsv`; `docs/learn/files/shapes-export.svg` (Rodeo's own export, for the tutorials). The logo and icon SVGs in `brand/` and `web/public/` are Rodeo's own art, not outside files |
| Last swept | 2026-12-06 against `73107ee0` |

## Versions

The writer puts no version attribute on the root. A file is SVG 1.1 by its structure (the SVG namespace, `viewBox`, no SVG 2 features), and the SVG 2 spelling appears only on pictures. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#svg-svg).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| SVG 1.1 (2003, Second Edition 2011) | root `svg` with `xmlns="http://www.w3.org/2000/svg"` and `viewBox`; no `version` attribute | the element set Rodeo writes: `g`, `path`, `ellipse`, `text`, `tspan`, `image`, `clipPath`, `filter` | 🟡 written (VERSIONS.md ticks export); 🟡 read (the writer's set plus the rest of 1.1's shapes, `use`, `symbol`, `switch`, `style` sheets; 110 resvg test files parse, not compared in a viewer) |
| SVG 2 (draft, 2018) | `href` without `xlink:` on `image`, `use` and gradients | the picture reference form Rodeo writes; SVG 1.1-only viewers that need `xlink:href` will not show the picture | 🟡 read: `href` on `use` and paint servers; `image` is counted, not drawn; mesh gradients, `paint-order`, `mix-blend-mode`, `transform-origin` and CSS units `cap`, `ch`, `ic` are not read |

## Ledger

Every part of the SVG Rodeo writes, from the root down. Names are the SVG 1.1 names unless marked.

### Root element and document

Code: `web/src/export/svg.ts` (`exportSvg`, `exportSvgParts`, `viewBox`)

- [ ] 🟡 **XML declaration and `svg` root** (`xmlns`, `xmlns:inkscape`, `viewBox`, `fill="none"`) — SVG 1.1 — Rodeo: writes — `viewBox` is the union of the layers' boxes with a 2 % margin, y flipped; the root has no `width` or `height`, so a viewer sizes it to its container
- [ ] 🟡 **Parts of one export** (`exportSvgParts`) — SVG 1.1 — Rodeo: writes — the same drawing split into several documents' worth of pieces of a few MB each, joined in order; clips are written after the layers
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
- [ ] ⬜ **`stroke-linecap`, `stroke-linejoin`, `stroke-miterlimit`** — SVG 1.1 — Rodeo: — — not written; the default butt caps and miter joins apply

### Fills

Code: `web/src/export/svg.ts` (`fillOf`, `shapeFill`, `hatchGrounds`, `lookOf`)

- [ ] 🟡 **Solid fills** (`fill`, `fill-opacity`, `stroke="none"`) — SVG 1.1 — Rodeo: writes — the canvas's fill colour; `fill-rule="evenodd"` only when the shape has holes
- [ ] 🟡 **Hatch fills as ground plus lines** (`hatchGrounds`) — SVG 1.1 — Rodeo: writes — the hatch's ground colour as a fill with its lines drawn over; no `pattern` element
- [ ] 🟡 **Bitmap pattern fills as a mix of the two colours** — SVG 1.1 — Rodeo: writes — a solid colour mixed from the pattern's two colours; the pattern itself is not drawn
- [ ] ⬜ **Gradients** (`linearGradient`, `radialGradient`, `stop`) — SVG 1.1 — Rodeo: — — not written; a gradient look exports as its flat colour
- [ ] ⬜ **`pattern` element** — SVG 1.1 — Rodeo: — — not written

### Text

Code: `web/src/export/svg.ts` (`textSvg`, `FONT_FAMILY`)

- [ ] 🟡 **`text` at a point** (`x`, `y`, `font-size`, `font-family`, `text-anchor`, `fill`, `stroke="none"`) — SVG 1.1 — Rodeo: writes — one `text` per run at its baseline, with a rotation when the text is turned; the family is `Arial, Helvetica, sans-serif`
- [ ] 🟡 **Multi-line text as `tspan`** (`x`, `y` per line) — SVG 1.1 — Rodeo: writes — the lines of a text object, each as a `tspan`; the size is the box height over the number of lines times 0.8
- [ ] 🟡 **Text font names** — SVG 1.1 — Rodeo: writes — the drawing's font name is not written; the fixed family above is used, so a viewer shows Arial or Helvetica
- [ ] ⬜ **`textPath`, `tref`, `altGlyph`, `glyphRef`** — SVG 1.1 — Rodeo: — — not written; text on a path is drawn flat

### Pictures

Code: `web/src/export/svg.ts` (`imageSvg`, `sniffMime`, `toBase64`)

- [ ] 🟡 **`image` with a data URL in `href`** (`x`, `y`, `width`, `height`, `preserveAspectRatio="none"`) — SVG 2 — Rodeo: writes — the picture's bytes base64-encoded in the file; the MIME type is sniffed from the bytes; `preserveAspectRatio="none"` stretches the picture to its box
- [ ] ⬜ **`xlink:href` form** — SVG 1.1 — Rodeo: — — not written; SVG 1.1-only viewers may not show the picture
- [ ] ⬜ **Pictures the sniffer does not know** — SVG 1.1 — Rodeo: — — the MIME type falls back to a default type when the bytes are not PNG or JPEG-like; not checked in a viewer

### Clipping

Code: `web/src/export/svg.ts` (`cropped`, `clipDefs`)

- [ ] 🟡 **`clipPath` with a `rect` or `polygon`, referenced by `clip-path="url(#…)"`** — SVG 1.1 — Rodeo: writes — a cropped object or viewport gets a clip in `defs`; the clip is a rectangle for a box and a polygon otherwise
- [ ] ⬜ **`mask` element** — SVG 1.1 — Rodeo: — — not written

### Drop shadows

Code: `web/src/export/svg.ts` (`shadowed`, `shadowFilter`)

- [ ] 🟡 **`filter` with `feGaussianBlur`, `feOffset`, `feFlood`, `feComposite`, `feMerge`** — SVG 1.1 — Rodeo: writes — a blurred copy of the outlines and text, offset and flooded with the shadow colour, merged under the object; `filterUnits="userSpaceOnUse"`
- [ ] ⬜ **Other filter primitives** (colour matrix, lighting, displacement, morphology) — SVG 1.1 — Rodeo: — — not written

### Reading

Code: `web/src/import/svg.ts` (`parseSvg`, `parseSvgReport`); placed by `web/src/app/dxfImport.ts` (`readBinary`, `placeDrawing`) and read by the converter in `web/src/convert/read.ts` (`cad`). All 110 resvg files read through the converter with objects (2026-12-06); Rodeo's own `shapes-export.svg`, a gzipped resvg file and `painting_stroke-linejoin/arcs.svg` opened in the dev server (Playwright) and drew

- [ ] 🟡 **Root, viewBox and size** (`width`, `height` with mm, cm, in, pt, pc, px, em, ex and %, `viewBox`, `preserveAspectRatio`) — SVG 1.1 — Rodeo: reads — user units from the viewBox, scaled to mm (`mmPerUnit`); `none` stretches; any other value scales uniformly and ignores the alignment; the y axis is flipped about the viewBox so the drawing is upright
- [ ] 🟡 **Not-SVG refusal** (a root that is not `svg`, or text that is not XML) — SVG 1.1 — Rodeo: reads — refused with an Error that names what it is; checked with `<html>` and broken text
- [ ] 🟡 **Shapes** (`rect` with `rx`/`ry`, `circle`, `ellipse`, `line`, `polyline`, `polygon`) — SVG 1.1 — Rodeo: reads — a fill as a `fill` entity of its rings; an outline as a `polyline` or an `arc` (a circle, or one arc, under a transform that keeps circles); a rounded rect is flattened
- [ ] 🟡 **`path` commands** (`M L H V C S Q T A Z`, absolute and relative, arcs in centre form, compact flags) — SVG 1.1 — Rodeo: reads — a path reads up to its first error; checked by hand (arc centres and sweeps) and by a relative path equal to its absolute form
- [ ] 🟡 **Groups, `svg` nested, `symbol` and `use`** (`href` and `xlink:href`, `x`, `y`, `width`, `height`) — SVG 1.1 — Rodeo: reads — `defs` and `symbol` are not drawn unless a `use` draws them; a use that uses itself is counted (`use (cycle)`)
- [ ] 🟡 **`switch`** (the first child with no required extension and English or no `systemLanguage`) — SVG 1.1 — Rodeo: reads — `requiredFeatures` is taken as applying
- [ ] 🟡 **`transform` lists** (`matrix`, `translate`, `scale`, `rotate` with a centre, `skewX`, `skewY`, nested) — SVG 1.1 — Rodeo: reads — checked by hand (translate then scale, rotate(90 5 5), skewX(45), matrix)
- [ ] 🟡 **Text** (`text`, `tspan` with `x`, `y`, `dx`, `dy`, `rotate`, `text-anchor`, `font-size`) — SVG 1.1 — Rodeo: reads — one `text` per run; the cap height is 0.72 of `font-size`, as in the DXF path; a run with no `x` is placed where the last run ended (not measured); `textPath` is drawn flat at its start (noted); text width and font are not measured
- [ ] 🟡 **Presentation attributes, `style` attribute, and `<style>` sheets** — SVG 1.1 — Rodeo: reads — cascade: attribute, then sheet by specificity and order, then `style`; colours: names, `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `hsl()`, `hsla()`, `transparent`, `currentColor`, `inherit`; sheets: element, `.class`, `#id` and compound selectors in comma lists; not handled and noted: descendant, child and sibling combinators, attribute selectors, pseudo-classes, at-rules (`@media`, `@import`), and `!important` precedence
- [ ] 🟡 **Fill rules and opacity** (`fill-rule`, `fill-opacity`, `opacity`) — SVG 1.1 — Rodeo: reads — a nonzero fill with holes is drawn even-odd (noted); a partly transparent fill or stroke is drawn opaque (noted); a group's opacity is drawn opaque (noted)
- [ ] 🟡 **Strokes** (`stroke`, `stroke-width` as mm by the transform, `stroke-dasharray` as a `DxfLineType`, `stroke-opacity`) — SVG 1.1 — Rodeo: reads — `stroke-dashoffset`, `stroke-linecap`, `stroke-linejoin` and `stroke-miterlimit` are not read (the default caps and joins apply)
- [ ] 🟡 **Visibility** (`display: none` left out; `visibility: hidden` left out, a visible child kept) — SVG 1.1 — Rodeo: reads
- [ ] 🟡 **Layers** (Inkscape `g` with `inkscape:groupmode="layer"`, named by `inkscape:label`; top-level `g` with an `id` as in Illustrator; else `"0"`) — Inkscape / Illustrator — Rodeo: reads
- [ ] 🟡 **Paint servers** (a gradient fill takes the colour of the stop nearest the middle, noted; a `pattern` fill is not drawn, noted; a fill of a missing server is not drawn) — SVG 1.1 — Rodeo: reads — gradients are not drawn as gradients
- [ ] 🟡 **Clipping, masks and markers** (`clip-path`, `mask`, `marker-*`, `filter`) — SVG 1.1 — Rodeo: reads (counted) — the clipped or masked content is drawn unclipped; markers are not drawn; filters are not applied; all noted
- [ ] 🟡 **Pictures and foreign content** (`image`, `foreignObject`, animation) — SVG 1.1 — Rodeo: reads (counted) — counted in `skipped` (`image`, `foreignObject`); animations are not played (noted); an unknown element is counted in `skipped` by its name
- [x] ✅ **SVGZ** (gzip) — SVG 1.1 — Rodeo: reads — `gunzip` (`web/src/import/gzip.ts`, shared with VRML's `.wrz`) unpacks a file that starts with 1F 8B before `parseSvg`; checked with a gzipped resvg file in the converter and in the dev server
- [ ] ⬜ **Entity references declared in the DOCTYPE** (`<!ENTITY …>`) — SVG 1.1 — Rodeo: — — not expanded by `xml.ts`; a file that uses them loses those elements (resvg's `elements-via-ENTITY-reference-*` files)

## Open questions

- **`href` without `xlink:href`.** The pictures use the SVG 2 spelling only. Some SVG 1.1-only viewers ignore it and show no picture. Which viewers do this has not been tested.
- **No `width` and `height` on the root.** The file is sized only by `viewBox`. How a browser or print dialog sizes it by default has not been checked.
- **Fonts are fixed.** Every text is written as Arial or Helvetica, not the drawing's font, and the widths are whatever the viewer's font gives. The effect on layout has not been measured.
- **Hatches and bitmap patterns are approximated.** A hatch is its ground and lines, and a bitmap pattern is one mixed colour. Whether that matches the canvas for dense hatches is not checked.
- **Gradients and masks are flattened.** A gradient look exports as its flat colour and masks are not written. The export does not tell the user which were lost.
- **`href` without `xlink:href`, in reading.** The reader takes both spellings on `use` and paint servers. The writer still writes only `href` on `image`, which the reader counts and does not draw.
- **Reading gives approximations, not a viewer's picture.** The 110 resvg files parse with the notes above, but no output has been compared with a viewer yet (rsvg-convert is installed and could render a file beside the reader's output).
- **Text positions are not measured.** A run with no `x` is placed where the last run ended, and no glyph advance is known, so a tspan that depends on the advance lands in the wrong place.

## Next

1. Pictures inside an SVG (`image` with a data URL or a sibling file) placed as image objects, the way DWG IMAGE entities are.
2. Gradient fills as Rodeo gradient fills rather than the middle colour, and see-through fills and strokes with their opacity.
3. Read the entity references declared in the DOCTYPE (`xml.ts` does not expand them), so the three resvg entity files read in full.
4. Read the CSS units `cap`, `ch`, `ic` (in `lengthPx`) and the SVG 2 `transform-origin` and `paint-order`, if the test suite shows them in use.
5. Compare the reader's output with rsvg-convert on a few resvg files, by eye, and record the result in the Checks row.
(The following items are the writer's; they stay as they were.)
6. Write `xlink:href` alongside `href` on `image`, so SVG 1.1-only viewers show pictures. Moves the `xlink:href` line from ⬜ to 🟡.
7. Write `width` and `height` on the root in points or millimetres, so printing and placement in other programs get the page's size.
8. Use the drawing's font name in `font-family` with the fixed family as fallback, instead of Arial alone. Moves the font names line from 🟡 to ✅ once measured in a viewer.
9. Gradient fills (`linearGradient`, `radialGradient`) for gradient looks. Moves the gradients line from ⬜ to 🟡.
10. Write `stroke-linecap` and `stroke-linejoin` from the pen. Moves that line from ⬜ to 🟡.
11. Add an SVG check file beside `svgFill.check.ts` that compares the writer's output against the element and attribute list above, so the ✅ lines can be ticked.
