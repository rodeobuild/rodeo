// ASCII DXF. The default is AutoCAD R12 (AC1009): world coordinates are written unchanged (y-up), and they
// are millimetres whatever the document's units, so the file is always declared in millimetres.
//
// The versions after R12 (AC1015 to AC1032, R2000 to R2018) are written as the same drawing, but as the
// files those versions need: every object has a handle and an owner, the HEADER has $HANDSEED, and the
// file has CLASSES, the symbol tables, BLOCKS and OBJECTS sections (dxfModern.ts holds the helpers they
// share). Entities use the newer types where those exist: LWPOLYLINE for polylines and ELLIPSE for elliptical
// arcs, where R12 uses POLYLINE with VERTEX and a 64-segment approximation. Layer names keep their
// characters up to 255, and before 2007 text is written as ASCII, with \U+XXXX for each other character.
// From 2007 the file is UTF-8 and text is written as it is. Each object's pen colour is written (62 as the
// nearest AutoCAD index colour in every version, 420 the exact colour from 2000 on) and so is its line weight
// (370, hundredths of a millimetre, from 2000 on; R12 has no weight). A layer takes its class's colour and
// weight when the file is written by class; a layer of the drawing has none of its own, so it is colour 7.
//
// A symbol placed on a design layer is written as a BLOCK, once per definition, and each placement as an INSERT
// (dxfBlocks.ts places it). The block holds the definition's drawables in its own coordinates: on the layer the
// INSERT is on in a file by layer (their layer is 0, which takes the INSERT's), and on their class's layer in a file
// by class. A nested symbol is an INSERT inside its outer block. A placement that is skewed, a symbol whose drawables
// the block can't hold one for one, and a symbol on a sheet are written flat as before; 3D stays as meshes.

import { aciColor } from "../import/dxf.ts";
import { textBaselines } from "../core/geometry.ts";
import type { Attributes, BBox, LayerInfo, LineType, ObjectInfo, Pt, Shape, VwxDocument } from "../core/types.ts";
import { type InsertAt, insertOf, preciseNum } from "./dxfBlocks.ts";
import { arcPoint, findLayer, shapeBounds, unionBounds } from "./svg.ts";
import { Handles, MARKERS, encodeChar, ellipseFrame, escapesText, fitText, modernName } from "./dxfModern.ts";
import { type DxfGradient, type Loop, type PatternLineDxf, dxfGradientOf, fillLoops, patternLineOf, roundRectLoop, smoothSpline, solidFill } from "./dxfHatch.ts";
import { hatchFamilies } from "./hatchLines.ts";
import { textFillCorners, textIsFilled } from "../core/vwxTextFill.ts";
import { type PolyMesh, polyMeshOf, rgbOf, xyBoundsOf } from "./dxf3d.ts";
import { modelOf } from "./scene3d.ts";
import { joinParts } from "./parts.ts";
import { type AnyDimensionLayout, type DimensionSource, type WrittenDimensionFacts, anyDimensionLayout, dimensionPairs } from "./dxfDimension.ts";

/** The DXF versions exportDxf writes, oldest first. */
export const DXF_VERSIONS = ["r12", "2000", "2004", "2007", "2010", "2013", "2018"] as const;
export type DxfVersion = (typeof DXF_VERSIONS)[number];
/** The version written when none is asked for. */
export const DXF_DEFAULT: DxfVersion = "r12";

const MAX_LAYER_NAME = 31; // R12 symbol-table name limit
const MAX_TEXT = 255; // R12 limit for group 1 strings
const ELLIPSE_SEGMENTS = 64;
const MM_PER_INCH = 25.4;
const NONE_CLASS = "None"; // the class new objects take; it draws on DXF layer "0"
const DIMENSION_TYPE = 63; // a Vectorworks dimension's raw object type
/** The line weights DXF has, in hundredths of a millimetre; a weight is written as the nearest of them. */
const LINE_WEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
const MILS_TO_HUNDREDTHS = 2.54; // a mil is 0.0254 mm

/** A pen as DXF writes it: its colour (0xRRGGBB) and its weight in mils (1/1000 inch), when it has one. */
interface Ink {
  readonly rgb: number;
  readonly mils: number | null;
}

/**
 * What a file of a version after R12 needs as well: the version, the handle counter, and the handle of
 * the *Model_Space block record, which owns every entity.
 */
interface Ctx {
  readonly version: Exclude<DxfVersion, "r12">;
  readonly handles: Handles;
  readonly owner: string;
}

/** The drawing as DXF text, joined into one string; a big drawing's file is written with exportDxfParts. */
export function exportDxf(doc: VwxDocument, opts: DxfOptions = {}): string {
  return exportDxfParts(doc, opts).join("");
}

/**
 * The drawing as DXF text in pieces, which join to the same text. `layersFrom` "classes" puts each object
 * on a DXF layer named for its class (the class None on "0"), so a DWG or DXF read back keeps the AutoCAD
 * layers its classes came from; the default "layers" puts each object on the DXF layer named for its
 * layer. `version` picks the DXF version written, R12 by default.
 */
