// Checks the measuring readers in vwxMeasure.ts under Node. Run from web/:
//   npx tsx src/core/vwxMeasure.check.ts
// Built in, with no file: each reader is run on bytes laid out here (a colour table, a font list
// entry, a sweep and a mesh), so the layouts they read are the ones written here.
// ROSETTA_DIR=<vwx-rosetta folder> also walks the public corpus: the colour table's counts agree
// with its names in every file, the font entries carry zero at +514 and one at +516, the sweep of
// spatial.sweep.asym reads as its case says and is drawn where Vectorworks' STEP export has it, and every
// mesh's +0x94 is a heap-like address.

import { readFileSync, readdirSync } from "node:fs";
import { readContainer } from "./container.ts";
import { splitRecords } from "./records.ts";
import { colourTable, fontEntries, meshWords, sweepAngles } from "./vwxMeasure.ts";
import { openVwx } from "./index.ts";
import { buildModel3d } from "./model3d.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function put16(b: Uint8Array, at: number, v: number): void {
  b[at] = v & 0xff;
  b[at + 1] = (v >>> 8) & 0xff;
}
function put32(b: Uint8Array, at: number, v: number): void {
  for (let k = 0; k < 4; k++) b[at + k] = (v >>> (8 * k)) & 0xff;
}
function putF64(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset + at, 8).setFloat64(0, v, true);
}
function putF32(b: Uint8Array, at: number, v: number): void {
  new DataView(b.buffer, b.byteOffset + at, 4).setFloat32(0, v, true);
}
const tag = (b: Uint8Array, at: number, s: string): void => {
  for (let k = 0; k < 4; k++) b[at + k] = s.charCodeAt(k);
};

// ---- a colour table, laid out as the file has it ---------------------------------------------
// 4 slots: slot 0 white (C, M, Y, K all 0), slot 1 named "A" (C 1), slot 2 unnamed and flagged, slot 3 free.
function colourRecord(): Uint8Array {
  const sections: { id: number; type: number; data: Uint8Array }[] = [];
  const u32s = (vals: number[]): Uint8Array => {
    const b = new Uint8Array(vals.length * 4);
    vals.forEach((v, i) => put32(b, 4 * i, v));
    return b;
  };
  const f32s = (vals: number[]): Uint8Array => {
    const b = new Uint8Array(vals.length * 4);
    vals.forEach((v, i) => putF32(b, 4 * i, v));
    return b;
  };
  const pool = new Uint8Array(8); // slot 0: NUL at 0; slot 1: "A" + NUL at 2; slot 2: NUL at 6
  pool[2] = 0x41;
  sections.push({ id: 1, type: 8, data: u32s([3]) });
  sections.push({ id: 2, type: 8, data: f32s([0, 1, 0, 0]) });
  sections.push({ id: 3, type: 8, data: f32s([0, 0, 1, 0]) });
  sections.push({ id: 4, type: 8, data: f32s([0, 0, 0, 1]) });
  sections.push({ id: 5, type: 8, data: f32s([0, 0, 0, 0]) });
  sections.push({ id: 6, type: 1, data: Uint8Array.of(0, 0, 1, 0) });
  sections.push({ id: 7, type: 8, data: u32s([0, 2, 6, 6]) });
  sections.push({ id: 8, type: 8, data: u32s([2, 4, 2, 0]) });
  sections.push({ id: 9, type: 8, data: u32s([8]) });
  sections.push({ id: 10, type: 1, data: pool });
  // each section: u16 element type, u32 count, data; the directory gives each one's offset
  const bodies = sections.map((s) => {
    const head = new Uint8Array(6);
    put16(head, 0, s.type);
    put32(head, 2, s.type === 8 ? s.data.length / 4 : s.data.length);
    const out = new Uint8Array(6 + s.data.length);
    out.set(head, 0);
    out.set(s.data, 6);
    return out;
  });
  const dirEnd = 0x60 + 6 * sections.length;
  const total = bodies.reduce((n, b) => n + b.length, 0);
  const rec = new Uint8Array(0x50 + dirEnd - 0x50 + total);
  tag(rec, 0x50, "TDMD");
  put16(rec, 0x54, 5);
  tag(rec, 0x56, "NDCD");
  put16(rec, 0x5a, sections.length);
  put32(rec, 0x5c, total);
  let at = dirEnd;
  sections.forEach((s, i) => {
    put16(rec, 0x60 + 6 * i, s.id);
    put32(rec, 0x60 + 6 * i + 2, at - 0x60);
    rec.set(bodies[i], at);
    at += bodies[i].length;
  });
  return rec;
}

