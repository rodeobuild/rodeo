// Model.textureUses, Model.stories, Model.symbolDefs, Model.lights3d, Model.worksheetRows, Model.worksheetGrid, Model.symbolShapes and
// Model.cameras routed to vwx.wasm (ops 1124 to 1129, 1131, 1133 and 1135, held_reads.rs), and op 1130 (worksheetContents, not routed) called on the held copy,
// against the TypeScript: on every public sample (or every STRIDEth with VWX_STRIDE), and on made-up drawings that hold what
// the samples may lack (stories with levels and layers, symbols with non-ASCII names, class textures, plain lights, a plug-in
// light the editor registers, and an edit after each read). For each drawing the module's answer comes from the held copy
// (built), then the TypeScript's with the copy taken away and its caches cleared; compared with differ. Counts what the module
// hands over (null from heldFirst: the TypeScript reads them), per read.
// Run from web/ under t.sh 120: node --expose-gc --import tsx packages/vwx/src/vwxHeldReadsRoute.check.ts </dev/null
// (VWX_SAMPLES as in vwxWarmRoute.check.ts; VWX_STRIDE keeps every Nth sample, default 1.)

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { openVwx } from "./index.ts";
import { Session } from "./edit.ts";
import { blankTemplate } from "./blank.ts";
import { Model, contentsOfFlat, gridOfFlat } from "./model.ts";
import { isTextureDict, readTextureParts } from "./texmap.ts";
import { registerPluginLight } from "./lightingDevice.ts";
import { wasm } from "./wasm.ts";

const ROOT = process.env.VWX_SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx");
const STRIDE = Math.max(1, Number(process.env.VWX_STRIDE ?? 1));
const TEXTURE_USES = 1124;
const STORIES = 1125;
const SYMBOL_DEFS_ASCII = 1126;
const SYMBOL_DEFS = 1127;
const LIGHTS3D = 1128;
const WORKSHEET_ROWS = 1129;
const WORKSHEET_CONTENTS = 1130;
const WORKSHEET_CONTENTS_FLAT = 1132;
const CAMERA_RECS = 1131;
const WORKSHEET_GRID_FLAT = 1133;
const SYMBOL_SHAPES = 1135;

await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
if (!wasm.inUse()) throw new Error("vwx.wasm did not load");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.vwx$/i.test(name)) out.push(p);
  }
  return out;
}

const counts = { drawings: 0, made: 0, skipped: 0, textures: 0, stories: 0, symbols: 0, lights: 0, worksheets: 0, databaseSheets: 0, grids: 0, symbolShapes: 0, cameras: 0, differs: 0, nonAscii: 0 };
const handedOver: Record<string, number> = { symbolShapes: 0, textureUses: 0, stories: 0, symbolDefs: 0, lights3d: 0, worksheetRows: 0, worksheetContents: 0 };
const report = (what: string, name: string, d: string | undefined) => {
  if (!d) return;
  counts.differs++;
  if (counts.differs <= 10) console.log(`DIFFERS ${what} ${name}: ${d}`);
};