export function exportDxfParts(doc: VwxDocument, opts: DxfOptions = {}): string[] {
  const version = opts.version ?? DXF_DEFAULT;
  if (!DXF_VERSIONS.includes(version)) {
    throw new Error(`Rodeo doesn't write DXF ${version} (it writes ${DXF_VERSIONS.join(", ")})`);
  }
  const ctx = modernCtx(version);
  const allLayers = doc.layers();
  const picked = opts.layerIds ? opts.layerIds.map((id) => findLayer(allLayers, id)) : allLayers;
  const layers = [...new Map(picked.map((l): [string, LayerInfo] => [l.id, l])).values()];
  const byClass = opts.layersFrom === "classes";
  const blockMode = opts.symbols !== "flat";
  // a pen's colour as 0xRRGGBB, looked up once per palette index
  const rgbs = new Map<number, number>();
  const inkOf = (a: Attributes): Ink => {
    let rgb = rgbs.get(a.penFore);
    if (rgb === undefined) {
      const m = /^#([0-9a-fA-F]{6})$/.exec(doc.color(a.penFore));
      rgb = m ? parseInt(m[1], 16) : 0;
      rgbs.set(a.penFore, rgb);
    }
    return { rgb, mils: a.lineWeight };
  };

  // "0" is the DXF default layer and is reserved; names compare case-insensitively.
  const taken = new Set<string>(["0"]);
  const dxfNames = new Map<string, string>();
  if (!byClass) for (const layer of layers) dxfNames.set(layer.id, symbolName(layer.name, taken, ctx));
  // by class: the DXF layer of each class an object is in, in the order they are first used
  const classLayers = new Map<string, { name: string; hidden: boolean; ink?: Ink }>();
  const classLayer = (className: string): string => {
    if (className === NONE_CLASS) return "0";
    let found = classLayers.get(className);
    if (!found) {
      const cls = doc.classes().find((c) => c.name === className);
      found = { name: symbolName(className, taken, ctx), hidden: cls?.visibility === "hidden", ...(cls?.attrs ? { ink: inkOf(cls.attrs) } : {}) };
      classLayers.set(className, found);
    }
    return found.name;
  };

  // the hatch and gradient resources by their index (a fill pattern of -n names resource n)
  const fills = new Map(doc.resources().flatMap((r) => (r.hatch || r.gradient ? [[r.index, r] as const] : [])));
  const entities = new Writer(ctx);
  const ltypes = new LineTypes(doc, ctx);
  const boxes: BBox[] = [];
  const note = (reason: string): void => {
    if (opts.report) opts.report[reason] = (opts.report[reason] ?? 0) + 1;
  };
  // the 3D pieces go on a layer of their own beside each plan layer, "<layer>-3D", made as it is first used. It is
  // frozen when its plan layer has 2D drawn on it (so the plan reads as it did, and the 3D is there to thaw) or is
  // itself frozen; a layer of 3D alone stays on, so a model with no plan drawing does not open blank
  const drawnOn = new Set<string>();
  const layers3d = new Map<string, { name: string; hidden: boolean; ink?: Ink }>();
  const layer3d = (planLayer: string, planHidden: boolean): string => {
    let found = layers3d.get(planLayer);
    if (!found) {
      found = { name: symbolName(`${planLayer === "0" ? "Model" : planLayer}-3D`, taken, ctx), hidden: planHidden || drawnOn.has(planLayer) };
      layers3d.set(planLayer, found);
    }
    return found.name;
  };
  // a named hatch (a hatch resource) is its ground in a solid HATCH under its lines, then one HATCH per line family, each
  // with that family's pattern (AutoCAD's lines, drawn at the fill mapping's place). A white ground is not written:
  // Vectorworks' own DWG writes none for it. A gradient is one HATCH with its gradient, from 2004 on. Outline only where
  // the version has no HATCH, and a fill with no loops (an open line) gets none, as the canvas paints none.
  const namedFill = (w: Writer, obj: ObjectInfo, shape: Shape, layerName: string, scale: number): void => {
    const a = obj.attrs;
    const res = a ? fills.get(-a.fillPattern) : undefined;
    if (!a || !res) {
      note("named hatch or gradient fill with no resource (outline only)");
      return;
    }
    const loops = fillLoops(shape);
    if (!loops) return;
    const b = shapeBounds(shape);
    if (res.hatch) {
      if (!ctx) {
        note("named hatch (outline only: R12 has no HATCH)");
        return;
      }
      const ground = doc.color(res.hatch.background);
      if (ground.toLowerCase() !== "#ffffff") {
        w.pen = { rgb: rgbOf(ground), mils: null };
        hatch(w, loops, layerName);
      }
      if (!b) return;
      // a page hatch keeps its size on the sheet, so the layer's scale enlarges it; any other the object's pattern scale
      const k = res.hatch.page ? scale : (obj.patternScale ?? 1);
      hatchFamilies(res.hatch, obj.fillMap, b, k).forEach((fam, i) => {
        w.pen = { rgb: rgbOf(doc.color(fam.color)), mils: fam.weight };
        patternHatch(w, loops, layerName, patternName(res.name, i), patternLineOf(fam));
      });
      return;
    }
    if (res.gradient) {
      if (!ctx || Number(ctx.version) < 2004) {
        note("gradient fill before 2004 (outline only)");
        return;
      }
      const g = b ? dxfGradientOf(res.gradient, obj.fillMap, b) : null;
      if (!g) {
        note("gradient fill with no stops (outline only)");
        return;
      }
      if (g.dropped > 0) note("gradient middle stops left out (DXF gradients have two colours)");
      w.pen = { rgb: rgbOf(g.colour1.color), mils: null };
      gradientHatch(w, loops, layerName, g);
    }
  };

  // one object's entities into a writer: its fill (a HATCH under its outline) and its outline. False when nothing was written.
  const drawObject = (w: Writer, obj: ObjectInfo, shape: Shape, layerName: string, scale: number): boolean => {
    const ltype = ltypes.nameFor(obj.attrs?.lineStyle ?? 0, scale);
    const pen = obj.attrs ? inkOf(obj.attrs) : null;
    // a solid fill is a HATCH under its outline, so the outline draws on top; R12 has no HATCH. A text on a layer
    // with a fill is painted over its frame in the fill's back colour, as the canvas paints it (vwxTextFill.ts;
    // Vectorworks' own DWG export writes a WIPEOUT there); a nested text's fill is not drawn
    const text = shape.kind === "text";
    if (obj.attrs && !text && obj.attrs.fillPattern < 0) {
      // a named hatch or a gradient: its ground and its lines, or its gradient (namedFill)
      if (!obj.wireframe && obj.attrs.fillOpacity > 0) namedFill(w, obj, shape, layerName, scale);
    } else if (obj.attrs && !obj.wireframe && obj.attrs.fillPattern !== 0 && obj.attrs.fillOpacity > 0 && (!text || textIsFilled(obj.attrs.fillPattern, obj.parentId !== null))) {
      const fill = text ? { css: doc.color(obj.attrs.fillBack), pattern: false } : solidFill(doc, obj.attrs);
      const frame = text ? textFillCorners(shape) : null;
      const loops = text ? (frame ? [{ points: frame, bulges: frame.map(() => 0), outer: true }] : null) : fill ? fillLoops(shape) : null;
      if (fill && loops && !ctx) note("solid fill in R12 (outline only: R12 has no HATCH)");
      else if (fill && loops && ctx) {
        if (fill.pattern) note("hatch pattern fill (written solid in its mix colour)");
        w.pen = { rgb: rgbOf(fill.css), mils: null };
        hatch(w, loops, layerName);
      }
    }
    w.pen = pen;
    return emit(w, shape, layerName, ltype);
  };

  // Linear, three-point angular, radius, diameter and ordinate dimensions go out as DIMENSION entities when the document
  // gives their facts (DimensionSource); a document that does not gives none, and its dimensions are drawn as their
  // lines and text, as before. The anonymous blocks (*D1, *D2 ...) are numbered across the file, in the order written.
  const dimSource = typeof (doc as Partial<DimensionSource>).dimensionOf === "function" ? (doc as VwxDocument & DimensionSource) : null;
  let dimCount = 0;

  // Symbols as BLOCKs. A definition is opened as a layer to read its own objects (in symbol coordinates, a nested
  // instance as a row of its own), and written once per scale of its layer; a symbol whose block would not hold
  // every drawable the definition has (the count symbolShapes gives) is not a block, and its instances stay flat.
  const defNames = new Map(doc.symbolDefs().map((d): [number, string] => [d.index, d.name]));
  const blocks: BlockDef[] = [];
  const blockCache = new Map<string, BlockDef | null>();
  const blockNames = new Set<string>();
  // the layer scale each symbol was first written at: its block takes the symbol's own name, another scale's adds " 1-<scale>"
  const firstScale = new Map<number, number>();
  const blockOf = (symbol: number, scale: number, depth: number): BlockDef | null => {
    const key = `${symbol}@${scale}`;
    const known = blockCache.get(key);
    if (known !== undefined) return known;
    const raw = defNames.get(symbol);
    if (raw === undefined || depth > MAX_NESTED) return null;
    blockCache.set(key, null); // until it is written, a definition that places itself is not a block
    // read without opening the definition, which would index the whole drawing again
    const objs: ObjectInfo[] = doc.symbolObjects(symbol);
    const rows = new Map<string, { symbol: number; at: InsertAt | null }>();
    for (const o of objs) {
      if (o.kind !== "symbol" || o.shape || o.symbol === undefined) continue;
      const own = doc.instancePlacement(o.id, symbol);
      rows.set(o.id, { symbol: o.symbol, at: own ? insertOf(own, o.insertion) : null });
    }
    // a nested instance that is a block of its own is an INSERT inside this block; any other is written flat
    const nested = new Map<string, { at: InsertAt; block: BlockDef }>();
    for (const [rowId, row] of rows) {
      if (!row.at) continue;
      const block = blockOf(row.symbol, scale, depth + 1);
      if (block) nested.set(rowId, { at: row.at, block });
    }
    const plain = raw || `Symbol ${symbol}`;
    if (!firstScale.has(symbol)) firstScale.set(symbol, scale);
    const name = symbolName(firstScale.get(symbol) === scale ? plain : `${plain} 1-${scale}`, blockNames, ctx);
    const record = ctx ? ctx.handles.next() : "";
    const body = new Writer(ctx ? { ...ctx, owner: record } : null);
    // the layers its entities are on, by class (a file by layer draws them on the INSERT's layer, through layer 0)
    const layers = new Set<string>();
    let pieces = 0;
    // a dimension in the definition goes out as a DIMENSION naming its own anonymous block, which holds the drawables it
    // is drawn with, as a dimension on a layer does, when the document gives its facts; those drawables are not drawn flat
    const dimBlocks: BlockDef[] = [];
    const dimOf = new Map<string, { block: string; layout: AnyDimensionLayout; layerName: string }>();
    const inDim = new Set<string>();
    if (dimSource) {
      const byId = new Map(objs.map((o): [string, ObjectInfo] => [o.id, o]));
      const facts = new Map<string, WrittenDimensionFacts>();
      for (const o of objs) {
        if (o.type !== DIMENSION_TYPE || (o.parentId !== null && nested.has(o.parentId))) continue;
        const f = dimSource.dimensionOf(o.id);
        if (f) facts.set(o.id, f);
      }
      const kidsOf = new Map<string, ObjectInfo[]>();
      for (const o of objs) {
        let up = o.parentId;
        for (let depth = 0; up !== null && depth < MAX_ANCESTORS; depth++) {
          if (facts.has(up)) {
            const kids = kidsOf.get(up);
            if (kids) kids.push(o);
            else kidsOf.set(up, [o]);
            break;
          }
          up = byId.get(up)?.parentId ?? null;
        }
      }
      for (const [dimId, f] of facts) {
        const dim = byId.get(dimId);
        if (!dim) continue;
        const kids = kidsOf.get(dimId) ?? [];
        const text = kids.find((o) => o.shape?.kind === "text");
        const textBox = text?.shape ? shapeBounds(text.shape) : null;
        const layout = anyDimensionLayout(f, textBox ? { x: (textBox.x0 + textBox.x1) / 2, y: (textBox.y0 + textBox.y1) / 2 } : null);
        const dimRecord = ctx ? ctx.handles.next() : "";
        const dimBody = new Writer(ctx ? { ...ctx, owner: dimRecord } : null);
        let drawn = 0;
        for (const kid of kids) {
          const shape = kid.shape;
          if (!shape || shape.kind === "image") continue;
          const kidLayer = byClass ? classLayer(kid.className) : "0";
          if (drawObject(dimBody, kid, shape, kidLayer, scale)) {
            drawn++;
            if (byClass) layers.add(kidLayer);
          }
        }
        // a dimension with nothing to draw in its block stays flat, as it was
        if (drawn === 0) continue;
        const dimName = `*D${++dimCount}`;
        dimBlocks.push({ name: dimName, record: dimRecord, body: dimBody, pieces: drawn, layers: new Set(), anonymous: true });
        dimOf.set(dimId, { block: dimName, layout, layerName: byClass ? classLayer(dim.className) : "0" });
        for (const kid of kids) inDim.add(kid.id);
      }
    }
    for (const o of objs) {
      if (o.parentId !== null && nested.has(o.parentId)) continue; // drawn by its nested block
      const n = nested.get(o.id);
      if (n) {
        body.pen = null;
        insert(body, n.block.name, "0", n.at);
        pieces += n.block.pieces;
        for (const l of n.block.layers) layers.add(l);
        continue;
      }
      const shape = o.shape;
      const dim = dimOf.get(o.id);
      if (dim) {
        // the dimension's own drawables, if it has any, count as pieces as they do when drawn flat
        if (shape) pieces++;
        body.pen = null;
        dimensionEntity(body, dim.layerName, dim.block, dim.layout);
        if (byClass) layers.add(dim.layerName);
        continue;
      }
      if (inDim.has(o.id)) {
        // drawn by its dimension's block; it counts as a piece, as a flat one does
        if (shape) pieces++;
        continue;
      }
      if (!shape) continue;
      pieces++;
      if (shape.kind === "image") continue; // a picture is left out, as it is on a layer
      const layerName = byClass ? classLayer(o.className) : "0";
      if (drawObject(body, o, shape, layerName, scale) && byClass) layers.add(layerName);
    }
    if (pieces !== doc.symbolShapes(symbol).length) return null;
    for (const d of dimBlocks) blocks.push(d);
    const block: BlockDef = { name, record, body, pieces, layers };
    blocks.push(block);
    blockCache.set(key, block);
    return block;
  };

  for (const layer of layers) {
    const dxfLayer = dxfNames.get(layer.id) ?? "0";
    const scale = layer.kind === "design" ? layer.scale : 1;
    const objs = doc.objects(layer.id);
    // the symbol instances on this layer that go out as INSERTs: on a design layer only, as a sheet's drawing is seen through its viewport
    const inserts = new Map<string, { block: BlockDef; at: InsertAt }>();
    if (blockMode && layer.kind === "design") {
      for (const obj of objs) {
        if (obj.kind !== "symbol" || obj.shape || obj.symbol === undefined) continue;
        const own = doc.instancePlacement(obj.id);
        const at = own ? insertOf(own, obj.insertion) : null;
        const block = at ? blockOf(obj.symbol, scale, 0) : null;
        if (at && block) inserts.set(obj.id, { block, at });
      }
    }
    // the dimensions of a design layer that go out as DIMENSIONs, and the objects each one is drawn with (its children,
    // groups included): those are written in the dimension's anonymous block, not on the layer
    const dims = new Map<string, { block: string; layout: AnyDimensionLayout; layerName: string }>();
    const within = new Map<string, string>();
    if (dimSource && layer.kind === "design") {
      const byId = new Map(objs.map((o): [string, ObjectInfo] => [o.id, o]));
      const facts = new Map<string, WrittenDimensionFacts>();
      for (const o of objs) {
        if (o.type !== DIMENSION_TYPE || (o.parentId !== null && inserts.has(o.parentId))) continue;
        const f = dimSource.dimensionOf(o.id);
        if (f) facts.set(o.id, f);
      }
      const kidsOf = new Map<string, ObjectInfo[]>();
      for (const o of objs) {
        let up = o.parentId;
        for (let depth = 0; up !== null && depth < MAX_ANCESTORS; depth++) {
          if (facts.has(up)) {
            within.set(o.id, up);
            const kids = kidsOf.get(up);
            if (kids) kids.push(o);
            else kidsOf.set(up, [o]);
            break;
          }
          up = byId.get(up)?.parentId ?? null;
        }
      }
      for (const [dimId, f] of facts) {
        const dim = byId.get(dimId);
        if (!dim) continue;
        const kids = kidsOf.get(dimId) ?? [];
        const text = kids.find((o) => o.shape?.kind === "text");
        const textBox = text?.shape ? shapeBounds(text.shape) : null;
        const layout = anyDimensionLayout(f, textBox ? { x: (textBox.x0 + textBox.x1) / 2, y: (textBox.y0 + textBox.y1) / 2 } : null);
        const record = ctx ? ctx.handles.next() : "";
        const body = new Writer(ctx ? { ...ctx, owner: record } : null);
        let pieces = 0;
        for (const kid of kids) {
          const shape = kid.shape;
          if (!shape || shape.kind === "image") continue;
          const kidLayer = byClass ? classLayer(kid.className) : dxfLayer;
          if (!drawObject(body, kid, shape, kidLayer, scale)) continue;
          pieces++;
          drawnOn.add(kidLayer);
        }
        // a dimension with nothing to draw in its block is left out, as its drawables were before
        if (pieces === 0) continue;
        const name = `*D${++dimCount}`;
        blocks.push({ name, record, body, pieces, layers: new Set(), anonymous: true });
        dims.set(dimId, { block: name, layout, layerName: byClass ? classLayer(dim.className) : dxfLayer });
      }
    }

    for (const obj of objs) {
      const placed = inserts.get(obj.id);
      if (placed) {
        // a file by class puts its entities on their own class layers, so the INSERT goes on layer 0 (a 0 entity takes the INSERT's layer)
        entities.pen = null;
        insert(entities, placed.block.name, byClass ? "0" : dxfLayer, placed.at);
        if (byClass) for (const l of placed.block.layers) drawnOn.add(l);
        else drawnOn.add(dxfLayer);
        continue;
      }
      const dim = dims.get(obj.id);
      if (dim) {
        entities.pen = null;
        dimensionEntity(entities, dim.layerName, dim.block, dim.layout);
        drawnOn.add(dim.layerName);
        continue;
      }
      if (within.has(obj.id)) {
        // drawn by its DIMENSION's block: only its bounds count towards the drawing's extent
        const b = obj.shape && shapeBounds(obj.shape);
        if (b) boxes.push(b);
        continue;
      }
      const shape = obj.shape;
      if (obj.parentId !== null && inserts.has(obj.parentId)) {
        // drawn by its INSERT: only its bounds count towards the drawing's extent
        const b = shape && shapeBounds(shape);
        if (b) boxes.push(b);
        continue;
      }
      if (!shape) continue;
      if (shape.kind === "image") {
        note("picture left out (IMAGE needs its picture file beside the DXF)");
        continue;
      }
      const layerName = byClass ? classLayer(obj.className) : dxfLayer;
      if (!drawObject(entities, obj, shape, layerName, scale)) continue;
      drawnOn.add(layerName);
      const b = shapeBounds(shape);
      if (b) boxes.push(b);
    }
  }
  // the 3D pieces of the objects: a MESH from 2010 and a polyface mesh before, each in its own colour, on the
  // 3D layer beside the object's plan layer
  const model = modelOf(doc, new Set(layers.map((l) => l.id)));
  for (const ml of model.layers) {
    for (const obj of ml.objects) {
      const plan = byClass ? classLayer(obj.className) : dxfNames.get(ml.id) ?? "0";
      const planHidden = byClass ? classLayers.get(obj.className)?.hidden : layers.find((l) => l.id === ml.id)?.visibility === "hidden";
      const layerName = layer3d(plan, planHidden ?? false);
      for (const piece of obj.pieces) {
        if (piece.triangles.length < 9) continue;
        const mesh = polyMeshOf(piece.triangles);
        entities.pen = { rgb: rgbOf(piece.color), mils: null };
        meshEntity(entities, mesh, layerName);
        const b = xyBoundsOf(piece.triangles);
        if (b) boxes.push(b);
      }
    }
  }
  entities.pen = null;
  const ext = unionBounds(boxes) ?? { x0: 0, y0: 0, x1: 1, y1: 1 };

  const tableLayers: { name: string; hidden: boolean; ink?: Ink }[] = [
    ...(byClass ? [...classLayers.values()] : layers.map((layer) => ({ name: dxfNames.get(layer.id) ?? "0", hidden: layer.visibility === "hidden" }))),
    ...layers3d.values(),
  ];
  if (ctx) return modernFile(ctx, entities, ltypes, tableLayers, ext, blocks);

  const header = new Writer()
    .pair(0, "SECTION").pair(2, "HEADER")
    .pair(9, "$ACADVER").pair(1, "AC1009")
    .pair(9, "$INSBASE").pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(9, "$EXTMIN").pair(10, num(ext.x0)).pair(20, num(ext.y0)).pair(30, "0")
    .pair(9, "$EXTMAX").pair(10, num(ext.x1)).pair(20, num(ext.y1)).pair(30, "0")
    .pair(9, "$MEASUREMENT").pair(70, "1")
    .pair(9, "$INSUNITS").pair(70, "4")
    .pair(0, "ENDSEC");

  const tables = new Writer().pair(0, "SECTION").pair(2, "TABLES");
  ltypes.write(tables);
  tables
    .pair(0, "TABLE").pair(2, "LAYER").pair(70, String(tableLayers.length + 1))
    .pair(0, "LAYER").pair(2, "0").pair(70, "0").pair(62, "7").pair(6, "CONTINUOUS");
  for (const layer of tableLayers) {
    const entry = tables
      .pair(0, "LAYER")
      .pair(2, layer.name)
      .pair(70, layer.hidden ? "1" : "0"); // frozen
    layerInk(entry, layer.ink).pair(6, "CONTINUOUS");
  }
  tables
    .pair(0, "ENDTAB")
    .pair(0, "TABLE").pair(2, "STYLE").pair(70, "1")
    .pair(0, "STYLE").pair(2, "STANDARD").pair(70, "0").pair(40, "0").pair(41, "1")
    .pair(50, "0").pair(71, "0").pair(42, "0.2").pair(3, "txt")
    .pair(0, "ENDTAB")
    .pair(0, "ENDSEC");

  const blockSection = new Writer().pair(0, "SECTION").pair(2, "BLOCKS");
  for (const b of blocks) writeBlock(blockSection, b, null);
  blockSection.pair(0, "ENDSEC");

  return [
    ...header.parts(),
    ...tables.parts(),
    ...blockSection.parts(),
    ...new Writer().pair(0, "SECTION").pair(2, "ENTITIES").parts(),
    ...entities.parts(),
    ...new Writer().pair(0, "ENDSEC").pair(0, "EOF").parts(),
  ];
}

