// Checks legacy2020.ts: a Vectorworks 2020 file (format 203) reads as a 2021-layout drawing, and rectangles and texts can be
// drawn in it, saved and reopened. Three parts:
//   1. a made-up drawing (no client data): Rodeo's blank one with shapes added, its records taken back to 2020's layout
//      here, read whole and as a stream, by the TypeScript and by vwx.wasm
//   2. records already in 2021's layout in a 2020 file (Rodeo saved such files before 2026-12-22) are left alone
//   3. the public 2020 save, when it is there (VWX_2020, default the onoken sample under ~/Desktop/openvwx-scratch)
// Run from web/:
//   npx tsx packages/vwx/src/legacy2020.check.ts

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { f64, setF64, setU16, setU64, u16 } from "./bytes.ts";
import { bytesSource, readContainerStream, readContainerTs, writeContainerTs } from "./container.ts";
import { bboxOfPoints, readRectFrame, rectCorners } from "./geometry.ts";
import { openVwx } from "./index.ts";
import { body2020, record2020 } from "./legacy2020.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import type { BBox, NewShape, ObjectInfo } from "./types.ts";
import { wasm } from "./wasm.ts";
import { fileYear } from "./yearExport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
const near = (a: BBox | null | undefined, b: BBox | null | undefined): boolean =>
  !!a && !!b && (["x0", "y0", "x1", "y1"] as const).every((k) => Math.abs(a[k] - b[k]) <= 1e-6 * Math.max(1, Math.abs(b[k])));

/** The bounds a drawn record keeps at +0x68: top, left, bottom, right. */
function bboxAt(r: Uint8Array): BBox {
  const [y1, x0, y0, x1] = [0x68, 0x70, 0x78, 0x80].map((o) => f64(r, o));
  return { x0: Math.min(x0, x1), y0: Math.min(y0, y1), x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/** The records of a stream. */
function cut(raw: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let p = 0; p < raw.length; ) {
    const size = new DataView(raw.buffer, raw.byteOffset + p, 4).getUint32(0, true);
    out.push(raw.subarray(p, p + size));
    p += size;
  }
  return out;
}

function join2(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Types in the made-up drawing that have the material slot in 2021. */
const SLOTTED = new Set([3, 4, 5, 6, 11, 13, 15, 16, 21, 24, 25, 31, 54, 57, 65, 78, 84, 86, 92]);

/** A text Rodeo drew (which has no style runs) with one run of 12 points, as a text saved by Vectorworks has. */
function withRun(rec: Uint8Array): Uint8Array {
  if (rec[0x19] !== 10) return rec;
  const out = rec.slice();
  setU16(out, 0x102, 1);
  setF64(out, 0x108, 12);
  setF64(out, 0x110, 12);
  return out;
}

/** A 2021 record as 2020 has it: no u32 at +0x88, and in a text two u16 point sizes a run for two f64s. */
function to2020(rec: Uint8Array): Uint8Array {
  const type = rec[0x19];
  if (!SLOTTED.has(type) && type !== 10) return rec;
  let out = join2([rec.subarray(0, 0x88), rec.subarray(0x8c)]);
  if (type === 10) {
    const at = 0x104 + 2 * (u16(out, 0xfc) - 1);
    const sizes = new Uint8Array(4);
    setU16(sizes, 0, Math.round(f64(out, at)));
    setU16(sizes, 2, Math.round(f64(out, at + 8)));
    out = join2([out.subarray(0, at), sizes, out.subarray(at + 16)]);
  }
  setU64(out, 0, BigInt(out.length));
  return out;
}

/** `file` with its format number made 2020's and its records passed through `f`. */
function as2020(file: Uint8Array, f: (rec: Uint8Array) => Uint8Array): Uint8Array {
  const c = readContainerTs(file);
  const header = c.header.slice();
  header[0x36] = 0;
  header[0x37] = 203;
  return writeContainerTs(header, join2(cut(c.raw).map(f)));
}

const SHAPES: NewShape[] = [
  { kind: "rect", x0: 10, y0: 20, x1: 110, y1: 70 },
  { kind: "text", text: "Hello 2020", at: { x: 5, y: 7 }, height: 12 },
  { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 30 }], closed: true },
  { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 9, y: 4 }, { x: 20, y: 0 }], closed: false },
  { kind: "roundrect", x0: 0, y0: 0, x1: 40, y1: 30, rx: 5, ry: 4 },
  { kind: "arc", center: { x: 3, y: 4 }, radius: 25, startAngle: 0, sweepAngle: 360 },
  { kind: "line", a: { x: 1, y: 2 }, b: { x: 30, y: 40 } },
];