/** Compares the module's answers and the TypeScript's on one drawing (`m` built and held). */
function compare(m: any, name: string, texIndexes: number[]): void {
  const answered = new Map<number, unknown>();
  const sheetsAnswered = { rows: 0 };
  const heldFirst = m.heldFirst;
  m.heldFirst = function (op: number, args: (id: number) => unknown[]) {
    const out = heldFirst.call(this, op, args);
    answered.set(op, out);
    if (out != null && op === WORKSHEET_ROWS) sheetsAnswered.rows++;
    return out;
  };
  // every worksheet, and a name index no worksheet has
  const sheets = [...m.worksheets.keys(), 65535];
  const clear = () => {
    m.symbolList = null;
    m.storyList = null;
    m.lights = null;
    m.layerLights = null;
    m.cameraRecs = null;
    m.symbolShapesFor = null;
  };
  // every definition, and a name index none has
  const defs = [...m.symbols.keys(), 65535];
  clear();
  const routedTex = texIndexes.map((i) => m.textureUses(i));
  const routedStories = m.stories();
  const routedSymbols = m.symbolDefs();
  const routedLights = m.lights3d();
  const routedCameras = m.cameras();
  // op 1131 whatever the size gate says: the camera records, by index, against the TypeScript's walk
  const at = m.heldFirst(CAMERA_RECS, (id: number) => [id]) as Uint32Array | null;
  const directCameraRecs = at ? Array.from(at, (i) => m.recList.get(i)?.index) : null;
  const routedRows = sheets.map((i) => m.worksheetRows(i));
  const rowsAnswered = sheetsAnswered.rows;
  // ops 1129 and 1130 on the held copy whatever the gate says (a worksheet with a database row reads in the TypeScript):
  // by name alone, and with the record's index (as model.ts's heldInStep sends it)
  const directRows = sheets.map((i) => m.heldFirst(WORKSHEET_ROWS, (id: number) => [id, i, m.meta.units, -1]));
  const placedRows = sheets.map((i) => m.heldFirst(WORKSHEET_ROWS, (id: number) => [id, i, m.meta.units, m.worksheets.get(i)?.index ?? -1]));
  const routedContents = sheets.map((i) => m.heldFirst(WORKSHEET_CONTENTS, (id: number) => [id, i, m.meta.units, -1]));
  const placedContents = sheets.map((i) => m.heldFirst(WORKSHEET_CONTENTS, (id: number) => [id, i, m.meta.units, m.worksheets.get(i)?.index ?? -1]));
  // op 1132 (the flat answer, routed past model.ts's gate) on every sheet whatever the gate says, and the routed read
  const flatContents = sheets.map((i) => contentsOfFlat(m.heldFirst(WORKSHEET_CONTENTS_FLAT, (id: number) => [id, i, m.meta.units, -1])));
  const placedFlat = sheets.map((i) => contentsOfFlat(m.heldFirst(WORKSHEET_CONTENTS_FLAT, (id: number) => [id, i, m.meta.units, m.worksheets.get(i)?.index ?? -1])));
  const routedRead = sheets.map((i) => m.worksheetContents(i));
  // op 1133 (worksheetGrid's flat answer) by name and at its index, and the routed worksheetGrid
  const flatGrid = sheets.map((i) => gridOfFlat(m.heldFirst(WORKSHEET_GRID_FLAT, (id: number) => [id, i, m.meta.units, -1])));
  const placedGrid = sheets.map((i) => gridOfFlat(m.heldFirst(WORKSHEET_GRID_FLAT, (id: number) => [id, i, m.meta.units, m.worksheets.get(i)?.index ?? -1])));
  const routedGrid = sheets.map((i) => m.worksheetGrid(i));
  // symbolShapes routed (op 1135, then kept per definition: a second call is a new array of the same shapes), and op
  // 1135 on every definition whatever the route
  const routedShapes = defs.map((i) => m.symbolShapes(i));
  const againShapes = defs.map((i) => m.symbolShapes(i));
  const directShapes = defs.map((i) => m.heldFirst(SYMBOL_SHAPES, (id: number) => [id, i]));
  m.heldFirst = heldFirst;
  for (let k = 0; k < defs.length; k++) {
    if (againShapes[k] === routedShapes[k] || againShapes[k].some((s: unknown, j: number) => s !== routedShapes[k][j])) report("symbolShapes kept", name, `definition ${defs[k]}: a second call is not a new array of the same shapes`);
  }
  counts.worksheets += sheets.length - 1;
  const sortedOp = [...m.names.values()].every((s: any) => /^[\x20-\x7e]*$/.test(s)) ? SYMBOL_DEFS_ASCII : SYMBOL_DEFS;
  const was = (op: number) => answered.get(op) != null;
  if (texIndexes.length && !was(TEXTURE_USES)) handedOver.textureUses++;
  if (!was(STORIES)) handedOver.stories++;
  if (!was(sortedOp)) handedOver.symbolDefs++;
  if (!was(LIGHTS3D)) handedOver.lights3d++;
  if (defs.length > 1 && !was(SYMBOL_SHAPES)) handedOver.symbolShapes++;
  counts.symbols += was(sortedOp) ? routedSymbols.length : 0;
  counts.lights += was(LIGHTS3D) ? routedLights.length : 0;

  // the TypeScript's answers: the copy taken away
  const mirror = m.mirror;
  m.mirror = undefined;
  clear();
  const tsTex = texIndexes.map((i) => m.textureUses(i));
  const tsStories = m.stories();
  const tsSymbols = m.symbolDefs();
  const tsLights = m.lights3d();
  const tsCameras = m.cameras();
  const tsRows = sheets.map((i) => m.worksheetRows(i));
  const tsContents = sheets.map((i) => m.worksheetContents(i));
  const tsGrid = sheets.map((i) => m.worksheetGrid(i));
  const tsShapes = defs.map((i) => m.symbolShapes(i));
  clear();
  // handed over: a worksheet the TypeScript reads that the module didn't (one neither reads answers null on both sides)
  handedOver.worksheetRows += tsRows.filter((r: unknown) => r != null).length - rowsAnswered;
  counts.databaseSheets += sheets.filter((i) => m.worksheets.get(i)?.children.some((c: any) => c.type === 60)).length;
  handedOver.worksheetContents += tsContents.filter((r: unknown) => r != null).length - routedContents.filter((r: unknown) => r != null).length;
  m.mirror = mirror;

  counts.textures += texIndexes.length;
  counts.stories += routedStories.length;
  report("textureUses", name, differ(routedTex, tsTex));
  report("stories", name, differ(routedStories, tsStories));
  report("symbolDefs", name, differ(routedSymbols, tsSymbols));
  report("lights3d", name, differ(routedLights, tsLights));
  report("cameras", name, differ(routedCameras, tsCameras));
  const tsCameraRecs = m.recChunks.chunkArrays().flatMap((chunk: any[]) => chunk.filter((r) => r.type === 86 && m.pluginName(r) === "RenderWorks Camera")).map((r: any) => r.index);
  report("cameras' records (op 1131)", name, differ(directCameraRecs, tsCameraRecs));
  counts.cameras += tsCameraRecs.length;
  report("worksheetRows", name, differ(routedRows, tsRows));
  report("worksheetRows (op 1129 by name)", name, differ(directRows, tsRows));
  report("worksheetRows (op 1129 at its index)", name, differ(placedRows, tsRows));
  report("worksheetContents", name, differ(routedContents, tsContents));
  report("worksheetContents at its index", name, differ(placedContents, tsContents));
  report("worksheetContents flat (1132)", name, differ(flatContents, tsContents));
  report("worksheetContents flat (1132) at its index", name, differ(placedFlat, tsContents));
  report("worksheetContents routed", name, differ(routedRead, tsContents));
  report("worksheetGrid flat (1133)", name, differ(flatGrid, tsGrid));
  report("worksheetGrid flat (1133) at its index", name, differ(placedGrid, tsGrid));
  report("worksheetGrid routed", name, differ(routedGrid, tsGrid));
  // the same objects key for key, in order (worksheetExport writes them out)
  if (JSON.stringify(routedGrid) !== JSON.stringify(tsGrid)) report("worksheetGrid routed, as JSON", name, "the keys' order or a value differs");
  counts.grids += tsGrid.filter((g: unknown) => g != null).length;
  report("symbolShapes routed", name, differ(routedShapes, tsShapes));
  report("symbolShapes (op 1135)", name, differ(directShapes.map((v) => v ?? []), tsShapes));
  if (JSON.stringify(routedShapes) !== JSON.stringify(tsShapes)) report("symbolShapes routed, as JSON", name, "the keys' order or a value differs");
  counts.symbolShapes += tsShapes.reduce((n: number, l: unknown[]) => n + l.length, 0);
}

