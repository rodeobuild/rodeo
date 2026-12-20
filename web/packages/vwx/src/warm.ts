// vwx.wasm's warm-up (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up drawing (a blank one
// in mm with two Marionette nodes, a wire between them, a rectangle, and a sheet holding a viewport of the design layer),
// held in the module and read by the ops that read a held drawing: its tree (viewportIds, 1106), the Marionette reads
// (1160 to 1163), the object index (1092, 1090), viewports and their styles (1100, 1101) and resources (1110). Answers
// are dropped. A program that warms the module (the editor, once a drawing is shown: web/src/app/formatWarm.ts's
// warmDrawingReads) finds that code compiled, and optimised where it ran long enough (WasmSlot.hot). Made up here, from
// no file; never the user's drawing.
//
// The drawing is made through the session (blankTemplate, addPluginObject, setPluginDrawing, createLayer, createViewport):
// about 20 ms the first time on a page, so makeWarmDrawing makes it a step at a time (each step one or two edits, 0.5 to
// 4 ms), for a caller to run in idle moments; warmDrawing makes it at once.

import { Session } from "./edit.ts";
import { blankTemplate } from "./blank.ts";
import { CLOSE } from "./heldModel.ts";
import { marionetteFlat, marionetteInModule } from "./marionette.ts";
import { PLAIN_CALL_OP, plainCallInput } from "./meshPlace.ts";
import { Model } from "./model.ts";
import { wasm } from "./wasm.ts";

export { wasm } from "./wasm.ts";
export { hasMarionetteFormats } from "./marionette.ts";

/** The id the warm-up calls hold their drawing under (any number: a warming worker's instance holds nothing else). */
const WARM_ID = 0x7fff_0001;
/** held_doc.rs's openRecords (704); close is CLOSE (701) */
const OPEN_RECORDS = 704;
const VIEWPORT_IDS = 1106;
const NODES = 1160;
const NODE_AT = 1161;
const WIRES = 1162;
const NETWORKS = 1163;
const OBJECTS = 1090;
const INDEX_COUNTS = 1092;
const VIEWPORTS = 1100;
const VIEWPORT_STYLES = 1101;
const RESOURCES = 1110;
/** resources in record order (1121, for a non-ASCII name table) and a record format by name index (1122, formatDef). */
const RESOURCES_IN_RECORD_ORDER = 1121;
const FORMAT_DEF = 1122;
const LINE_TYPES = 1104;
/** held_reads.rs: textureUses (1124), stories (1125) and symbolDefs (1126 sorted, 1127 in record order). */
const TEXTURE_USES = 1124;
const STORIES = 1125;
const SYMBOL_DEFS_ASCII = 1126;
const SYMBOL_DEFS = 1127;
/** held_reads.rs: lights3d (1128), given no plug-in light names. */
const LIGHTS3D = 1128;
/** held_reads.rs: worksheetRows (1129) of the made-up drawing's worksheet. */
const WORKSHEET_ROWS = 1129;
/** held_reads.rs: worksheetContents flat (1132) of the made-up drawing's worksheet. */
const WORKSHEET_CONTENTS_FLAT = 1132;
/** held_reads.rs: worksheetGrid flat (1133) of the made-up drawing's worksheet. */
const WORKSHEET_GRID_FLAT = 1133;
/** model_resources_list.rs: formulaRecords (1134) of the made-up drawing. */
const FORMULA_RECORDS = 1134;
/** held_reads.rs: symbolShapes (1135) of the made-up drawing's nested symbol. */
const SYMBOL_SHAPES = 1135;
/** model_recalc.rs: checkWorksheetFormula (1184) of a formula typed into the made-up drawing's worksheet. */
const CHECK_FORMULA = 1184;
/** The formulas the warm-up checks (op 1184): cells, ranges, texts, comparisons, functions and criteria, so the parser's usual paths have run. */
const WARM_FORMULAS = ["=IF(A1>2,SUM(B1:B3)*2,'x')&C1", "=A1+B2-3/4", "=COUNT(T=RECT)", "=AREA(L='Design Layer-1')", "=('Sheet 1':A1)+1"];
/** held_reads.rs: the camera records' indexes (1131). */
const CAMERA_RECS = 1131;
/** mesh_plan_flat.rs: meshPlanLines on flat input (meshPlanLines.ts). */
const MESH_PLAN_LINES = 1118;
/** params_batch.rs's writeValues for a batch (1120), run on one made-up real field of a record (params.ts's writeValuesBatch). */
const WRITE_BATCH = 1120;