/**
 * The options exportDxf and exportDxfParts take. `report`, when given, counts what the file leaves out or
 * writes in a simpler form, by reason (the planner reads it in the check and the app's export note).
 */
interface DxfOptions {
  layerIds?: string[];
  layersFrom?: "layers" | "classes";
  version?: DxfVersion;
  report?: Record<string, number>;
  /** symbols go out as BLOCKs and INSERTs ("blocks", the default), or flat, each drawable where it sits ("flat") */
  symbols?: "blocks" | "flat";
}

/** A symbol definition written as a BLOCK: its name, its record (from R2000 on), its entities and what they are on. */
interface BlockDef {
  name: string;
  record: string;
  body: Writer;
  /** the drawables the definition has, counted as symbolShapes counts them (a nested block's included) */
  pieces: number;
  /** by class: the DXF layers its entities are on (0 included); by layer: none, its entities are on the INSERT's layer */
  layers: Set<string>;
  /** a dimension's own block (*D1, *D2 ...), which AutoCAD flags as anonymous; a symbol's block is not */
  anonymous?: boolean;
}

/** How deep symbols may nest as blocks, as symbolShapes goes. */
const MAX_NESTED = 8;
/** How many parents up a dimension's drawables are looked for under it (a group inside a group, at most). */
const MAX_ANCESTORS = 16;

