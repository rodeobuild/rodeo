// Checks the Vectorworks 2008 (VW13) reader (legacy2008.ts, and the 2008 path in legacy.ts) on synthetic records
// written here byte by byte from the layout FORMAT.md §1.1b gives: 2013's narrow headers, a plan box 8 bytes
// earlier than 2013's, a 628-byte layer (2010's fields up to the kind byte, 64 bytes fewer after it) and
// 2010's 108-byte class. Nothing is copied from a user's file. A file of these records saved as VW13 reads
// through readContainer in the 2008 layout with its layers, classes and objects; one with other layer sizes is
// refused with the sizes found; a 628-byte layer in a VW15 file is refused by the 2010 reader.
//
// With OLD_VWX set (the scratch folder of public files, e.g. ~/Desktop/openvwx-scratch), every public VW13 save
// under it is opened too: its layers, classes and objects by kind are printed, nothing throws, and every
// object's bounds lie inside a sane extent (|coordinate| under 1e6 mm). Without it, that part is skipped.
// Run from web/:
//   npx tsx packages/vwx/src/legacy2008.check.ts
//   OLD_VWX=~/Desktop/openvwx-scratch npx tsx packages/vwx/src/legacy2008.check.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { readContainer } from "./container.ts";
import { legacyRecords } from "./legacy.ts";
import { LAYER_2008 } from "./legacy2008.ts";
import { openVwx } from "./index.ts";
import { concat, setF64, setU16, setU32, setU32be } from "./bytes.ts";
import { decodeShape } from "./geometry.ts";
import { Rec, splitRecords } from "./records.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const MARK = 0x05792ca4;

/** A narrow record of `size` bytes with the 2013 header (size, mark, type, name index, class, owner). */
function record(size: number, type: number, owner: number, nameIndex = 0, cls = 0): Uint8Array {
  const d = new Uint8Array(size);
  setU32(d, 0, size);
  setU32(d, 4, MARK);
  d[0x0d] = type;
  setU16(d, 0x0e, nameIndex);
  setU32(d, 0x14, cls);
  setU32(d, 0x1a, owner);
  return d;
}
const terminator = (owner: number): Uint8Array => {
  const d = record(0x2c, 0, owner);
  setU32(d, 4, 0);
  setU32(d, 0x28, 0x1000);
  return d;
};
/** a 2008 plan box (top, left, bottom, right) at +0x38, 8 bytes before 2013's */
function planBox(d: Uint8Array, top: number, left: number, bottom: number, right: number): void {
  setF64(d, 0x38, top);
  setF64(d, 0x40, left);
  setF64(d, 0x48, bottom);
  setF64(d, 0x50, right);
}
/** A 2008 layer: name length u8 at +0x94 and the name, visibility i16 at +0xd4, scale f64 at +0xf4, kind u8 at +0x22e. */
function layer(name: string, visible: number, kind: number, size = LAYER_2008): Uint8Array {
  const d = record(size, 31, 0x1000);
  d[0x94] = name.length;
  for (let i = 0; i < name.length; i++) d[0x95 + i] = name.charCodeAt(i);
  new DataView(d.buffer).setInt16(0xd4, visible, true);
  setF64(d, 0xf4, 100);
  d[0x22e] = kind;
  return d;
}
/** A 2008 class of 108 bytes with its visibility i16 at +0x6a. */
function classRec(nameIndex: number, visible: number): Uint8Array {
  const d = record(0x6c, 94, 0x1000, nameIndex);
  new DataView(d.buffer).setInt16(0x6a, visible, true);
  return d;
}
/** A 2008 line (92 bytes) with its plan box at +0x38. */
function line(owner: number, top: number, left: number, bottom: number, right: number): Uint8Array {
  const d = record(0x5c, 2, owner, 0, 3);
  planBox(d, top, left, bottom, right);
  return d;
}
/** A 2008 polygon: plan box at +0x38, closed u8 at +0x59, count u16 at +0x5a, vertices (y, x) from +0x5c. */
function polygon(owner: number, pts: [number, number][]): Uint8Array {
  const d = record(0x5c + 16 * pts.length, 5, owner, 0, 3);
  let [t, l, b, r] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) {
    t = Math.min(t, y);
    b = Math.max(b, y);
    l = Math.min(l, x);
    r = Math.max(r, x);
  }
  planBox(d, t, l, b, r);
  d[0x59] = 1;
  setU16(d, 0x5a, pts.length);
  pts.forEach(([x, y], i) => {
    setF64(d, 0x5c + 16 * i, y);
    setF64(d, 0x5c + 16 * i + 8, x);
  });
  return d;
}

const LIST = 0x2000;
const bodyOf = (recs: Uint8Array[]): Uint8Array => concat(recs);
const classes = [classRec(7, -1), classRec(8, 0)];
const drawing = [
  layer("Plano", 0, 1),
  line(LIST, 10, 20, 30, 40),
  polygon(LIST, [
    [100, 200],
    [300, 200],
    [300, 400],
  ]),
  terminator(LIST),
];
// a sheet layer and its line: left out with what they hold, as 2010 leaves them
const sheet = [layer("Hoja", 0, 2), line(0x3000, 1, 2, 3, 4), terminator(0x3000)];