/** params_batch.rs's input for one record of 0x60 bytes, one real field (class 2 at offset 0) set to 1.5. */
function writeBatchWarm(): unknown[] {
  return [
    new Uint8Array(0x60),
    Float64Array.of(0x60, 0, 1),
    Float64Array.of(0, 1, 1.5),
    new Uint8Array(0),
    Int32Array.of(2, 0),
    Int32Array.of(0, 1),
  ];
}

/** The ops the warm-up calls run, in order (held_doc's open and close around the reads). */
export const WARM_OPS: readonly number[] = [OPEN_RECORDS, VIEWPORT_IDS, NODES, NODE_AT, WIRES, NETWORKS, INDEX_COUNTS, OBJECTS, VIEWPORTS, VIEWPORT_STYLES, RESOURCES, RESOURCES_IN_RECORD_ORDER, FORMAT_DEF, LINE_TYPES, TEXTURE_USES, STORIES, SYMBOL_DEFS_ASCII, SYMBOL_DEFS, LIGHTS3D, WORKSHEET_ROWS, WORKSHEET_CONTENTS_FLAT, WORKSHEET_GRID_FLAT, FORMULA_RECORDS, CHECK_FORMULA, SYMBOL_SHAPES, CAMERA_RECS, PLAIN_CALL_OP, CLOSE, MESH_PLAN_LINES, WRITE_BATCH];

/** mesh_plan_flat.rs's meshPlanLines (1118), run on one made-up triangle (meshPlanLines.ts's imports call it per mesh). */
function meshPlanWarm(): [Uint8Array, Uint32Array, Uint32Array, null, number] {
  const d = new Uint8Array(0xd4 + 28 * 3);
  const dv = new DataView(d.buffer);
  dv.setUint32(0xd0, 3, true);
  [[0, 0, 0], [1, 0, 0], [0, 1, 0]].forEach(([x, y, z], i) => {
    dv.setFloat64(0xd4 + 28 * i, x, true);
    dv.setFloat64(0xd4 + 28 * i + 8, y, true);
    dv.setFloat64(0xd4 + 28 * i + 16, z, true);
  });
  return [d, Uint32Array.of(1, 2, 3), Uint32Array.of(3), null, Math.cos((20 * Math.PI) / 180)];
}

/** The made-up drawing: its Model, its design layer's and sheet's ids, a node's id and its worksheet's name index. */
export interface WarmDrawing {
  readonly model: Model;
  readonly layer: string;
  readonly sheet: string;
  readonly node: string;
  readonly worksheet: number;
  /** a symbol definition's name index, holding an instance of another */
  readonly symbol: number;
}

/** WARM_SHEET_ROWS rows of made-up schedule lines, so the readers' paths for a sheet of some size have run. */
const WARM_SHEET_ROWS = 24;

/** A node's port arcs sit on its edges, at x 0 (inputs) and NODE_WIDTH (outputs), 10 units apart. */
const NODE_WIDTH = 60;

let made: WarmDrawing | null = null;