const shapesOf = (s: ReturnType<typeof openVwx>): ObjectInfo[] => s.doc.layers().flatMap((l) => s.doc.objects(l.id));

/** Draws a rectangle and a text in `s`, edits them, saves, reopens, and checks what comes back; the text and rectangle there before must keep their bounds. */
function drawSaveReopen(s: ReturnType<typeof openVwx>, what: string): void {
  const before = shapesOf(s).filter((o) => o.shape);
  const layer = s.doc.layers()[0].id;
  const [rect, text] = s.addObjects(layer, [
    { kind: "rect", x0: 0, y0: 0, x1: 100, y1: 50 },
    { kind: "text", text: "Drawn", at: { x: 5, y: 7 }, height: 10 },
  ]);
  s.moveObjects([rect], 10, 20);
  const saved = s.doc.toBytes();
  check(fileYear(saved) === 2021, `${what}: saved under 2021's format number, the layout its records are in`);
  const c = readContainerTs(saved);
  check(c.converted === null, `${what}: the saved file is read as it is`);
  const again = openVwx(saved);
  const got = new Map(shapesOf(again).map((o) => [o.id, o]));
  check(near(got.get(rect)?.shape?.bbox, { x0: 10, y0: 20, x1: 110, y1: 70 }), `${what}: a rectangle drawn, moved and saved comes back where it was put`);
  check(got.get(text)?.shape?.text === "Drawn" && got.get(text)?.shape?.textSize === 10, `${what}: a text drawn and saved comes back`);
  check(before.every((o) => near(got.get(o.id)?.shape?.bbox, o.shape!.bbox)), `${what}: the ${before.length} shapes there before are where they were`);
  const sizes = new Set(cut(c.raw).filter((r) => r[0x19] === 3).map((r) => r.length));
  check(sizes.size === 1 && sizes.has(188), `${what}: every rectangle record has one layout (${[...sizes].join(", ")} bytes)`);
}

// ---- 1. a made-up drawing ----------------------------------------------------------------------------

const drawn = openVwx(blankDrawing("ftin"));
drawn.addObjects(drawn.doc.layers()[0].id, SHAPES);
const own = readContainerTs(drawn.doc.toBytes());
const file = writeContainerTs(own.header, join2(cut(own.raw).map(withRun)));
const older = as2020(file, to2020);
check(cut(readContainerTs(file).raw).some((r) => r[0x19] === 10 && !same(record2020(to2020(r)), to2020(r))), "a made-up 2020 text is not 2021's already");

const c = readContainerTs(older);
check(c.converted === "2020" && c.units === "Feet & Inches", `a file with format number 203 reads as 2020's, in its units (${c.converted}, ${c.units})`);
const want = cut(readContainerTs(file).raw);
const got = cut(c.raw);
check(got.length === want.length && got.every((r, i) => same(r, want[i])), `its ${want.length} records come back as 2021's, byte for byte`);

const opened = shapesOf(openVwx(older));
const original = shapesOf(openVwx(file));
check(opened.length === SHAPES.length && opened.every((o, i) => o.shape?.kind === original[i].shape?.kind && near(o.shape?.bbox, original[i].shape?.bbox)), "its shapes draw as they were drawn");
drawSaveReopen(openVwx(older), "made-up drawing");


// ---- 2. records of 2021's layout in a 2020 file ------------------------------------------------------