/** The texture indexes to ask about: the texture records' names, the parts of every texture dictionary, the classes' textures, and a stray index. */
function textureIndexes(m: any): number[] {
  const out = new Set<number>([0, 1, 9999]);
  for (const chunk of m.recChunks.chunkArrays()) {
    for (const r of chunk) {
      if (r.type === 97 && r.nameIndex) out.add(r.nameIndex);
      if (isTextureDict(r)) for (const p of readTextureParts(r.data, r.parent?.type ?? -1)) out.add(p.texture);
    }
  }
  for (const c of m.classRecs.values()) if (c.data.length >= 0x9e + 4) out.add(new DataView(c.data.buffer, c.data.byteOffset, c.data.byteLength).getInt32(0x9e, true));
  return [...out].filter((v) => Number.isInteger(v));
}

/** A drawing held and built, or null when it can't be (the file doesn't open, or no copy). */
function heldOf(m: any): boolean {
  const held = m.heldMirror();
  if (!held) return false;
  held.build();
  return held.built;
}

const samples = files(ROOT);
const picked = samples.filter((_, i) => i % STRIDE === 0);
for (const file of picked) {
  const name = file.split("/").slice(-2).join("/");
  let m: any;
  try {
    m = openVwx(new Uint8Array(readFileSync(file)), file.split("/").pop()!).doc;
  } catch {
    counts.skipped++;
    continue;
  }
  if (!heldOf(m)) {
    counts.skipped++;
    continue;
  }
  counts.drawings++;
  if (![...m.names.values()].every((s: any) => /^[\x20-\x7e]*$/.test(s))) counts.nonAscii++;
  compare(m, name, textureIndexes(m));
}