/** Makes the made-up drawing a step at a time: each `next()` makes one or two edits; the last gives the drawing (made once a page). */
export function* makeWarmDrawing(): Generator<void, WarmDrawing> {
  if (made) return made;
  // the template read (about 2.5 ms the first time), then the drawing opened from it (about 1 ms)
  const template = blankTemplate("mm");
  yield;
  const s = new Session(new Model(template, "warm.vwx"));
  yield;
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  function* node(name: string, type: string, x: number, inputs: string[], outputs: string[]): Generator<void, string> {
    const ports = JSON.stringify({ data: [...inputs.map((n) => ({ name: n, input: true })), ...outputs.map((n) => ({ name: n, input: false }))] });
    const controls = JSON.stringify({ data: [{ varName: "v", text: "Value", type: 1, value: 2.5 }, { varName: "t", text: "", type: 3, value: "x" }] });
    const specs = [
      { name: "NodeName", type: 4, value: name },
      { name: "NodeType", type: 4, value: type },
      { name: "NodeWidth", type: 3, value: NODE_WIDTH },
      { name: "NodeDef_DataPorts", type: 4, value: ports },
      { name: "NodeDef_OIPControls", type: 4, value: controls },
    ];
    const id = s.addPluginObject(layer, "MarionetteNode", specs, Object.fromEntries(specs.map((f) => [f.name, f.value])), { x, y: 0 }, 0);
    yield;
    const arcs: string[] = [];
    const arc = (x: number, k: number) => arcs.push(s.addObject(layer, { kind: "arc", center: { x, y: -10 * k }, radius: 1, startAngle: 0, sweepAngle: 360 }));
    for (let k = 0; k < inputs.length; k++) {
      arc(0, k);
      yield;
    }
    for (let k = 0; k < outputs.length; k++) {
      arc(NODE_WIDTH, k);
      yield;
    }
    s.setPluginDrawing(id, arcs);
    yield;
    return id;
  }
  const a = yield* node("A", "add", 0, ["x"], ["out"]);
  yield* node("B", "", 200, ["in", "y"], ["r"]);
  // a wire drawn inside A, in A's frame: from its output to B's input
  const wire = s.addObject(layer, { kind: "polyline", points: [{ x: NODE_WIDTH, y: 0 }, { x: 200, y: 0 }], closed: false });
  yield;
  s.setPluginDrawing(a, [wire], 2);
  yield;
  s.addObject(layer, { kind: "rect", x0: 0, y0: -40, x1: 300, y1: 20 });
  yield;
  const sheet = s.createLayer("Sheet", "sheet");
  yield;
  s.createViewport(sheet, { scale: 50, box: { x0: 10, y0: 10, x1: 200, y1: 150 }, at: { x: 100, y: 0 }, layers: [{ id: layer, visibility: "visible" }], classes: [] });
  yield;
  // a worksheet: a bold centred header, texts, dimension and area numbers, a database row, a merged total, non-ASCII text
  const worksheet = s.createWorksheet({
    name: "Warm Schedule",
    widths: [60, 140, 70, 70],
    rowHeight: 16,
    rows: [
      [{ value: "Mark", bold: true, align: "center" }, { value: "Description", bold: true }, { value: "Width", align: "right" }, { value: "Area" }],
      ...Array.from({ length: WARM_SHEET_ROWS }, (_, i) => [{ value: `D${i + 1}` }, { value: i % 5 === 0 ? "Oak, waxed – café" : `Door ${i}` }, { value: 810 + 10 * i, format: 5, accuracy: 0 }, { value: 1.5 + i / 8, format: 11, accuracy: 2 }]),
      [null, null, null, null],
      [{ value: "Total" }, null, { value: 3, align: "right" as const }, { value: 42.25, format: 11, accuracy: 2 }],
    ],
    merges: [{ from: { row: WARM_SHEET_ROWS + 2, col: 0 }, to: { row: WARM_SHEET_ROWS + 2, col: 1 } }],
  });
  // a symbol holding a rectangle's symbol, an arc and a polyline, away from the nodes: symbolShapes' walk, nested instances
  // expanded (op 1135)
  const part = s.addObject(layer, { kind: "rect", x0: 1000, y0: 0, x1: 1010, y1: 10 });
  yield;
  const partAt = s.createSymbol([part], "Warm Part");
  yield;
  const arc = s.addObject(layer, { kind: "arc", center: { x: 1020, y: 0 }, radius: 2, startAngle: 0, sweepAngle: 90 });
  const line = s.addObject(layer, { kind: "polyline", points: [{ x: 1000, y: 20 }, { x: 1030, y: 25 }, { x: 1040, y: 20 }], closed: false });
  yield;
  s.createSymbol([partAt, arc, line], "Warm Symbol");
  yield;
  const symbol = s.doc.symbolDefs().find((d) => d.name === "Warm Symbol")!.index;
  made = { model: s.doc as Model, layer, sheet, node: a, worksheet, symbol };
  return made;
}

