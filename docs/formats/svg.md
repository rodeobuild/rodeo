# SVG (.svg)

Scalable Vector Graphics: an XML picture format, with shapes, paths, text and pictures written as elements and attributes. Rodeo only writes SVG. Export SVG (and the converter) draws the chosen layers as one standalone `<svg>` document: each layer an Inkscape layer group, each class a `<g data-class>`, with fills, strokes, text, pictures, clips and drop shadows. It does not read SVG: Open refuses a .svg file, and the picture importers have no SVG kind, so an SVG can be placed neither in a drawing nor on a sheet. The format is W3C's: SVG 1.1 (2003, Second Edition 2011) and SVG 2 (a draft, 2018). Rodeo's output is SVG 1.1 structure with the SVG 2 `href` spelling on pictures.

| | |
|---|---|
| Kind | page |
| Extensions | `.svg` (Open refuses it; export only) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#svg-svg) has the rows for SVG 1.1 and SVG 2 |
| Byte notes | none in FORMAT.md. The spec is the W3C SVG 1.1 Second Edition and the SVG 2 draft, both free to read |
| Rodeo code | write: `web/src/export/svg.ts` (`exportSvg`, `exportSvgParts`, `renderLayer`, `lookOf`, `shapeSvg`, `arcSvg`, `textSvg`, `imageSvg`, `clipDefs`, `shadowFilter`, `dashedSvg`, `markersSvg`); `web/src/convert/write.ts` (the svg case); `web/src/app/app.ts` (`openFile`: a .svg is refused as not openable); `web/src/app/fileKinds.ts` (`pictureKindOf` has no SVG kind) |
| Checks | `web/src/export/svgFill.check.ts` (fill and opacity output); `web/src/export/parts.check.ts` (the parts the export is built from) |
| References | W3C SVG 1.1 (Second Edition) and SVG 2 drafts. The open-source survey in the scratchpad lists no SVG reader or writer entry, so the references here are the specs only |
| Test files | `docs/learn/files/shapes-export.svg` (Rodeo's own export, for the tutorials). The logo and icon SVGs in `brand/` and `web/public/` are Rodeo's own art, not outside files |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The writer puts no version attribute on the root. A file is SVG 1.1 by its structure (the SVG namespace, `viewBox`, no SVG 2 features), and the SVG 2 spelling appears only on pictures. The rows are the ones in [docs/VERSIONS.md](../VERSIONS.md#svg-svg).

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| SVG 1.1 (2003, Second Edition 2011) | root `svg` with `xmlns="http://www.w3.org/2000/svg"` and `viewBox`; no `version` attribute | the element set Rodeo writes: `g`, `path`, `ellipse`, `text`, `tspan`, `image`, `clipPath`, `filter` | 🟡 written (VERSIONS.md ticks export); not read |
| SVG 2 (draft, 2018) | `href` without `xlink:` on `image` | the picture reference form Rodeo writes; SVG 1.1-only viewers that need `xlink:href` will not show the picture | ⬜ not read; SVG 2's picture spelling only; no other SVG 2 feature is used |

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

Code: `web/src/app/app.ts` (`openFile`); `web/src/app/fileKinds.ts` (`pictureKindOf`)

- [ ] ⬜ **Reading an SVG file** (any element) — SVG 1.1 — Rodeo: — — not read; Open refuses a .svg as not openable and the picture importers have no SVG kind

## Open questions

- **`href` without `xlink:href`.** The pictures use the SVG 2 spelling only. Some SVG 1.1-only viewers ignore it and show no picture. Which viewers do this has not been tested.
- **No `width` and `height` on the root.** The file is sized only by `viewBox`. How a browser or print dialog sizes it by default has not been checked.
- **Fonts are fixed.** Every text is written as Arial or Helvetica, not the drawing's font, and the widths are whatever the viewer's font gives. The effect on layout has not been measured.
- **Hatches and bitmap patterns are approximated.** A hatch is its ground and lines, and a bitmap pattern is one mixed colour. Whether that matches the canvas for dense hatches is not checked.
- **Gradients and masks are flattened.** A gradient look exports as its flat colour and masks are not written. The export does not tell the user which were lost.

## Next

1. Read SVG back for the element set the writer uses (`g`, `path`, `ellipse`, `text`, `tspan`, `image`, `clipPath`, `filter`), so Rodeo can open its own export and the round trip is checked.
2. Write `xlink:href` alongside `href` on `image`, so SVG 1.1-only viewers show pictures. Moves the `xlink:href` line from ⬜ to 🟡.
3. Write `width` and `height` on the root in points or millimetres, so printing and placement in other programs get the page's size.
4. Use the drawing's font name in `font-family` with the fixed family as fallback, instead of Arial alone. Moves the font names line from 🟡 to ✅ once measured in a viewer.
5. Gradient fills (`linearGradient`, `radialGradient`) for gradient looks. Moves the gradients line from ⬜ to 🟡.
6. Write `stroke-linecap` and `stroke-linejoin` from the pen. Moves that line from ⬜ to 🟡.
7. Read `path` and `ellipse` back into shapes for an SVG import, if it is wanted. Moves the reading line from ⬜ to 🟡.
8. Add an SVG check file beside `svgFill.check.ts` that compares the writer's output against the element and attribute list above, so the ✅ lines can be ticked.
