// Checks the Rhino linetype, hatch pattern flag, notes and preview readers, and the lights, linetypes and document info the
// .3dm reader gives, under Node with rhino3dm loaded from web/node_modules. Run from web/:
//   npx tsx packages/rhino/src/rhinoLinetype.check.ts
// The layouts are built in code (archive 4 and 80 linetype records, an archive 90 hatch pattern, a notes record and a
// compressed preview bitmap) and read back. With RHINO_SAMPLES naming the folder of public files, every file's linetype
// table is compared with rhino3dm's, name by name and segment by segment. A file built with rhino3dm (a dashed layer, a
// light) goes through parse3dm. The checks prove what the reader reads from these bytes: none of the public files has
// an archive 90 hatch pattern, and none has a linetype with always-model-distances set, so those two layouts are only
// proved against the bytes built here, from openNURBS' layout.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import rhino3dm from "rhino3dm";
import type { Rhino } from "./read.ts";
import { parse3dm, type RhinoMeshFile, type RhinoShape } from "./read.ts";
import { readLinetypes } from "./rhinoLinetype.ts";
import { readHatchPatterns } from "./rhinoHatch.ts";
import { readProperties } from "./rhinoProperties.ts";
import { readRhinoPages } from "./rhinoPages.ts";
import { deflate, inflate } from "@rodeo.build/codecs";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;

// --- building the bytes ----------------------------------------------------------------------------------------------