const ownTypes = new Set([3, 5, 6, 10, 13, 21]);
const mixed = readContainerTs(as2020(file, (r) => (ownTypes.has(r[0x19]) ? r : to2020(r))));
check(cut(mixed.raw).every((r, i) => same(r, want[i])), "shapes an earlier Rodeo drew in a 2020 file, in 2021's layout, are left as they are");
check([102, 107, 127, 66, 55, 48, 47, 96, 2, 17, 9].every((t) => {
  const b = new Uint8Array(200).fill(7);
  return body2020(t, b) === b;
}), "types that are 2021's already are kept");
const rectShort = new Uint8Array(20);
check(body2020(3, rectShort) === rectShort, "a body that ends before the slot is kept");

// ---- both readers and the module -------------------------------------------------------------------------

async function readersAgree(bytes: Uint8Array, what: string): Promise<void> {
  const ts = readContainerTs(bytes);
  const stream = await readContainerStream(bytesSource(bytes), { hold: true, slice: 1 << 16 });
  check(stream.converted === "2020" && stream.held === null && same(stream.header, ts.header) && stream.units === ts.units, `${what}: the streaming reader gives the same header`);
  check(same(join2(stream.records), ts.raw), `${what}: and the same records`);
  const starts = new Set(stream.runs);
  check(starts.has(0) && stream.records.every((r, i) => starts.has(i) || (r.buffer === stream.records[i - 1].buffer && r.byteOffset === stream.records[i - 1].byteOffset + stream.records[i - 1].length)), `${what}: its runs lie back to back`);
  await wasm.use(readFileSync(new URL("../vwx.wasm", import.meta.url)));
  const d = differ(wasm.strict(49, [bytes]), ts);
  await wasm.use(null);
  check(!d, `${what}: the module reads it the same to the bit${d ? ` (${d})` : ""}`);
}
await readersAgree(older, "made-up drawing");

// ---- 3. the public 2020 save ---------------------------------------------------------------------------------

const path = process.env.VWX_2020 ?? join(homedir(), "Desktop/openvwx-scratch/version-samples/vwx/found-2026-12-08/onoken-sample/sample.vwx");
if (!existsSync(path)) console.log("     no 2020 save here: the public sample's part is skipped (VWX_2020)");
else {
  const bytes = new Uint8Array(readFileSync(path));
  const s = openVwx(bytes);
  const recs = cut(readContainerTs(bytes).raw);
  const rects = recs.filter((r) => r[0x19] === 3);
  check(rects.length > 0 && rects.every((r) => near(bboxOfPoints(rectCorners(readRectFrame(r))), bboxAt(r))), `2020 save: the frames of all ${rects.length} rectangles span their bounds`);
  check(s.doc.info.units === "Millimeters", `2020 save: its units are its own (${s.doc.info.units})`);
  const texts = shapesOf(s).filter((o) => o.shape?.kind === "text");
  check(texts.length > 0 && texts.every((o) => o.shape!.text && o.shape!.textSize! > 0), `2020 save: ${texts.length} texts on its layers have their text and size`);
  check(s.doc.layers().every((l) => l.name && l.scale >= 1 && l.scale < 1e4), "2020 save: every layer has a name and a scale");
  check(s.doc.model3d().length > 0, `2020 save: its 3D comes in (${s.doc.model3d().length} meshes)`);
  const views = s.doc.layers().flatMap((l) => s.doc.viewportIds(l.id).map((id) => s.doc.viewport(id)));
  check(views.length > 0 && views.every((v) => v !== null && v.name && v.layers.length > 0), `2020 save: its ${views.length} viewports have names and layers`);
  await readersAgree(bytes, "2020 save");
  drawSaveReopen(s, "2020 save");
  for (const year of [2018, 2019]) {
    const out = openVwx(exportForAnyYear(s.doc.toBytes(), year).bytes);
    check(shapesOf(out).filter((o) => o.shape?.kind === "rect").length === shapesOf(s).filter((o) => o.shape?.kind === "rect").length, `2020 save: written for ${year}, its rectangles read back`);
  }
}

if (failures > 0) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("all 2020 checks passed");