/** A file of these records, its header saved by `version` (both names), read by readContainer. */
function fileOf(version: string, recs: Uint8Array[]): Uint8Array {
  const blank = blankDrawing("mm");
  const h = blank.slice(0, 0x94 + 0x880);
  h.fill(0, 0x0e, 0x2e);
  h.set(new TextEncoder().encode(version), 0x0e);
  setU32be(h, 0, 0x880);
  setU32(h, 0x94, 0x880);
  const file = concat([h, bodyOf(recs)]);
  setU32be(file, 0x54, file.length);
  return file;
}
function readError(file: Uint8Array): string {
  try {
    readContainer(file);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
}

// 1. a VW13 file of 2008 records reads in the 2008 layout: layers, classes and objects come out
{
  const file = fileOf("VW12.5.0 VW13.0.1", [...classes, ...drawing, ...sheet]);
  const c = readContainer(file);
  check(c.converted === "2008", `a file saved as VW13 is read as the 2008 layout (${c.converted})`);
  const parts = splitRecords(c.raw).map((r) => new Rec(r.data));
  const lines = parts.filter((r) => r.type === 2);
  // the line is on the design layer and the sheet's is left out, so one line reads back
  check(lines.length === 1 && !!decodeShape(lines[0]), "the design layer's line reads back, the sheet layer's is left out");
  const doc = openVwx(file).doc;
  const layers = doc.layers();
  check(layers.length === 1 && layers[0].name === "Plano", `the design layer reads back by its name (${layers.map((l) => l.name).join(", ")})`);
  // (the synthetic file has no class list (57) or name table (55), so classes() does not list them; their records are counted below)
  const kinds = doc.objects(layers[0].id).map((o) => o.kind).sort().join(" ");
  check(kinds === "line polyline" || kinds === "polyline line" || kinds === "line polygon" || kinds === "polygon line", `its line and polygon are objects (${kinds})`);
}

// 2. the year gate: a 2008 file with 2010's 692-byte layer is refused with the sizes found
{
  const wide = readError(fileOf("VW12.5.0 VW13.0.1", [...classes, layer("Plano", 0, 1, 0x2b4), ...drawing.slice(1)]));
  check(wide.includes("its layers are 692-byte records") && wide.includes("2008"), `a VW13 file with 692-byte layers is refused with their size: ${wide}`);
  // a 2010 (VW15) file with 2008's 628-byte layer is refused by the 2010 reader with its size
  const as2010 = legacyRecords("narrow", bodyOf([...classes, ...drawing]), 2010);
  check(as2010?.tally?.get(31)?.threw === 1, "the 2010 reader does not take a 628-byte layer: it counts it as one its converter threw on");
  // a class of another size is refused with the sizes found
  const cls = readError(fileOf("VW12.5.0 VW13.0.1", [record(110, 94, 0x1000, 9), ...drawing]));
  check(cls.includes("its classes are 110-byte records") && cls.includes("2008"), `a VW13 file with 110-byte classes is refused with their size: ${cls}`);
}

// 3. the layer's size is what the 2008 reader expects, and a 2008 body reads through legacyRecords with its kind
{
  const body = bodyOf([...classes, ...drawing]);
  const read = legacyRecords("narrow", body, 2008);
  check(read !== null && read.kind === "2008", `a 2008 body reads with the kind 2008 (${read?.kind})`);
  // two classes, the layer, the line, the polygon and the list's terminator (kept as a record)
  check(read !== null && read.records.length === classes.length + 4, `its layer, line, polygon, terminator and class records read (${read?.records.length})`);
}

// 4. with OLD_VWX set: every public VW13 save under it opens; print what it holds; nothing throws; objects in sane bounds
const root = process.env.OLD_VWX?.replace(/^~/, process.env.HOME ?? "");
if (!root) {
  console.log("skip the real files (set OLD_VWX to the openvwx-scratch folder)");
} else {
  const walk = (dir: string): string[] => {
    const out: string[] = [];
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) out.push(...walk(p));
      else if (f.endsWith(".vwx")) out.push(p);
    }
    return out;
  };
  const dirs = [join(root, "version-samples/vwx/found-2026-12-21"), join(root, "public-vwx/brudgers")];
  let files = 0;
  for (const dir of dirs) {
    for (const p of walk(dir)) {
      const bytes = new Uint8Array(readFileSync(p));
      if (!Buffer.from(bytes.subarray(0x0e, 0x3a)).toString("latin1").includes("VW13")) continue;
      files++;
      try {
        const doc = openVwx(bytes).doc;
        const kinds = new Map<string, number>();
        let sane = true;
        let n = 0;
        for (const l of doc.layers()) {
          for (const o of doc.objects(l.id)) {
            kinds.set(o.kind, (kinds.get(o.kind) ?? 0) + 1);
            n++;
            const b = (o.shape as { bbox?: { x0: number; y0: number; x1: number; y1: number } | null } | null)?.bbox;
            if (b && [b.x0, b.y0, b.x1, b.y1].some((v) => !Number.isFinite(v) || Math.abs(v) > 1e6)) sane = false;
          }
        }
        const ks = [...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k}:${c}`).join(" ") || "none";
        console.log(`    ${p.split("/").pop()}: layers ${doc.layers().length}, classes ${doc.classes().length}, objects ${n} (${ks})`);
        check(sane, `  ${p.split("/").pop()}: every object's bounds lie within 1e6 mm`);
      } catch (e) {
        check(false, `${p.split("/").pop()} opens (${(e as Error).message.slice(0, 200)})`);
      }
    }
  }
  check(files > 0, `${files} public VW13 saves found under OLD_VWX`);
}

console.log(failures ? `\n${failures} failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
