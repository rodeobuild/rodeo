// Checks the Rodeo file (.rodeo) through the converter under Node. Run from web/:
//   npx tsx src/convert/rodeo.check.ts
// A blank drawing with rectangles is written as a Rodeo file and read back with the same layers and objects.
// A Rhino and a SketchUp file from the public samples go round as Rodeo files and come back out in their own
// format byte for byte as they were; once a rectangle is drawn, the Rhino file is written again over the kept
// one and rhino3dm reads one more object in it. A Vectorworks file keeps no source, and written as Rodeo and
// back it gives what writing the Vectorworks file gives. A Rodeo file from a newer version is refused. Sample
// files are read by their path under ~/Desktop/openvwx-scratch and never copied into the repo.

import "./node.ts";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import rhino3dm from "rhino3dm";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { crc32 } from "@rodeo.build/vwx/bytes";
import { bytesSource } from "@rodeo.build/vwx/container";
import { openVwx } from "@rodeo.build/vwx";
import { readRodeoIndex } from "@rodeo.build/vwx/rodeoFile";
import { describe, formats, readAny, writeAs, type HeadlessDrawing } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** Whether two files are the same bytes. */
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** Writes `path`'s CRC-32 again in its local header and directory record, once its bytes (at `at`, `size` long) were edited in place. */
function restamp(file: Uint8Array, path: string, at: number, size: number): void {
  const crc = crc32(file.subarray(at, at + size));
  const name = new TextEncoder().encode(path);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  for (let p = 0; p + 46 <= file.length; p++) {
    const sig = dv.getUint32(p, true);
    const local = sig === 0x04034b50;
    if (!local && sig !== 0x02014b50) continue;
    const head = local ? 30 : 46;
    if (dv.getUint16(p + (local ? 26 : 28), true) !== name.length) continue;
    if (!name.every((b, k) => file[p + head + k] === b)) continue;
    dv.setUint32(p + (local ? 14 : 16), crc, true);
  }
}

/** The public samples, read by path. */
const SAMPLES = join(homedir(), "Desktop/openvwx-scratch/version-samples");

/** The sample at `path`, or undefined (with a skip line) when this machine doesn't have it. */
function sample(path: string): Uint8Array | undefined {
  if (!existsSync(path)) {
    console.log(`skip ${path} (not on this machine)`);
    return undefined;
  }
  return new Uint8Array(readFileSync(path));
}

const rhino = await rhino3dm();
/** How many top-level objects a Rhino file holds, as rhino3dm reads it. */
function rhinoObjects(bytes: Uint8Array): number {
  return rhino.File3dm.fromByteArray(bytes).objects().count;
}

/** A blank millimetre drawing, for the newer-version check's file. */
function blankDrawingOf(): HeadlessDrawing {
  return { session: openVwx(blankDrawing("mm"), "blank.vwx"), name: "blank.vwx", from: "vwx", skipped: {}, notes: [] };
}

/** The layer names and object count of a drawing, as describe gives them. */
function shapeOf(drawing: HeadlessDrawing) {
  const s = describe(drawing);
  return { layers: s.layers.map((l) => l.name).join(","), objects: s.totalObjects };
}

// ---- the file's place among the formats ----------------------------------------------------------------

{
  check(formats().read[0] === "rodeo" && formats().write[0] === "rodeo", "Rodeo is the first format read and the first written");
}

// ---- a blank drawing with rectangles, written as a Rodeo file and read back --------------------------------

{
  const s = openVwx(blankDrawing("mm"), "plan.vwx");
  const ground = s.doc.layers().find((l) => l.kind === "design");
  if (!ground) throw new Error("the blank drawing has no design layer");
  s.renameLayer(ground.id, "Ground");
  const upper = s.createLayer("Upper", "design", 100);
  s.addObject(ground.id, { kind: "rect", x0: 0, y0: 0, x1: 2000, y1: 1000 });
  s.addObject(ground.id, { kind: "rect", x0: 0, y0: 1200, x1: 1500, y1: 1800 });
  s.addObject(upper, { kind: "rect", x0: 0, y0: 0, x1: 500, y1: 500 });
  const drawing: HeadlessDrawing = { session: s, name: "plan.vwx", from: "vwx", skipped: {}, notes: [] };
  const written = await writeAs(drawing, "rodeo");
  const back = await readAny(written.bytes, written.name);
  const before = shapeOf(drawing);
  const after = shapeOf(back);
  check(written.name === "plan.rodeo" && back.from === "rodeo", `a blank drawing is written as ${written.name} (${written.bytes.length} bytes) and read back as Rodeo`);
  check(before.layers === after.layers && before.objects === after.objects, `the Rodeo file reads back with layers ${after.layers} and ${after.objects} objects; was ${before.layers} and ${before.objects}`);
  check(back.sources === undefined, "a drawing with no source has none in its Rodeo file");
}

// ---- a Rhino file: round trip, then the file as it was, then edited ---------------------------------------