// made-up drawings: what the samples may lack
function madeUp(): Session {
  const s = new Session(new Model(blankTemplate("mm"), "held-reads.vwx"));
  const m: any = s.doc;
  const layer = m.layers().find((l: any) => l.kind === "design").id;
  s.createStory("Ground", "1", 0);
  const b = s.createStory("Level 2", "2", 3200);
  s.createStory("Roof ü", "R", 7000);
  s.editStory(b, { elevation: 3300, levels: [{ type: "Finish Floor", elevation: 0, layer: "" }, { type: "Top of Slab", elevation: 150, layer: "" }] });
  // symbols: one with ASCII names, one with a name beyond ASCII
  const ids: string[] = [];
  for (let k = 0; k < 4; k++) ids.push(s.addObject(layer, { kind: "rect", x0: 0, y0: 0, x1: 100 + k, y1: 50 }));
  s.createSymbol(ids.slice(0, 2), "Box");
  s.createSymbol(ids.slice(2), "Stuhl ü");
  // a colour texture, and a class textured with it (the objects that take one are the samples' to show)
  const colour = s.createColorTexture("Oak", "#aa7733", 300, { large: new Uint8Array(0), small: new Uint8Array(0) });
  s.setClassTexture(s.createClass("Walls"), colour);
  // worksheets: numbers in units, bold and aligned texts, a merge, an empty row, non-ASCII text
  s.createWorksheet({
    name: "Door Schedule ü",
    widths: [72, 120, 60],
    rowHeight: 18,
    rows: [
      [{ value: "Mark", bold: true, align: "center" }, { value: "Description" }, { value: "Width" }],
      [{ value: "D1" }, { value: "Oak, waxed – café" }, { value: 910, format: 5, accuracy: 0 }],
      [null, null, null],
      [{ value: "Total" }, null, { value: 12.5, format: 11, accuracy: 2 }],
    ],
    merges: [{ from: { row: 3, col: 0 }, to: { row: 3, col: 1 } }],
  });
  s.createWorksheet({ name: "Blank", widths: [50], rowHeight: 12, rows: [[null]] });
  // two cameras on the design layer
  s.addCamera(layer, [0, -5000, 1600], [0, 0, 1600]);
  s.addCamera(layer, [3000, 100, 1200], [0, 0, 900]);
  // a plain light on the design layer
  s.addObject(layer, { kind: "light", at: { x: 500, y: 500 }, z: 3000, light: "directional", direction: [0, 0, -1] });
  return s;
}
const session = madeUp();
const made: any = session.doc;
counts.made++;
if (heldOf(made)) {
  compare(made, "made-up (stories, symbols, textures, a light)", textureIndexes(made));
  // after an edit the module's copy follows: a story's elevation changes, and the lists are read again
  session.editStory(made.stories()[0].index, { elevation: 100 });
  // and a worksheet cell
  session.setWorksheetCell([...made.worksheets.keys()].find((k) => (made.worksheetRows(k)?.length ?? 0) >= 4)!, 1, 1, "Ash");
  // and a symbol made of an instance of one read above, an arc and a line (the kept shapes are read again)
  const lay = made.layers().find((l: any) => l.kind === "design").id;
  const box = made.symbolDefs().find((d: any) => d.name === "Box");
  const inst = session.insertSymbol(lay, box.index, { x: 400, y: 0 });
  const arc = session.addObject(lay, { kind: "arc", center: { x: 600, y: 0 }, radius: 20, startAngle: 30, sweepAngle: 200 });
  const line = session.addObject(lay, { kind: "polyline", points: [{ x: 700, y: 0 }, { x: 720, y: 40 }], closed: false });
  session.createSymbol([inst, arc, line], "Late");
  // the edit drops the tree; the editor builds it again in an idle moment, which the check does here
  heldOf(made);
  compare(made, "made-up after an edit", textureIndexes(made));
}

// a plug-in light the editor registers: the module hands lights3d over, and the TypeScript reads the drawing
registerPluginLight("Made-up light", () => null);
const withPlugin = madeUp();
withPlugin.addPluginObject(withPlugin.doc.layers().find((l: any) => l.kind === "design")!.id, "Made-up light", [], {}, { x: 0, y: 0 }, 0);
const pluginMade: any = withPlugin.doc;
if (heldOf(pluginMade)) compare(pluginMade, "made-up with a registered plug-in light", textureIndexes(pluginMade));

console.log(
  `held reads routed: ${counts.drawings} public drawings (${counts.nonAscii} with non-ASCII names) and ${counts.made + 1} made-up, ` +
    `${counts.textures} texture indexes, ${counts.stories} stories, ${counts.symbols} symbols, ${counts.lights} lights, ${counts.cameras} camera records (op 1131; cameras() routed from 512 records) and ${counts.worksheets} worksheets (${counts.databaseSheets} with a database row), ${counts.grids} worksheet grids (op 1133), ${counts.symbolShapes} symbol shapes (op 1135) compared; ` +
    `handed over (per read): ${JSON.stringify(handedOver)}; ${counts.differs} differ, ${counts.skipped} skipped (no copy or no load)`,
);
if (counts.differs > 0) throw new Error("held reads routed answers differ from the TypeScript's");