const ct = colourTable(colourRecord());
check(ct !== null, "colour table: the synthetic root reads");
if (ct) {
  check(ct.slots === 4 && ct.inUse === 3, "colour table: section 2 gives 4 slots, section 1 gives 3 in use");
  check(ct.cmyk(0).every((v) => v === 0), "colour table: slot 0 is C, M, Y, K all 0 (white)");
  check(ct.cmyk(1)[0] === 1 && ct.cmyk(1)[1] === 0, "colour table: slot 1 reads C 1 from section 2");
  check(ct.flag(2) === 1 && ct.flag(0) === 0, "colour table: section 6 flags slot 2 and not slot 0");
  check(ct.name(1) === "A" && ct.name(0) === "" && ct.nameBytes(0) === 2 && ct.nameBytes(3) === 0, "colour table: names come from the pool through sections 7 and 8; 2 bytes is unnamed, 0 free");
  check(ct.poolUsed === 8, "colour table: section 9 is the pool's bytes in use");
}

// ---- a font list entry ------------------------------------------------------------------------
{
  const rec = new Uint8Array(0x52 + 518);
  put16(rec, 0x50, 1);
  const p = 0x52;
  put16(rec, p + 2, 33);
  "Arial".split("").forEach((c, k) => put16(rec, p + 4 + 2 * k, c.charCodeAt(0)));
  rec[p + 516] = 1;
  const [e] = fontEntries(rec);
  check(e !== undefined && e.name === "Arial" && e.id === 33, "font list: entry 0 reads its id and its UTF-16 name");
  check(e !== undefined && e.tail16 === 0 && e.flag8 === 1 && e.last8 === 0, "font list: +514 u16 0, +516 u8 1, +517 u8 0 read from the entry");
}

// ---- a sweep (type 34) and a mesh (type 40) ----------------------------------------------------
{
  const sw = new Uint8Array(356);
  putF64(sw, 0x140, 4.25);
  putF64(sw, 0x148, 7.5);
  putF64(sw, 0x150, 12.5);
  putF64(sw, 0x158, 287.5);
  const a = sweepAngles(sw);
  check(a.at140 === 4.25 && a.at148 === 7.5 && a.at150 === 12.5 && a.at158 === 287.5, "sweep: the four angles read at +0x140, +0x148, +0x150 and +0x158");
}
{
  const m = new Uint8Array(0xd4 + 28 * 2);
  put32(m, 0xd0, 2);
  put32(m, 0xd4 + 24, 0x6f8841b8);
  put32(m, 0xd4 + 28 + 24, 0x100);
  m[0x8c + 4] = 5;
  m[0x94 + 5] = 0x60;
  const w = meshWords(m);
  check(w.count === 2 && w.words[0] === 0x6f8841b8 && w.words[1] === 0x100, "mesh: the vertex words are the u32 at +24 of each 28-byte vertex");
  check(w.at8c === 0x5_0000_0000n && w.at94 === 0x6000_0000_0000n, "mesh: +0x8c and +0x94 read as u64");
}