const rhinoBytes = sample(join(SAMPLES, "3dm/V8/3dm_rhino3dm_mesh.3dm"));
if (rhinoBytes) {
  const opened = await readAny(rhinoBytes, "house.3dm");
  const kept = opened.sources?.[0];
  check(kept?.format === "3dm" && kept.role === "opened" && !kept.edited && same(kept.bytes, rhinoBytes), `a Rhino file opens with itself kept as its source (${rhinoBytes.length} bytes)`);

  const rodeo = await writeAs(opened, "rodeo");
  const back = await readAny(rodeo.bytes, "house.rodeo");
  const source = back.sources?.[0];
  check(back.from === "rodeo" && source?.format === "3dm" && source.role === "opened" && !source.edited && same(source.bytes, rhinoBytes), `the Rodeo file keeps the Rhino file as it was (${rodeo.bytes.length} bytes, source ${source?.bytes.length ?? 0})`);
  check(back.rhino !== undefined && back.rhino.prints.objects.length > 0, `the Rodeo file brings back the Rhino prints (${back.rhino?.prints.objects.length ?? 0} objects)`);

  const out = await writeAs(back, "3dm");
  check(same(out.bytes, rhinoBytes), `the Rhino file written from the Rodeo file is the original, byte for byte (${out.bytes.length} bytes)`);

  // one rectangle drawn: the drawing is edited, so Rhino is written over the kept file and the rectangle is added
  const design = back.session.doc.layers().find((l) => l.kind === "design");
  if (!design) throw new Error("the Rhino drawing has no design layer");
  const objectsBefore = rhinoObjects(rhinoBytes);
  back.session.addObject(design.id, { kind: "rect", x0: 20000, y0: 20000, x1: 22000, y1: 21000 });
  check(back.sources?.[0].edited === true, "the first edit marks the kept Rhino file as edited");
  const edited = await writeAs(back, "3dm");
  const objectsAfter = rhinoObjects(edited.bytes);
  check(!same(edited.bytes, rhinoBytes) && objectsAfter === objectsBefore + 1, `with a rectangle drawn, the Rhino file is written again and rhino3dm reads ${objectsAfter} objects (was ${objectsBefore})`);
} else {
  console.log("skip the Rhino round trip");
}

// ---- a SketchUp file: round trip, then the file as it was ---------------------------------------------------

const skpBytes = sample(join(SAMPLES, "skp/SU2020/skpwright_2020_annotation-defaults.skp"));
if (skpBytes) {
  const opened = await readAny(skpBytes, "house.skp");
  const rodeo = await writeAs(opened, "rodeo");
  const back = await readAny(rodeo.bytes, "house.rodeo");
  const source = back.sources?.[0];
  check(source?.format === "skp" && !source.edited && same(source.bytes, skpBytes), `a SketchUp file goes round a Rodeo file as it was (${rodeo.bytes.length} bytes)`);
  const out = await writeAs(back, "skp");
  check(same(out.bytes, skpBytes), `the SketchUp file written from the Rodeo file is the original, byte for byte (${out.bytes.length} bytes)`);
} else {
  console.log("skip the SketchUp round trip");
}

// ---- a Vectorworks file: no source kept, and written back as writing it directly gives ----------------------

const vwxBytes = sample(join(SAMPLES, "vwx/vw-2022/ladybug_install_mac_2022.vwx"));
if (vwxBytes) {
  const drawing = await readAny(vwxBytes, "ladybug.vwx");
  const direct = await writeAs(drawing, "vwx");
  const rodeo = await writeAs(drawing, "rodeo");
  const back = await readAny(rodeo.bytes, "ladybug.rodeo");
  check(back.sources === undefined, "a Vectorworks file keeps no source in its Rodeo file");
  check(shapeOf(back).layers === shapeOf(drawing).layers && shapeOf(back).objects === shapeOf(drawing).objects, `the Rodeo file reads back with the Vectorworks file's ${shapeOf(drawing).objects} objects`);
  const viaRodeo = await writeAs(back, "vwx");
  check(same(viaRodeo.bytes, direct.bytes), `written back as Vectorworks, the Rodeo file gives what the Vectorworks file gives directly (${direct.bytes.length} bytes)`);
} else {
  console.log("skip the Vectorworks round trip");
}

// ---- a Rodeo file from a newer version is refused -------------------------------------------------------------

{
  const rodeo = (await writeAs(blankDrawingOf(), "rodeo")).bytes;
  // the manifest's "version": 1 is the last one in the file; the newer file says 2, same length, so nothing else moves
  const needle = new TextEncoder().encode('"version": 1');
  let at = -1;
  for (let i = rodeo.length - needle.length; i >= 0 && at < 0; i--) {
    if (needle.every((b, k) => rodeo[i + k] === b)) at = i;
  }
  const newer = rodeo.slice();
  newer[at + needle.length - 1] = 0x32;
  const manifest = (await readRodeoIndex(bytesSource(rodeo))).entries.get("rodeo.json")!;
  restamp(newer, "rodeo.json", manifest.at, manifest.size);
  const reading = (name: string) => readAny(newer, name).then(
    () => "read",
    (err: Error) => err.message,
  );
  const message = await reading("future.rodeo");
  check(message.includes("saved by a newer Rodeo") && message.includes("version 2"), `a newer Rodeo file is refused: ${message}`);
  const sniffed = await reading("future");
  check(sniffed.includes("saved by a newer Rodeo"), "a Rodeo file with no name is still known by its contents, and refused the same way");
  const plain = await readAny(rodeo, "untitled");
  check(plain.from === "rodeo", "a Rodeo file with no name is read by its contents");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