/** An INSERT of a block on a layer: the layer's name, the block's name and where it sits. */
function insert(w: Writer, name: string, layer: string, at: InsertAt): void {
  start(w, "INSERT", layer, null, "AcDbBlockReference")
    .pair(2, name).pair(10, preciseNum(at.x)).pair(20, preciseNum(at.y)).pair(30, "0")
    .pair(41, preciseNum(at.sx)).pair(42, preciseNum(at.sy)).pair(43, "1").pair(50, preciseNum(at.rot));
}

/** A dimension's DIMENSION entity on a layer, naming its anonymous block: the entity's own groups, then dimensionPairs. */
function dimensionEntity(w: Writer, layer: string, block: string, layout: AnyDimensionLayout): void {
  start(w, "DIMENSION", layer, null);
  for (const [code, value] of dimensionPairs(layout, block, w.ctx !== null)) w.pair(code, value);
}

/**
 * A BLOCK and its ENDBLK around its entities. R12 has no handles; from 2000 on the BLOCK and ENDBLK have handles and
 * the block record as their owner (330), as the file's own entities do.
 */
function writeBlock(w: Writer, b: BlockDef, ctx: Ctx | null): void {
  const flag = b.anonymous ? "1" : "0";
  if (ctx) {
    w.pair(0, "BLOCK").pair(5, ctx.handles.next()).pair(330, b.record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockBegin").pair(2, b.name).pair(70, flag).pair(10, "0").pair(20, "0").pair(30, "0").pair(3, b.name);
    w.append(b.body);
    w.pair(0, "ENDBLK").pair(5, ctx.handles.next()).pair(330, b.record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockEnd");
    return;
  }
  w.pair(0, "BLOCK").pair(8, "0").pair(2, b.name).pair(70, flag).pair(10, "0").pair(20, "0").pair(30, "0").pair(3, b.name);
  w.append(b.body);
  w.pair(0, "ENDBLK").pair(8, "0");
}

/** The state a file of a version after R12 needs, or null for R12. */
function modernCtx(version: DxfVersion): Ctx | null {
  if (version === "r12") return null;
  const handles = new Handles();
  // the first handle is the *Model_Space block record, which owns every entity
  return { version, handles, owner: handles.next() };
}

/** A symbol-table name: R12's rule, or the version's rule for a file after R12. */
function symbolName(raw: string, taken: Set<string>, ctx: Ctx | null): string {
  return ctx ? modernName(raw, taken, ctx.version) : uniqueName(raw, taken);
}

/**
 * A file of a version after R12: the header with $HANDSEED, an empty CLASSES section, the symbol tables,
 * the two paper and model blocks, the entities and the root OBJECTS dictionary. Its handles are numbered
 * as they are used, so $HANDSEED is taken last.
 */
function modernFile(ctx: Ctx, entities: Writer, ltypes: LineTypes, tableLayers: { name: string; hidden: boolean; ink?: Ink }[], ext: BBox, blockDefs: BlockDef[]): string[] {
  const { handles, owner: modelRecord } = ctx;
  const paperRecord = handles.next();
  const tables = new Writer(ctx).pair(0, "SECTION").pair(2, "TABLES");

  const vport = handles.next();
  openTable(tables, "VPORT", vport, 1);
  tableEntry(tables, "VPORT", handles.next(), vport, "AcDbViewportTableRecord", "*Active")
    .pair(70, "0").pair(10, "0").pair(20, "0").pair(11, "1").pair(21, "1")
    .pair(12, "0").pair(22, "0").pair(13, "0").pair(23, "0").pair(14, "0.5").pair(24, "0.5")
    .pair(15, "1").pair(25, "1").pair(16, "0").pair(26, "0").pair(36, "1")
    .pair(17, "0").pair(27, "0").pair(37, "0").pair(40, "100").pair(41, "1")
    .pair(42, "50").pair(43, "0").pair(44, "0").pair(50, "0").pair(51, "0")
    .pair(71, "0").pair(72, "100").pair(73, "1").pair(74, "3").pair(75, "1")
    .pair(76, "0").pair(77, "0").pair(78, "0");
  endTable(tables);

  const ltypeTable = handles.next();
  const defs = ltypes.definitions();
  openTable(tables, "LTYPE", ltypeTable, defs.length + 3);
  ltypeEntry(tables, handles.next(), ltypeTable, "ByBlock", "", []);
  ltypeEntry(tables, handles.next(), ltypeTable, "ByLayer", "", []);
  ltypeEntry(tables, handles.next(), ltypeTable, "Continuous", "Solid line", []);
  for (const d of defs) ltypeEntry(tables, handles.next(), ltypeTable, d.name, tables.str(d.label), d.dashes);
  endTable(tables);

  const layerTable = handles.next();
  openTable(tables, "LAYER", layerTable, tableLayers.length + 1);
  tableEntry(tables, "LAYER", handles.next(), layerTable, "AcDbLayerTableRecord", "0")
    .pair(70, "0").pair(62, "7").pair(6, "CONTINUOUS");
  for (const layer of tableLayers) {
    const entry = tableEntry(tables, "LAYER", handles.next(), layerTable, "AcDbLayerTableRecord", layer.name)
      .pair(70, layer.hidden ? "1" : "0"); // frozen
    layerInk(entry, layer.ink).pair(6, "CONTINUOUS");
  }
  endTable(tables);

  const styleTable = handles.next();
  openTable(tables, "STYLE", styleTable, 1);
  tableEntry(tables, "STYLE", handles.next(), styleTable, "AcDbTextStyleTableRecord", "Standard")
    .pair(70, "0").pair(40, "0").pair(41, "1").pair(50, "0").pair(71, "0").pair(42, "0.2").pair(3, "txt");
  endTable(tables);

  const viewTable = handles.next();
  openTable(tables, "VIEW", viewTable, 0);
  endTable(tables);

  const ucsTable = handles.next();
  openTable(tables, "UCS", ucsTable, 0);
  endTable(tables);

  const appTable = handles.next();
  openTable(tables, "APPID", appTable, 1);
  tableEntry(tables, "APPID", handles.next(), appTable, "AcDbRegAppTableRecord", "ACAD").pair(70, "0");
  endTable(tables);

  const dimTable = handles.next();
  openTable(tables, "DIMSTYLE", dimTable, 1, "AcDbDimStyleTable");
  // a dimension style's handle is group 105, not 5
  tables.pair(0, "DIMSTYLE").pair(105, handles.next()).pair(330, dimTable)
    .pair(100, "AcDbSymbolTableRecord").pair(100, "AcDbDimStyleTableRecord")
    .pair(2, "Standard").pair(70, "0");
  endTable(tables);

  const blockTable = handles.next();
  openTable(tables, "BLOCK_RECORD", blockTable, 2 + blockDefs.length);
  tableEntry(tables, "BLOCK_RECORD", modelRecord, blockTable, "AcDbBlockTableRecord", "*Model_Space").pair(70, "0");
  tableEntry(tables, "BLOCK_RECORD", paperRecord, blockTable, "AcDbBlockTableRecord", "*Paper_Space").pair(70, "0");
  for (const b of blockDefs) tableEntry(tables, "BLOCK_RECORD", b.record, blockTable, "AcDbBlockTableRecord", b.name).pair(70, b.anonymous ? "1" : "0");
  endTable(tables);
  tables.pair(0, "ENDSEC");

  const blocks = new Writer(ctx).pair(0, "SECTION").pair(2, "BLOCKS");
  for (const [name, record] of [["*Model_Space", modelRecord], ["*Paper_Space", paperRecord]] as const) {
    blocks.pair(0, "BLOCK").pair(5, handles.next()).pair(330, record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockBegin").pair(2, name).pair(70, "0");
    blocks.pair(0, "ENDBLK").pair(5, handles.next()).pair(330, record).pair(100, "AcDbEntity").pair(8, "0")
      .pair(100, "AcDbBlockEnd");
  }
  for (const b of blockDefs) writeBlock(blocks, b, ctx);
  blocks.pair(0, "ENDSEC");

  const rootDict = handles.next();
  const groupDict = handles.next();
  const objects = new Writer(ctx).pair(0, "SECTION").pair(2, "OBJECTS")
    .pair(0, "DICTIONARY").pair(5, rootDict).pair(330, "0").pair(100, "AcDbDictionary")
    .pair(3, "ACAD_GROUP").pair(350, groupDict)
    .pair(0, "DICTIONARY").pair(5, groupDict).pair(330, rootDict).pair(100, "AcDbDictionary")
    .pair(0, "ENDSEC");

  // $HANDSEED comes last: every handle is taken by now
  const header = new Writer(ctx)
    .pair(0, "SECTION").pair(2, "HEADER")
    .pair(9, "$ACADVER").pair(1, MARKERS[ctx.version])
    .pair(9, "$HANDSEED").pair(5, handles.seed())
    .pair(9, "$INSBASE").pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(9, "$EXTMIN").pair(10, num(ext.x0)).pair(20, num(ext.y0)).pair(30, "0")
    .pair(9, "$EXTMAX").pair(10, num(ext.x1)).pair(20, num(ext.y1)).pair(30, "0")
    .pair(9, "$DWGCODEPAGE").pair(3, "ANSI_1252")
    .pair(9, "$MEASUREMENT").pair(70, "1")
    .pair(9, "$INSUNITS").pair(70, "4")
    .pair(0, "ENDSEC");

  return [
    ...header.parts(),
    ...new Writer(ctx).pair(0, "SECTION").pair(2, "CLASSES").pair(0, "ENDSEC").parts(),
    ...tables.parts(),
    ...blocks.parts(),
    ...new Writer(ctx).pair(0, "SECTION").pair(2, "ENTITIES").parts(),
    ...entities.parts(),
    ...new Writer(ctx).pair(0, "ENDSEC").parts(),
    ...objects.parts(),
    ...new Writer().pair(0, "EOF").parts(),
  ];
}

/**
 * A layer's colour and weight: colour 7 when it has none. A file after R12 also has the exact colour (420)
 * and the weight (370) when the pen has one.
 */
function layerInk(w: Writer, ink?: Ink): Writer {
  return ink ? inkPairs(w, ink) : w.pair(62, "7");
}

/**
 * An entity's or layer's colour and weight. 62 is the nearest AutoCAD index colour in every version;
 * from 2000 on 420 gives the exact colour and 370 the weight, in hundredths of a millimetre.
 */
function inkPairs(w: Writer, ink: Ink): Writer {
  w.pair(62, String(aciOf(ink.rgb)));
  if (w.ctx) {
    w.pair(420, String(ink.rgb));
    if (ink.mils !== null) w.pair(370, String(weightOf(ink.mils)));
  }
  return w;
}

/** A line weight in mils as DXF's weight (370): the nearest weight DXF has, in hundredths of a millimetre. */
function weightOf(mils: number): number {
  const want = mils * MILS_TO_HUNDREDTHS;
  return LINE_WEIGHTS.reduce((best, w) => (Math.abs(w - want) < Math.abs(best - want) ? w : best));
}

const aciCache = new Map<number, number>();

/**
 * The AutoCAD index colour nearest a colour. Index 7 is the colour of paper, black or white by the
 * background, so black and white both take 7 and no other index is picked for them.
 */
function aciOf(rgb: number): number {
  if (rgb === 0 || rgb === 0xffffff) return 7;
  const hit = aciCache.get(rgb);
  if (hit !== undefined) return hit;
  const r = (rgb >> 16) & 0xff;
  const g = (rgb >> 8) & 0xff;
  const b = rgb & 0xff;
  let best = 1;
  let bestDistance = Infinity;
  for (let i = 1; i <= 255; i++) {
    if (i === 7) continue;
    const c = aciColor(i);
    const d = (((c >> 16) & 0xff) - r) ** 2 + (((c >> 8) & 0xff) - g) ** 2 + ((c & 0xff) - b) ** 2;
    if (d < bestDistance) {
      best = i;
      bestDistance = d;
    }
  }
  aciCache.set(rgb, best);
  return best;
}

/** Opens a symbol table with its own handle; a dimension style table adds its subclass marker. */
function openTable(w: Writer, name: string, handle: string, count: number, extraSub?: string): void {
  w.pair(0, "TABLE").pair(2, name).pair(5, handle).pair(330, "0")
    .pair(100, "AcDbSymbolTable").pair(70, String(count));
  if (extraSub) w.pair(100, extraSub);
}

/** Starts a record of a symbol table: its type, handle, owning table and name. */
function tableEntry(w: Writer, type: string, handle: string, owner: string, sub: string, name: string): Writer {
  return w.pair(0, type).pair(5, handle).pair(330, owner)
    .pair(100, "AcDbSymbolTableRecord").pair(100, sub).pair(2, name);
}

function endTable(w: Writer): void {
  w.pair(0, "ENDTAB");
}

/** A linetype record: its name, description, total length and dashes (positive) and gaps (negative). */
function ltypeEntry(w: Writer, handle: string, owner: string, name: string, desc: string, dashes: number[]): void {
  const total = dashes.reduce((a, b) => a + b, 0);
  tableEntry(w, "LTYPE", handle, owner, "AcDbLinetypeTableRecord", name)
    .pair(70, "0").pair(3, desc).pair(72, "65").pair(73, String(dashes.length)).pair(40, num(total));
  dashes.forEach((v, i) => w.pair(49, num(i % 2 === 0 ? v : -v)).pair(74, "0"));
}

/** Accumulates DXF group code / value pairs. A file after R12 is given its context. */
class Writer {
  private readonly lines: string[] = [];

  /** the pen of the object being written, set before each object is emitted; null when it has none */
  pen: Ink | null = null;

  constructor(readonly ctx: Ctx | null = null) {}

  pair(code: number, value: string): this {
    this.lines.push(String(code), value);
    return this;
  }

  /** Adds another writer's pairs after these, as they are (its handles and owners are already its own). */
  append(other: Writer): this {
    this.lines.push(...other.lines);
    return this;
  }

  /** Group 1 text as this file stores it. */
  str(s: string): string {
    return this.ctx ? fitText(s, this.ctx.version) : dxfString(s);
  }

  /** The pairs as text, one line each and a newline after the last; in pieces, so a big file is never one string. */
  parts(): string[] {
    const parts = joinParts(this.lines, "\n");
    if (parts.length) parts[parts.length - 1] += "\n";
    return parts;
  }
}

/**
 * LTYPE entries for the dash styles in use. R12 has no per-entity linetype
 * scale, so each style gets one entry per layer scale, with its dashes in
 * world millimetres (VW stores them in paper inches).
 */
class LineTypes {
  private readonly styles: Map<number, LineType>;
  private readonly defs = new Map<string, { name: string; label: string; dashes: number[] }>();
  private readonly taken = new Set<string>(["continuous", "bylayer", "byblock"]);

  constructor(doc: VwxDocument, private readonly ctx: Ctx | null) {
    this.styles = new Map(doc.lineTypes().map((t): [number, LineType] => [t.style, t]));
  }

  /** LTYPE name for an object's line style on a layer at 1:scale; null for solid lines. */
  nameFor(lineStyle: number, scale: number): string | null {
    const t = lineStyle < 0 ? this.styles.get(lineStyle) : undefined;
    if (!t || t.dashes.length === 0) return null;
    const key = `${lineStyle}@${scale}`;
    let def = this.defs.get(key);
    if (!def) {
      def = {
        name: symbolName(`${t.name} 1-${scale}`, this.taken, this.ctx),
        label: `${t.name} at 1:${scale}`,
        dashes: t.dashes.map((v) => v * MM_PER_INCH * scale),
      };
      this.defs.set(key, def);
    }
    return def.name;
  }

  /** The dash styles in use, in the order they were first named. */
  definitions(): { name: string; label: string; dashes: number[] }[] {
    return [...this.defs.values()];
  }

  write(w: Writer): void {
    w.pair(0, "TABLE").pair(2, "LTYPE").pair(70, String(this.defs.size + 1))
      .pair(0, "LTYPE").pair(2, "CONTINUOUS").pair(70, "0").pair(3, "Solid line")
      .pair(72, "65").pair(73, "0").pair(40, "0");
    for (const d of this.defs.values()) {
      const total = d.dashes.reduce((a, b) => a + b, 0);
      w.pair(0, "LTYPE").pair(2, d.name).pair(70, "0").pair(3, dxfString(d.label))
        .pair(72, "65").pair(73, String(d.dashes.length)).pair(40, num(total));
      // dashes are positive, gaps negative
      d.dashes.forEach((v, i) => w.pair(49, num(i % 2 === 0 ? v : -v)));
    }
    w.pair(0, "ENDTAB");
  }
}

/**
 * Starts an entity: its type, then for a file after R12 its handle, owner and subclass, then its layer, its
 * line type for dashed objects, and its colour and weight when the object has a pen (`pen`).
 */
function start(w: Writer, type: string, layer: string, ltype: string | null, subclass?: string): Writer {
  w.pair(0, type);
  if (w.ctx) w.pair(5, w.ctx.handles.next()).pair(330, w.ctx.owner).pair(100, "AcDbEntity");
  w.pair(8, layer);
  if (ltype) w.pair(6, ltype);
  if (w.pen) inkPairs(w, w.pen);
  if (subclass) sub(w, subclass);
  return w;
}

/** A subclass marker (group 100), which only a file after R12 has. */
function sub(w: Writer, name: string): void {
  if (w.ctx) w.pair(100, name);
}

/** Writes one entity for a shape. Returns false when nothing was written. */
function emit(w: Writer, s: Shape, layer: string, ltype: string | null): boolean {
  switch (s.kind) {
    case "locus": {
      const p = s.points[0];
      if (!p) return false;
      start(w, "POINT", layer, null, "AcDbPoint").pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
      return true;
    }
    case "line": {
      if (s.points.length < 2) return false;
      const [a, b] = s.points;
      start(w, "LINE", layer, ltype, "AcDbLine")
        .pair(10, num(a.x)).pair(20, num(a.y)).pair(30, "0")
        .pair(11, num(b.x)).pair(21, num(b.y)).pair(31, "0");
      return true;
    }
    case "rect":
      return polyline(w, s.points, s.closed, layer, ltype);
    case "polygon": {
      // a rounded rectangle is its outline with a quarter-turn bulge at each corner, where its corners are round
      const rr = s.roundRect ? roundRectLoop(s.roundRect.corners, s.roundRect.rx, s.roundRect.ry) : null;
      if (rr) return polyline(w, rr.points, true, layer, ltype, rr.bulges);
      return polyline(w, s.points, s.closed, layer, ltype);
    }
    case "polyline": {
      // a smooth open polyline is one spline from 2000 on; R12 and the curves a spline can't say stay their points
      const sp = w.ctx ? smoothSpline(s) : null;
      if (sp) return spline(w, sp, layer, ltype);
      return polyline(w, s.points, s.closed, layer, ltype);
    }
    case "arc":
      return arc(w, s, layer, ltype);
    case "text":
      return text(w, s, layer);
    default:
      return false;
  }
}

/**
 * A polyline. `bulges`, when given, is the arc on each edge leaving a vertex (0 for a straight edge): LWPOLYLINE's
 * 42, or a VERTEX's 42 in R12.
 */
function polyline(w: Writer, pts: readonly Pt[], closed: boolean, layer: string, ltype: string | null, bulges?: readonly number[]): boolean {
  if (pts.length < 2) return false;
  if (w.ctx) {
    // a file after R12 has LWPOLYLINE: its vertex count, its flags, then one 10/20 pair per vertex (and its bulge)
    start(w, "LWPOLYLINE", layer, ltype, "AcDbPolyline").pair(90, String(pts.length)).pair(70, closed ? "1" : "0");
    pts.forEach((p, i) => {
      w.pair(10, num(p.x)).pair(20, num(p.y));
      if (bulges?.[i]) w.pair(42, num(bulges[i]));
    });
    return true;
  }
  start(w, "POLYLINE", layer, ltype).pair(66, "1")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(70, closed ? "1" : "0");
  pts.forEach((p, i) => {
    w.pair(0, "VERTEX").pair(8, layer).pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
    if (bulges?.[i]) w.pair(42, num(bulges[i]));
  });
  w.pair(0, "SEQEND").pair(8, layer);
  return true;
}

/**
 * A HATCH with a solid fill (from 2000 on), its boundary loops as polyline paths with their bulges. The loop with
 * the outermost flag (92 bit 16) is the outline; the others are holes. The writer puts it before the outline.
 */
function hatch(w: Writer, loops: readonly Loop[], layer: string): void {
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, "SOLID").pair(70, "1").pair(71, "0");
  boundary(w, loops);
  // no pattern (75 normal style), a predefined pattern (76 1, which SOLID is), and no seed points
  w.pair(75, "0").pair(76, "1").pair(98, "0");
}

/** A HATCH's boundary loops (91 and each loop), shared by the solid, pattern and gradient HATCHes. */
function boundary(w: Writer, loops: readonly Loop[]): void {
  w.pair(91, String(loops.length));
  for (const loop of loops) {
    // a polyline path (92 bit 2) that is external (bit 1), outermost (bit 16) for the outline; 72 says it has bulges
    w.pair(92, loop.outer ? "19" : "3").pair(72, "1").pair(73, "1").pair(93, String(loop.points.length));
    loop.points.forEach((p, i) => w.pair(10, num(p.x)).pair(20, num(p.y)).pair(42, num(loop.bulges[i] ?? 0)));
  }
}

/**
 * A HATCH drawn with one line family of a named hatch (from 2000 on): a user-defined pattern (76 0), so its line is in
 * the entity at scale 1 and angle 0, in the drawing's own coordinates. Its boundary is the object's loops. `name` is the
 * hatch's name, which AutoCAD does not look up for a user-defined pattern.
 */
function patternHatch(w: Writer, loops: readonly Loop[], layer: string, name: string, line: PatternLineDxf): void {
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, name).pair(70, "0").pair(71, "0");
  boundary(w, loops);
  w.pair(75, "0").pair(76, "0").pair(52, "0").pair(41, "1").pair(77, "0").pair(78, "1");
  w.pair(53, preciseNum(line.angle)).pair(43, preciseNum(line.base.x)).pair(44, preciseNum(line.base.y)).pair(45, preciseNum(line.offset.x)).pair(46, preciseNum(line.offset.y));
  w.pair(79, String(line.dashes.length));
  for (const d of line.dashes) w.pair(49, preciseNum(d));
  w.pair(98, "0");
}

/**
 * A HATCH with a gradient (from 2004 on): 450 1 for a gradient, 452 0 for its two colours (453 2), each colour at 463 0
 * or 1 with its index (63) and its exact colour (421), its angle in radians (460), and its name (470). The boundary is
 * the object's loops, as the solid HATCH has them; the gradient's groups follow the seed points, where ezdxf and AutoCAD read them.
 */
function gradientHatch(w: Writer, loops: readonly Loop[], layer: string, g: DxfGradient): void {
  const rgb1 = rgbOf(g.colour1.color);
  const rgb2 = rgbOf(g.colour2.color);
  start(w, "HATCH", layer, null, "AcDbHatch")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(2, "SOLID").pair(70, "1").pair(71, "0");
  boundary(w, loops);
  w.pair(75, "0").pair(76, "1").pair(98, "0");
  // the gradient's groups come last in the entity, after the seed points, as AutoCAD writes them
  w.pair(450, "1").pair(451, "0").pair(460, preciseNum(g.angle)).pair(461, "0").pair(452, "0").pair(453, "2");
  w.pair(463, "0").pair(63, String(aciOf(rgb1))).pair(421, String(rgb1));
  w.pair(463, "1").pair(63, String(aciOf(rgb2))).pair(421, String(rgb2));
  w.pair(470, g.name);
}

/** A hatch's name in the file: its resource's name with letters, digits and "_$-" (AutoCAD's), and "-n" for its nth family. */
function patternName(raw: string, n: number): string {
  const base = raw.replace(/[^A-Za-z0-9_$-]/g, "_").slice(0, 200) || "HATCH";
  return n === 0 ? base : `${base}-${n}`;
}

/**
 * A 3D piece as a MESH (from 2010: its shared corners and faces, in a subdivision cage of level 0), or before that
 * as a polyface mesh: a POLYLINE with flag 64, a VERTEX per corner (flags 192) and a face record per triangle
 * (flags 128, with 1-based corner numbers).
 */
function meshEntity(w: Writer, m: PolyMesh, layer: string): void {
  const count = m.xyz.length / 3;
  if (w.ctx && Number(w.ctx.version) >= 2010) {
    start(w, "MESH", layer, null, "AcDbSubDMesh").pair(71, "2").pair(72, "0").pair(91, "0").pair(92, String(count));
    for (let i = 0; i < m.xyz.length; i += 3) w.pair(10, num(m.xyz[i])).pair(20, num(m.xyz[i + 1])).pair(30, num(m.xyz[i + 2]));
    // the face list: each face as its size (3) and its corners, the whole list's length first
    w.pair(93, String(4 * m.faces.length));
    for (const [a, b, c] of m.faces) w.pair(90, "3").pair(90, String(a)).pair(90, String(b)).pair(90, String(c));
    // no edges and no creases are listed: their counts (94, 95) are 0
    w.pair(94, "0").pair(95, "0");
    return;
  }
  start(w, "POLYLINE", layer, null, w.ctx ? "AcDbPolyFaceMesh" : undefined).pair(66, "1")
    .pair(10, "0").pair(20, "0").pair(30, "0")
    .pair(70, "64").pair(71, String(count)).pair(72, String(m.faces.length));
  for (let i = 0; i < m.xyz.length; i += 3) {
    start(w, "VERTEX", layer, null, "AcDbVertex");
    sub(w, "AcDbPolyFaceMeshVertex");
    w.pair(10, num(m.xyz[i])).pair(20, num(m.xyz[i + 1])).pair(30, num(m.xyz[i + 2])).pair(70, "192");
  }
  for (const [a, b, c] of m.faces) {
    start(w, "VERTEX", layer, null, "AcDbFaceRecord");
    w.pair(10, "0").pair(20, "0").pair(30, "0").pair(70, "128")
      .pair(71, String(a + 1)).pair(72, String(b + 1)).pair(73, String(c + 1));
  }
  start(w, "SEQEND", layer, null);
}

/**
 * A smooth open polyline as a SPLINE (from 2000 on): its degree, its knots and its control points, as Rodeo draws
 * the curve (see smoothSpline). A planar spline (70 bit 3 is 8) with no weights.
 */
function spline(w: Writer, sp: { control: readonly Pt[]; degree: number; knots: readonly number[] }, layer: string, ltype: string | null): boolean {
  start(w, "SPLINE", layer, ltype, "AcDbSpline")
    .pair(210, "0").pair(220, "0").pair(230, "1")
    .pair(70, "8").pair(71, String(sp.degree)).pair(72, String(sp.knots.length)).pair(73, String(sp.control.length)).pair(74, "0");
  for (const k of sp.knots) w.pair(40, num(k));
  for (const p of sp.control) w.pair(10, num(p.x)).pair(20, num(p.y)).pair(30, "0");
  return true;
}

function arc(w: Writer, s: Shape, layer: string, ltype: string | null): boolean {
  const c = s.center;
  if (!c || s.rx === undefined || s.ry === undefined) return false;
  const rx = Math.abs(s.rx);
  const ry = Math.abs(s.ry);
  const a0 = s.startAngle ?? 0;
  const sweep = s.sweepAngle ?? 0;
  if (sweep === 0) return false;
  const full = Math.abs(sweep) >= 360;
  const circular = Math.abs(rx - ry) <= 1e-6 * Math.max(rx, ry, 1);

  if (circular && full) {
    start(w, "CIRCLE", layer, ltype, "AcDbCircle").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(40, num(rx));
    return true;
  }
  if (circular) {
    // DXF ARCs run counter-clockwise from start to end, so a negative sweep is written reversed.
    const lo = sweep > 0 ? a0 : a0 + sweep;
    const hi = lo + Math.abs(sweep);
    start(w, "ARC", layer, ltype, "AcDbCircle").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(40, num(rx));
    sub(w, "AcDbArc");
    w.pair(50, num(normDeg(lo))).pair(51, num(normDeg(hi)));
    return true;
  }
  if (w.ctx && Math.min(rx, ry) > 0) {
    // a file after R12 has ELLIPSE, which takes the major axis, the ratio and the parameters in radians
    const f = ellipseFrame(rx, ry, a0, sweep, full);
    start(w, "ELLIPSE", layer, ltype, "AcDbEllipse").pair(10, num(c.x)).pair(20, num(c.y)).pair(30, "0")
      .pair(11, num(f.major.x)).pair(21, num(f.major.y)).pair(31, "0")
      .pair(40, num(f.ratio)).pair(41, num(f.start)).pair(42, num(f.end));
    return true;
  }
  // R12 has no elliptical arc: approximate it with a polyline (closed when the ellipse is complete).
  const total = full ? Math.sign(sweep) * 360 : sweep;
  const count = full ? ELLIPSE_SEGMENTS : ELLIPSE_SEGMENTS + 1;
  const pts: Pt[] = [];
  for (let i = 0; i < count; i++) {
    pts.push(arcPoint(c, rx, ry, a0 + (total * i) / ELLIPSE_SEGMENTS));
  }
  return polyline(w, pts, full, layer, ltype);
}

function text(w: Writer, s: Shape, layer: string): boolean {
  const laid = textBaselines(s);
  if (laid) {
    // a text with several lines is one MTEXT from 2000 on
    if (w.ctx && laid.lines.length > 1 && s.anchor) return mtext(w, s, laid, layer);
    // R12 TEXT: height is the cap height (about 0.72 of the em); a justified
    // line is placed by its alignment point (11/21) with 72 = 1 centre, 2 right.
    // Rodeo lays each line out from its own baseline, so its vertical alignment (73) is the baseline's, 0.
    const just = laid.hAlign === 2 ? 1 : laid.hAlign === 3 ? 2 : 0;
    let emitted = false;
    for (const { text: raw, at } of laid.lines) {
      const value = w.str(raw);
      if (value === "") continue;
      textEntity(w, layer, at, laid.size * 0.72, value, laid.angle, just);
      emitted = true;
    }
    return emitted;
  }
  const b = s.bbox;
  if (!b || !s.text) return false;
  const h = (b.y1 - b.y0) || 1;
  const lines = s.text.split(/\r\n|\r|\n/);
  const size = (h / Math.max(1, lines.length)) * 0.8;
  let emitted = false;
  // First line sits at the top of the box, as in svg.py; later lines step down by one size.
  for (const [i, raw] of lines.entries()) {
    const value = w.str(raw);
    if (value === "") continue;
    textEntity(w, layer, { x: b.x0, y: b.y1 - size * (i + 1) }, size, value, 0, 0);
    emitted = true;
  }
  return emitted;
}

/**
 * A several-line text as one MTEXT (from 2000 on): its lines joined by \P, its attachment point (71: 1 to 9, top,
 * middle or bottom row by left, centre or right column) at the anchor, its height (40) as the TEXT's, and its
 * direction (11, 21) from the angle. Its text goes in pieces of 250 characters (groups 3, then 1 for the last).
 */
function mtext(w: Writer, s: Shape, laid: NonNullable<ReturnType<typeof textBaselines>>, layer: string): boolean {
  const at = s.anchor;
  if (!at || !laid.lines.some((l) => l.text !== "")) return false;
  const version = w.ctx!.version;
  // a top, middle or bottom row (1 to 3) by the vertical alignment; Rodeo's 1 and 2 are the top
  const vAlign = s.vAlign ?? 1;
  const row = vAlign === 3 ? 2 : vAlign >= 4 ? 3 : 1;
  const column = laid.hAlign === 2 ? 2 : laid.hAlign === 3 ? 3 : 1;
  const body = laid.lines.map((l) => mtextText(l.text, version)).join("\\P");
  const pieces: string[] = [];
  for (let i = 0; i < body.length; i += 250) pieces.push(body.slice(i, i + 250));
  start(w, "MTEXT", layer, null, "AcDbMText")
    .pair(10, num(at.x)).pair(20, num(at.y)).pair(30, "0")
    .pair(40, num(laid.size * 0.72)).pair(41, "0").pair(71, String((row - 1) * 3 + column)).pair(72, "1");
  pieces.slice(0, -1).forEach((p) => w.pair(3, p));
  w.pair(1, pieces[pieces.length - 1]);
  const rad = (laid.angle * Math.PI) / 180;
  w.pair(11, num(Math.cos(rad))).pair(21, num(Math.sin(rad))).pair(31, "0");
  return true;
}

/**
 * MTEXT's text as the version stores it: a brace is written with its backslash (\{ and \}), a backslash as \\ (or
 * \U+005C before 2007, where it is escaped with the rest), and any other character as the version's own form.
 */
function mtextText(s: string, version: DxfVersion): string {
  let out = "";
  for (const ch of s) {
    if (ch === "{" || ch === "}") out += `\\${ch}`;
    else if (ch === "\\") out += escapesText(version) ? "\\U+005C" : "\\\\";
    else out += encodeChar(ch, version);
  }
  return out;
}

/** One TEXT entity. A file after R12 always gives the alignment point and repeats the subclass marker after it. */
function textEntity(w: Writer, layer: string, at: Pt, size: number, value: string, angle: number, just: number): void {
  start(w, "TEXT", layer, null, "AcDbText")
    .pair(10, num(at.x)).pair(20, num(at.y)).pair(30, "0")
    .pair(40, num(size)).pair(1, value);
  if (angle) w.pair(50, num(angle));
  if (just) w.pair(72, String(just));
  if (just || w.ctx) w.pair(11, num(at.x)).pair(21, num(at.y)).pair(31, "0");
  sub(w, "AcDbText");
}

/** Layer or line type name for DXF: sanitized, capped, and unique (case-insensitively) within the file. */
function uniqueName(raw: string, taken: Set<string>): string {
  const base = raw.replace(/[^A-Za-z0-9_-]/g, "_") || "LAYER";
  let name = base.slice(0, MAX_LAYER_NAME);
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = `_${n}`;
    name = base.slice(0, MAX_LAYER_NAME - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** Group 1 text: no control characters or line breaks, capped at the R12 length. */
function dxfString(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, MAX_TEXT);
}

function normDeg(d: number): number {
  return ((d % 360) + 360) % 360;
}

/** Up to 6 decimals, trailing zeros stripped. */
function num(v: number): string {
  if (!Number.isFinite(v)) return "0";
  let s = v.toFixed(6);
  if (s.includes(".")) s = s.replace(/0+$/, "").replace(/\.$/, "");
  return s === "-0" ? "0" : s;
}