/** A growable byte writer with little-endian fields. */
class W {
  bytes: number[] = [];
  u8(v: number): this {
    this.bytes.push(v & 0xff);
    return this;
  }
  i32(v: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, true);
    this.bytes.push(...b);
    return this;
  }
  u32(v: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0, true);
    this.bytes.push(...b);
    return this;
  }
  f64(v: number): this {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, true);
    this.bytes.push(...b);
    return this;
  }
  raw(b: ArrayLike<number>): this {
    this.bytes.push(...Array.from(b));
    return this;
  }
  /** an ON_wString: the length in UTF-16 units with the zero, then the units */
  wstr(s: string): this {
    this.i32(s.length + 1);
    for (const ch of s) this.bytes.push(ch.charCodeAt(0) & 0xff, (ch.charCodeAt(0) >> 8) & 0xff);
    return this.u8(0).u8(0);
  }
  uuid(hex: string): this {
    // the first three fields little-endian, the rest as they are
    const h = hex.replace(/-/g, "");
    const le = (s: string): number[] => (s.match(/../g) ?? []).reverse().map((x) => parseInt(x, 16));
    return this.raw([...le(h.slice(0, 8)), ...le(h.slice(8, 12)), ...le(h.slice(12, 16)), ...(h.slice(16).match(/../g) ?? []).map((x) => parseInt(x, 16))]);
  }
  arr(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

/** A chunk: its typecode, its length (4 bytes before archive 50, 8 from it), and the body; a CRC bit adds 4 bytes. */
function chunk(code: number, body: Uint8Array, wide: boolean): Uint8Array {
  const crc = (code & 0x8000) !== 0;
  const len = body.length + (crc ? 4 : 0);
  const w = new W().u32(code);
  if (wide) {
    w.u32(len).u32(0);
  } else {
    w.u32(len);
  }
  return new Uint8Array([...w.bytes, ...body, ...(crc ? [0, 0, 0, 0] : [])]);
}

/** A chunk version: the major and the minor, two ints. */
const version = (major: number, minor: number): Uint8Array => new W().i32(major).i32(minor).arr();

/** A table record: a table record chunk holding the openNURBS class wrapper, whose data is the class data chunk. */
function classRecord(code: number, data: Uint8Array, wide: boolean): Uint8Array {
  const uuid = chunk(0x2fffb, new W().uuid("26f10a24-7d13-4f05-8fda-8e364daf8ea6").arr(), wide);
  const cdata = chunk(0x2fffc, data, wide);
  const cls = chunk(0x27ffa, new Uint8Array([...uuid, ...cdata]), wide);
  return chunk(code, cls, wide);
}

/** A 3DM file: the start section, then the given chunks, and the end-of-file mark. */
function file3dm(archive: number, parts: Uint8Array[], wide: boolean): Uint8Array {
  const head = new W().raw(new TextEncoder().encode("3D Geometry File Format ")).raw(new TextEncoder().encode(String(archive).padStart(8, " ")));
  const body = parts.flatMap((p) => [...p]);
  const eof = chunk(0x7fff, new Uint8Array(wide ? 8 : 4), wide);
  return new Uint8Array([...head.bytes, ...body, ...eof]);
}

/** A table: its typecode and length, then its records and the end-of-table mark (its code, the rest zero). */
function table(code: number, records: Uint8Array[], wide: boolean): Uint8Array {
  const end = new Uint8Array(wide ? 12 : 8);
  new DataView(end.buffer).setUint32(0, 0xffffffff, true);
  const body = [...records.flatMap((r) => [...r]), ...end];
  const w = new W().u32(code);
  if (wide) w.u32(body.length).u32(0);
  else w.u32(body.length);
  return new Uint8Array([...w.bytes, ...body]);
}

/** Linetype record (chunk version 1 for archives below 60, 2 from it), from its fields. */
function linetypeV1(index: number, name: string, id: string, segs: [number, boolean][], wide: boolean): Uint8Array {
  const w = new W().raw(version(1, 1)).i32(index).wstr(name).i32(segs.length);
  for (const [len, line] of segs) w.f64(len).u32(line ? 0 : 1);
  w.uuid(id);
  return chunk(0x40008000, w.arr(), wide);
}

/** The model attributes chunk: name, index and id set, each with its status byte. */
function attrsChunk(index: number, name: string, id: string, wide: boolean): Uint8Array {
  const w = new W().raw(version(1, 0));
  w.u8(0); // serial numbers not set
  w.u8(1).uuid(id); // id
  w.u8(0); // component type not set
  w.u8(1).i32(index); // index
  w.u8(1).wstr(name); // name
  return chunk(0x40008002, w.arr(), wide);
}

/** A chunk version 2 linetype: the attributes, the segments, then the items (code byte and value) and a zero. */
function linetypeV2(index: number, name: string, id: string, segs: [number, boolean][], items: Uint8Array, minor: number, wide: boolean): Uint8Array {
  const w = new W().raw(version(2, minor)).raw(attrsChunk(index, name, id, wide)).i32(segs.length);
  for (const [len, line] of segs) w.f64(len).u32(line ? 0 : 1);
  w.raw(items).u8(0);
  return chunk(0x40008000, w.arr(), wide);
}

/** Item bytes: cap (1) flat, join (2) bevel, width (3) 2.5, units (4) 2, always model distances (6) on. */
const ITEMS_ALL = new W().u8(1).u8(0).u8(2).u8(1).u8(3).f64(2.5).u8(4).u8(2).u8(6).u8(1).arr();

/**
 * A hatch pattern record: the class data's chunk holds the version, the model attributes (the status-byte chunk of archive
 * 90, the older bits chunk archive 80 holds), the fill type, the description, the lines chunk (none for a solid), then
 * archive 90's unit system and flag. `flag` null leaves those two bytes out, as archive 80 does.
 */
const HATCH_ID = "11111111-2222-3333-4444-555555555555";
function hatchRecord(archive: number, flag: boolean | null, wide: boolean): Uint8Array {
  const attrs =
    archive >= 90
      ? chunk(0x40008002, new W().raw(version(1, 0)).u8(0).u8(1).uuid(HATCH_ID).u8(0).u8(1).i32(0).u8(1).wstr("Solid").arr(), wide)
      : chunk(0x40008000, new W().raw(version(1, 0)).u32(13).uuid(HATCH_ID).i32(0).wstr("Solid").arr(), wide);
  const lines = chunk(0x40008000, new W().i32(0).arr(), wide);
  const tail = flag === null ? [] : [0x06, flag ? 1 : 0];
  const body = new Uint8Array([...version(1, 0), ...attrs, ...new W().i32(0).wstr("").arr(), ...lines, ...tail]);
  return classRecord(0x20008000, chunk(0x40008000, body, wide), wide);
}

// --- the linetype reader ---------------------------------------------------------------------------------------------

const ID = "0ef9bbed-0d4b-42d2-8e1d-c0be77164e19";
{
  // archive 4: chunk version 1 (index, name, segments, id)
  const rec = classRecord(0x20008078, linetypeV1(3, "Dashed", ID, [[5, true], [5, false]], false), false);
  const bytes = file3dm(4, [table(0x10000023, [rec], false)], false);
  const got = readLinetypes(bytes);
  check(got.length === 1, "archive 4: one linetype read from a table of one record");
  check(got[0]?.name === "Dashed" && got[0]?.index === 3 && got[0]?.id === ID, `archive 4: name, index and id (${got[0]?.name}, ${got[0]?.index}, ${got[0]?.id})`);
  check(got[0]?.segments.length === 2 && got[0].segments[0].line && near(got[0].segments[0].length, 5) && !got[0].segments[1].line, "archive 4: dash then space, 5 each");
  check(got[0]?.alwaysModelDistances === false && got[0]?.width === 1 && got[0]?.widthUnits === 0, "archive 4: no flag, width 1 and no units (the defaults)");
}
{
  // archive 80: chunk version 2.1 with cap, join, width, units and the always-model flag set
  const rec = classRecord(0x20008078, linetypeV2(7, "Centre Model", ID, [[2.5, true], [0.5, false], [0, true], [0.5, false]], ITEMS_ALL, 3, true), true);
  const bytes = file3dm(80, [table(0x10000023, [rec], true)], true);
  const got = readLinetypes(bytes);
  check(got.length === 1 && got[0].name === "Centre Model" && got[0].index === 7, "archive 80: name and index come from the attributes chunk");
  check(got[0]?.segments.length === 4 && near(got[0].segments[2].length, 0) && got[0].segments[2].line, "archive 80: a dot is a line of length 0");
  check(got[0]?.alwaysModelDistances === true, "archive 80: the always-model-distances item sets the flag");
  check(got[0]?.width === 2.5 && got[0]?.widthUnits === 2, `archive 80: width 2.5 and units 2 read after cap and join (${got[0]?.width}, ${got[0]?.widthUnits})`);
}
{
  // archive 80, chunk version 2.0: no items, so the flag, width and units are their defaults
  const rec = classRecord(0x20008078, linetypeV2(1, "Plain", ID, [[4, true], [1, false]], new Uint8Array(0), 0, true), true);
  const got = readLinetypes(file3dm(80, [table(0x10000023, [rec], true)], true));
  check(got.length === 1 && got[0].alwaysModelDistances === false && got[0].width === 1, "archive 80, version 2.0: no items gives printed distances and width 1");
}
{
  // a damaged record is left out and the good one still comes in
  const good = classRecord(0x20008078, linetypeV1(0, "Good", ID, [[1, true], [1, false]], false), false);
  const bad = classRecord(0x20008078, new Uint8Array([9, 0, 0, 0, 9, 0, 0, 0]), false);
  const got = readLinetypes(file3dm(4, [table(0x10000023, [bad, good], false)], false));
  check(got.length === 1 && got[0].name === "Good", "a damaged linetype record is left out and the next one still comes in");
  check(readLinetypes(new Uint8Array(40)).length === 0 && readLinetypes(new Uint8Array(0)).length === 0, "bytes that are not a .3dm file give no linetypes, and nothing throws");
}

// --- the hatch pattern flag (archive 90) and the pattern's name ------------------------------------------------------

function hatchTable(records: Uint8Array[], archive: number, wide: boolean): Uint8Array {
  return file3dm(archive, [table(0x10000022, records, wide)], wide);
}
{
  const pats = readHatchPatterns(hatchTable([hatchRecord(90, true, true)], 90, true));
  check(pats.length === 1 && pats[0].alwaysModelDistances === true && pats[0].name === "Solid", `archive 90: the flag after the lines reads as model distances, and the name (${pats[0]?.name}, ${pats[0]?.alwaysModelDistances})`);
}
{
  const pats = readHatchPatterns(hatchTable([hatchRecord(90, false, true)], 90, true));
  check(pats.length === 1 && pats[0].alwaysModelDistances === false, "archive 90: a zero flag reads as printed distances");
}
{
  // archive 80 has no flag, so null (the file does not say), and its name is read from the older attributes chunk
  const pats = readHatchPatterns(hatchTable([hatchRecord(80, null, true)], 80, true));
  check(pats.length === 1 && pats[0].alwaysModelDistances === null && pats[0].name === "Solid", "archive 80: no flag in the record, so the flag is null, and the name reads");
}

// --- notes and preview -------------------------------------------------------------------------------------------------

{
  // notes: chunk version 1.1, HTML off, the text, visible, the window, locked
  const notes = new W().raw(version(1, 1)).i32(0).wstr("Check the walls").i32(1).i32(10).i32(20).i32(300).i32(400).u8(1).arr();
  const rec = chunk(0x20008022, notes, true);
  const props = table(0x10000014, [rec], true);
  const got = readProperties(file3dm(80, [props], true));
  check(got.notes?.text === "Check the walls" && got.notes.visible && got.notes.locked === true && got.notes.html === false, `notes: text, visible and locked read (${JSON.stringify(got.notes)})`);
}
{
  // a bitmap: 3 by 2 pixels, 24 bits, bottom up, rows padded to 4 bytes; the bits are one zlib stream after the size
  const width = 3;
  const height = 2;
  const stride = 12; // 9 bytes of pixels padded to 12
  const pixel = (x: number, y: number): number[] => [x * 60 + 10, y * 100 + 20, 200]; // b, g, r in the file: colours are b, g, r
  const bits = new Uint8Array(stride * height);
  for (let row = 0; row < height; row++) {
    // bottom up: file row 0 is the image's bottom row (y = height - 1 - row... here row is the file's own order)
    const y = height - 1 - row;
    for (let x = 0; x < width; x++) {
      const [b, g, r] = pixel(x, y);
      bits.set([b, g, r], row * stride + x * 3);
    }
  }
  const header = new W().i32(40).i32(width).i32(height).raw([1, 0, 24, 0]).i32(0).i32(bits.length).i32(0).i32(0).i32(0).i32(0).arr();
  const z = deflate(bits);
  const blob = new Uint8Array([...header, ...new W().i32(bits.length).arr(), ...z]);
  const rec = chunk(0x20008025, blob, true);
  const got = readProperties(file3dm(80, [table(0x10000014, [rec], true)], true));
  check(got.preview !== null && got.preview.width === 3 && got.preview.height === 2, `preview: a 3 by 2 bitmap decodes (${got.preview?.width}x${got.preview?.height})`);
  if (got.preview) {
    const png = got.preview.png;
    const sig = [137, 80, 78, 71, 13, 10, 26, 10];
    check(sig.every((v, i) => png[i] === v), "preview: a PNG signature");
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    check(dv.getUint32(16) === 3 && dv.getUint32(20) === 2 && png[24] === 8 && png[25] === 2, "preview: IHDR 3 by 2, 8 bits, RGB");
    // the IDAT chunk: its data inflates to the scanlines, top row first, filter 0, RGB
    let at = 8;
    let idat: Uint8Array | null = null;
    while (at + 8 <= png.length) {
      const len = dv.getUint32(at);
      const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
      if (type === "IDAT") idat = png.subarray(at + 8, at + 8 + len);
      at += 12 + len;
    }
    const scan = idat ? inflate(idat) : new Uint8Array(0);
    const want: number[] = [];
    for (let y = 0; y < height; y++) {
      want.push(0);
      for (let x = 0; x < width; x++) {
        const [b, g, r] = pixel(x, y);
        want.push(r, g, b);
      }
    }
    check(scan.length === want.length && want.every((v, i) => scan[i] === v), "preview: the pixels come back RGB, top row first, bottom-up rows flipped");
  }
}

// --- rhino3dm-built files: lights, a dashed layer, document info ---------------------------------------------------

const rhino: Rhino = await rhino3dm();
{
  const f = new rhino.File3dm();
  const lt = new rhino.Linetype();
  lt.name = "Test dash";
  lt.appendSegment(4, true);
  lt.appendSegment(2, false);
  f.linetypes().add(lt);
  const ltIndex = f.linetypes().count - 1;
  const layer = new rhino.Layer();
  layer.name = "Dashes";
  layer.linetypeIndex = ltIndex;
  f.layers().add(layer);
  const attrs = new rhino.ObjectAttributes();
  attrs.layerIndex = f.layers().count - 1;
  const line = new rhino.LineCurve([0, 0, 0], [20, 0, 0]);
  f.objects().add(line, attrs);
  const light = new rhino.Light();
  light.location = [1, 2, 3];
  light.direction = [0, 0, -1];
  light.intensity = 0.5;
  light.isEnabled = true;
  light.lightStyle = rhino.LightStyle.WorldPoint;
  light.name = "Lamp";
  const lattrs = new rhino.ObjectAttributes();
  lattrs.name = "Lamp";
  f.objects().add(light, lattrs);
  const bytes = f.toByteArray();
  const got = parse3dm(bytes, rhino);
  // a file's 2D objects sit at its top level and in its tree's groups (as rhino.check.ts reads them)
  const shapesIn = (out: RhinoMeshFile): RhinoShape[] => {
    const all: RhinoShape[] = [...((out.shapes ?? []) as RhinoShape[])];
    const walk = (n: { shapes?: readonly unknown[]; groups: readonly { groups: readonly unknown[] }[] }): void => {
      all.push(...((n.shapes ?? []) as RhinoShape[]));
      (n.groups as typeof n.groups).forEach(walk as never);
    };
    if (out.tree) walk(out.tree.top as never);
    return all;
  };
  const dashed = shapesIn(got).find((s) => s.shape.kind === "line");
  check((got.linetypes ?? []).some((x) => x.name === "Test dash"), "rhino3dm file: its linetype comes in with its name");
  check(!!dashed && (dashed.lineType !== undefined || dashed.printedLineType !== undefined), "rhino3dm file: the dashed line carries its linetype");
  const pattern = dashed?.printedLineType?.dashes ?? dashed?.lineType?.dashes;
  check(!!pattern && pattern.length === 2 && near(pattern[0], 4, 1e-6) && near(pattern[1], -2, 1e-6), `rhino3dm file: dashes 4 and -2 in millimetres (${JSON.stringify(pattern)})`);
  check((got.lights ?? []).length === 1 && got.lights?.[0].kind === "point" && got.lights?.[0].name === "Lamp", "rhino3dm file: a point light comes in with its kind and name");
  check(near(got.lights?.[0].brightness ?? -1, 0.5) && near(got.lights?.[0].at[2] ?? -1, 3) && got.lights?.[0].on === true, "rhino3dm file: brightness (its intensity), position and on");
  check(got.info?.application !== undefined && got.info.tolerances.model.absolute > 0, `rhino3dm file: document info with tolerances (${got.info?.tolerances.model.absolute})`);
  check(got.info?.revisions !== undefined && typeof got.info.revisions.saves === "number", "rhino3dm file: revisions with a save count");
  f.destroy?.();
}

// --- the linetype display scale: the settings attributes chunk -----------------------------------------------------

{
  /** a file of only a settings table holding the given chunks, archive 70 (8-byte lengths) or 4 */
  const fileOf = (archive: number, chunks: Uint8Array[]): Uint8Array => {
    const wide = archive >= 50;
    const head = new W().raw([..."3D Geometry File Format "].map((c) => c.charCodeAt(0))).raw([...String(archive).padStart(8, " ")].map((c) => c.charCodeAt(0)));
    const end = wide ? new W().u32(0xffffffff).u32(0).u32(0).arr() : new W().u32(0xffffffff).u32(0).arr();
    const table = chunk(0x10000015, Uint8Array.from(chunks.flatMap((c) => [...c]).concat([...end])), wide);
    return new W().raw(head.arr()).raw(table).raw(end).arr();
  };
  // TCODE_SETTINGS_ATTRIBUTES: a version byte (major in the high nibble), the scale, then the plot colour and the rest
  const attributes = (versionByte: number, scale: number, wide: boolean): Uint8Array =>
    chunk(0x20008134, new W().u8(versionByte).f64(scale).u32(0).i32(0).i32(-1).i32(0).arr(), wide);
  const v7 = readRhinoPages(fileOf(70, [attributes(0x17, 2.5, true)]), false);
  check(v7?.linetypeScale === 2.5, `settings attributes 1.7 (archive 70): linetype display scale 2.5 (${v7?.linetypeScale})`);
  const v4 = readRhinoPages(fileOf(4, [attributes(0x16, 0.25, false)]), false);
  check(v4?.linetypeScale === 0.25, `settings attributes 1.6 (archive 4, 4-byte lengths): linetype display scale 0.25 (${v4?.linetypeScale})`);
  const other = readRhinoPages(fileOf(70, [attributes(0x27, 3, true)]), false);
  check(other !== null && other.linetypeScale === null, `settings attributes of another major version: not read (${other?.linetypeScale})`);
  const none = readRhinoPages(fileOf(3, []), false);
  check(none !== null && none.linetypeScale === null, `no settings attributes chunk (Rhino 3 and before): null (${none?.linetypeScale})`);
}

// --- the public files, when RHINO_SAMPLES names them --------------------------------------------------------------

const dir = process.env.RHINO_SAMPLES;
if (dir) {
  const list: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".3dm")) list.push(p);
    }
  };
  walk(dir);
  let withTables = 0;
  let mismatches = 0;
  const scales = new Map<string, number>();
  for (const p of list) {
    const bytes = new Uint8Array(readFileSync(p));
    const scale = String(readRhinoPages(bytes, false)?.linetypeScale ?? "none");
    scales.set(scale, (scales.get(scale) ?? 0) + 1);
    const mine = readLinetypes(bytes);
    const file = rhino.File3dm.fromByteArray(bytes);
    const t = file.linetypes();
    const theirs: string[] = [];
    for (let i = 0; i < t.count; i++) {
      const lt = t.get(i);
      const segs: string[] = [];
      for (let k = 0; k < lt.segmentCount; k++) {
        const sg = lt.getSegment(k) as unknown as [number, boolean];
        segs.push(`${Number(sg[0]).toFixed(6)}${sg[1] ? "L" : "S"}`);
      }
      theirs.push(`${lt.name}|${segs.join(" ")}`);
    }
    if (theirs.length) withTables++;
    const mineS = mine.map((m) => `${m.name}|${m.segments.map((s) => `${s.length.toFixed(6)}${s.line ? "L" : "S"}`).join(" ")}`);
    if (mineS.join("\n") !== theirs.join("\n")) {
      mismatches++;
      console.log(`     ${p}: ${mine.length} read, rhino3dm ${theirs.length}`);
    }
    file.destroy?.();
  }
  check(mismatches === 0, `public files: every linetype table agrees with rhino3dm (${list.length} files, ${withTables} with a table, ${mismatches} differ)`);
  // every public file from Rhino 4 has the chunk, almost all with a scale of 1 (one has 25, a scale its author set); none before has it
  console.log(`     linetype display scales: ${[...scales].map(([k, n]) => `${k} ${n}`).join(", ")}`);
  check([...scales.keys()].every((k) => k === "none" || (Number.isFinite(Number(k)) && Number(k) > 0)), "public files: every linetype display scale read is a positive number");
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all linetype checks passed");