// ---- the public corpus, when given ------------------------------------------------------------
const rosetta = process.env.ROSETTA_DIR;
if (rosetta) {
  const recordsOf = (path: string) => splitRecords(readContainer(new Uint8Array(readFileSync(path))).raw);
  const files: string[] = [];
  for (const f of readdirSync(`${rosetta}/sources`)) if (f.endsWith(".vwx")) files.push(`${rosetta}/sources/${f}`);
  for (const dir of readdirSync(`${rosetta}/files`)) for (const f of readdirSync(`${rosetta}/files/${dir}`)) if (/\.v202[2-6]\.vwx$/.test(f)) files.push(`${rosetta}/files/${dir}/${f}`);

  let tables = 0, badCount = 0, fontRows = 0, fontBad = 0, meshes = 0, meshHigh = 0, meshLow = 0;
  for (const f of files) {
    const recs = recordsOf(f);
    for (const r of recs) {
      if (r.kind === 76) {
        const t = colourTable(r.data);
        if (t) {
          tables++;
          let end = 0, used = 0;
          for (let i = 0; i < t.slots; i++) {
            const len = t.nameBytes(i);
            if (len) used++;
            if (len) end = Math.max(end, t.nameOffset(i) + len);
          }
          if (end !== t.poolUsed || used !== t.inUse) badCount++;
        }
      }
      if (r.kind === 74) for (const e of fontEntries(r.data)) {
        fontRows++;
        if (e.tail16 !== 0 || e.flag8 !== 1 || e.last8 !== 0) fontBad++;
      }
      if (r.kind === 40) {
        meshes++;
        const w = meshWords(r.data);
        if (w.at94 >> 32n === 0x6000n) meshHigh++;
        if (w.at8c >> 32n === 5n) meshLow++;
      }
    }
  }
  console.log(`rows: ${files.length} files, ${tables} colour tables, ${fontRows} font entries, ${meshes} meshes`);
  check(tables > 0 && badCount === 0, "rosetta: every colour table's section 9 is its names' end and section 1 counts the named slots");
  check(fontRows > 0 && fontBad === 0, "rosetta: every font entry has +514 0, +516 1 and +517 0 (the 2022 Ladybug drawing is not in this corpus)");
  check(meshes > 0 && meshHigh === meshes, "rosetta: every mesh's +0x94 has high dword 0x6000 (heap-like)");
  check(meshes > 0 && meshLow === meshes, "rosetta: every mesh's +0x8c has high dword 5");

  const sweep = (path: string) => recordsOf(path).find((r) => r.kind === 34);
  for (const path of [`${rosetta}/sources/spatial.sweep.asym.vwx`, `${rosetta}/files/spatial.sweep.asym/spatial.sweep.asym.v2023.vwx`]) {
    const r = sweep(path);
    const a = r ? sweepAngles(r.data) : null;
    check(a !== null && a.at140 === 4.25 && a.at150 === 12.5 && a.at148 === 7.5 && a.at158 === 287.5, `rosetta: ${path.split("/").pop()} reads pitch 4.25 at +0x140 and start 12.5 at +0x150`);
  }

  // the sweep drawn in 3D starts and ends where Vectorworks' own STEP export of the same case has its caps:
  // the profile's outer corner at (19.89, 2.5, 8.54), 12.5 degrees from +z, and its top 3.39 (4.25 x 287.5 / 360) higher at 300 degrees
  const asym = `${rosetta}/files/spatial.sweep.asym/spatial.sweep.asym.v2023.vwx`;
  const mesh = buildModel3d(openVwx(new Uint8Array(readFileSync(asym)), "spatial.sweep.asym.v2023.vwx").doc)[0];
  const t = mesh?.triangles ?? new Float32Array();
  let low = Infinity;
  let high = -Infinity;
  for (let i = 1; i < t.length; i += 3) {
    low = Math.min(low, t[i]);
    high = Math.max(high, t[i]);
  }
  const near = (x: number, y: number, z: number): boolean => {
    for (let i = 0; i < t.length; i += 3) if (Math.hypot(t[i] - x, t[i + 1] - y, t[i + 2] - z) < 0.02) return true;
    return false;
  };
  check(near(19.89, 2.5, 8.54), "rosetta: the pitched sweep's start cap is where Vectorworks' STEP has it (12.5 degrees from +z)");
  check(Math.abs(high - low - (13.25 - 2.5 + (4.25 * 287.5) / 360)) < 0.02, "rosetta: the pitched sweep rises by its pitch over its arc");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all vwxMeasure checks passed");