/** The made-up drawing, made at once (makeWarmDrawing run to its end). */
export function warmDrawing(): WarmDrawing {
  const steps = makeWarmDrawing();
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** The warm-up calls, [op, input] as rodeo_call takes them, on the made-up drawing held under WARM_ID. */
export function warmCalls(d: WarmDrawing = warmDrawing()): [number, unknown][] {
  const records = d.model.datas;
  const lengths = Uint32Array.from(records, (r) => r.length);
  const bytes = new Uint8Array(lengths.reduce((n, l) => n + l, 0));
  let at = 0;
  for (const r of records) {
    bytes.set(r, at);
    at += r.length;
  }
  const indexes = Uint32Array.from(d.model.recs.filter((r) => r.type === 86), (r) => r.index);
  const layers = [d.layer, d.sheet];
  return [
    [OPEN_RECORDS, [WARM_ID, lengths, bytes]],
    [VIEWPORT_IDS, [WARM_ID, layers]],
    [NODES, [WARM_ID]],
    [NODE_AT, [WARM_ID, d.node]],
    [WIRES, [WARM_ID, indexes]],
    [NETWORKS, [WARM_ID, indexes]],
    [INDEX_COUNTS, [WARM_ID, "mm"]],
    [OBJECTS, [WARM_ID, d.layer, "mm"]],
    [VIEWPORTS, [WARM_ID, layers, null, "mm"]],
    [VIEWPORT_STYLES, [WARM_ID, [d.sheet]]],
    [RESOURCES, [WARM_ID]],
    [RESOURCES_IN_RECORD_ORDER, [WARM_ID]],
    [FORMAT_DEF, [WARM_ID, d.model.recs.find((r) => r.type === 47 && r.nameIndex)?.nameIndex ?? 0]],
    [LINE_TYPES, [WARM_ID]],
    [TEXTURE_USES, [WARM_ID, 0]],
    [STORIES, [WARM_ID]],
    [SYMBOL_DEFS_ASCII, [WARM_ID]],
    [SYMBOL_DEFS, [WARM_ID]],
    [LIGHTS3D, [WARM_ID, []]],
    [WORKSHEET_ROWS, [WARM_ID, d.worksheet, "mm", d.model.worksheets.get(d.worksheet)?.index ?? -1]],
    [WORKSHEET_CONTENTS_FLAT, [WARM_ID, d.worksheet, "mm", d.model.worksheets.get(d.worksheet)?.index ?? -1]],
    [WORKSHEET_GRID_FLAT, [WARM_ID, d.worksheet, "mm", d.model.worksheets.get(d.worksheet)?.index ?? -1]],
    [FORMULA_RECORDS, [WARM_ID]],
    [CHECK_FORMULA, [WARM_ID, WARM_FORMULAS[0], 0, 0]],
    [SYMBOL_SHAPES, [WARM_ID, d.symbol]],
    [CAMERA_RECS, [WARM_ID]],
    // a plain import's parts made in one call (meshPlace.ts's plainMeshRecordsCall): one triangle, zeroed shell
    [PLAIN_CALL_OP, plainCallInput({ head: new Uint8Array(0xd4), face: new Uint8Array(0xce), term: new Uint8Array(0x30) }, [{ cls: 3, like: new Uint8Array(0xd4), xyz: Float64Array.of(0, 0, 0, 10, 0, 0, 0, 10, 0), starts: Uint32Array.of(0, 9) }], 0)],
    [CLOSE, [WARM_ID]],
    [MESH_PLAN_LINES, meshPlanWarm()],
    [WRITE_BATCH, writeBatchWarm()],
  ];
}

/**
 * This side of the warm-up: the made-up drawing held in the module and read by the module's Marionette reads and
 * viewportIds whatever their gates say, so the TypeScript around each call (the coders, the answers made into objects)
 * has run too; then its copy let go. About a ms.
 */
export function warmHere(d: WarmDrawing = warmDrawing()): void {
  const model = d.model;
  const held = model.heldMirror();
  if (!held) return;
  try {
    held.build();
    model.viewportIds(d.sheet);
    model.worksheetRows(d.worksheet);
    // (the warm-up's sheet, 26 rows of 4, is past worksheetContents' gate: its flat answer decoded here too)
    model.worksheetContents(d.worksheet);
    model.worksheetGrid(d.worksheet);
    model.formulaRecords();
    for (const f of WARM_FORMULAS) model.checkWorksheetFormula(f, 1, 1);
    model.symbolShapes(d.symbol);
    const nodes = marionetteInModule.nodes(model, held);
    if (!nodes?.length) return;
    marionetteInModule.nodeAt(model, held, d.node);
    const indexes = marionetteFlat.recIndexes(model, nodes);
    if (!indexes) return;
    marionetteInModule.wires(held, indexes, nodes);
    marionetteInModule.networks(held, indexes, nodes);
    model.symbolShapes(d.symbol);
  } finally {
    model.dropMirror();
  }
}

/**
 * Edits the module's copy keeps its tree through (op 705, held_doc.rs's patch_doc and shift_doc) on the made-up drawing,
 * each followed by a read of the patched tree, so a drawing's first edit and the reads after it don't wait on compiling
 * them: a node moved and moved back, a rectangle added and taken away. The drawing is left as it was. Its own idle step
 * after warmHere (about 12 ms the first time).
 */
export function warmEdits(d: WarmDrawing = warmDrawing()): void {
  const model = d.model;
  const held = model.heldMirror();
  if (!held) return;
  try {
    if (!held.build()) return;
    const s = new Session(model);
    s.moveObjects([d.node], 10, 5);
    marionetteInModule.nodes(model, held);
    s.moveObjects([d.node], -10, -5);
    const added = s.addObject(d.layer, { kind: "rect", x0: 0, y0: 60, x1: 10, y1: 70 });
    marionetteInModule.nodes(model, held);
    s.deleteObjects([added]);
    model.symbolShapes(d.symbol);
  } finally {
    model.dropMirror();
  }
}

wasm.warmWith(
  warmCalls,
  () => {
    warmHere();
    warmEdits();
  },
  WARM_OPS,
);
