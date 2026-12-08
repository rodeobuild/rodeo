// Checks the E57 reader under Node. Run from web/:
//   npx tsx packages/e57/src/e57.check.ts
// E57 files are built here in code: the 48-byte header, 1024-byte pages with big-endian CRC-32C, the XML
// section, and binary sections of data packets with bit-packed fields whose bits carry across packets (a
// record straddles a packet boundary), an index packet and an empty packet between the data packets. The
// scans cover Cartesian ScaledInteger and Float (single and double) points, spherical points with an invalid
// state, colour and intensity limits (a ScaledInteger limit is scaled by its own scale), a pose (a quarter
// turn and a translation), two scans with one lacking colour, a 2D image counted, and the files that must be
// refused or left out. A seeded run of corrupted copies must each read or refuse with an Error.
// With E57_SAMPLES set to a folder, each .e57 in it is read and a row printed, and its point count and the sums
// of x, y and z are checked against pye57 0.4 (libE57Format) for the same file (table below). Files pye57
// cannot read have their expected result written out (refused, or read with a warning).

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseE57 } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

// ---- A writer for the E57 layout (the test's own; it follows the standard's structure, not the reader) ----

const PAGE = 1024;
const DATA = 1020;
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32c(b: Uint8Array, from: number, to: number): number {
  let c = 0xffffffff;
  for (let i = from; i < to; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** A logical byte position as the physical position in the file. */
const phys = (logical: number): number => Math.floor(logical / DATA) * PAGE + (logical % DATA);

/** One prototype field: its XML type and attributes, its bit or byte encoding, and its values. */
interface FieldDef {
  name: string;
  type: string;
  attrs: string;
  /** bits per record for an Integer or ScaledInteger (0 when its range is a single value) */
  bits?: number;
  /** the stored offset (0 .. 2^bits-1) of a value */
  toWord?: (v: number) => number;
  /** 4 or 8 for a Float: its raw IEEE bytes */
  float?: 4 | 8;
  /** a String field has no encoding Rodeo reads: the scan is left out */
  values: number[];
}

const bitsOf = (range: number): number => {
  let b = 0;
  for (let x = range; x >= 1; x = Math.floor(x / 2)) b++;
  return b;
};

function scaled(name: string, min: number, max: number, scale: number, values: number[]): FieldDef {
  return {
    name,
    type: "ScaledInteger",
    attrs: `minimum="${min}" maximum="${max}" scale="${scale}"`,
    bits: bitsOf(max - min),
    toWord: (v) => Math.round(v / scale) - min,
    values,
  };
}
function integer(name: string, min: number, max: number, values: number[]): FieldDef {
  return { name, type: "Integer", attrs: `minimum="${min}" maximum="${max}"`, bits: bitsOf(max - min), toWord: (v) => v - min, values };
}
function float(name: string, precision: "single" | "double", values: number[]): FieldDef {
  return { name, type: "Float", attrs: `precision="${precision}"`, float: precision === "single" ? 4 : 8, values };
}

/** Each field's stream: its bytes, bit-packed least significant bit first, or its raw float bytes. */
function stream(f: FieldDef): Uint8Array {
  const n = f.values.length;
  if (f.float) {
    const out = new Uint8Array(n * f.float);
    const dv = new DataView(out.buffer);
    f.values.forEach((v, i) => (f.float === 4 ? dv.setFloat32(i * 4, v, true) : dv.setFloat64(i * 8, v, true)));
    return out;
  }
  const bits = f.bits ?? 0;
  if (bits === 0) return new Uint8Array(0);
  const out = new Uint8Array(Math.ceil((n * bits) / 8));
  f.values.forEach((v, i) => {
    const w = f.toWord!(v);
    for (let b = 0; b < bits; b++) {
      if (Math.floor(w / 2 ** b) % 2 === 1) {
        const pos = i * bits + b;
        out[pos >> 3] |= 1 << (pos & 7);
      }
    }
  });
  return out;
}

/** The data packets of a section: each stream cut into `chunk` bytes per packet, an index packet and an empty packet after the first. */
function packets(streams: Uint8Array[], chunk: number, extra: boolean): Uint8Array {
  const k = streams.length;
  const total = Math.max(0, ...streams.map((s) => Math.ceil(s.length / chunk)));
  const parts: Uint8Array[] = [];
  for (let p = 0; p < total; p++) {
    const lens = streams.map((s) => Math.max(0, Math.min(chunk, s.length - p * chunk)));
    const body = 6 + 2 * k + lens.reduce((a, b) => a + b, 0);
    const plen = Math.max(8, Math.ceil(body / 4) * 4);
    const pk = new Uint8Array(plen);
    const dv = new DataView(pk.buffer);
    pk[0] = 1;
    dv.setUint16(2, plen - 1, true);
    dv.setUint16(4, k, true);
    let at = 6 + 2 * k;
    streams.forEach((s, c) => {
      dv.setUint16(6 + 2 * c, lens[c], true);
      pk.set(s.subarray(p * chunk, p * chunk + lens[c]), at);
      at += lens[c];
    });
    parts.push(pk);
    if (p === 0 && extra) {
      parts.push(new Uint8Array([0, 0, 7, 0, 0, 0, 0, 0])); // an index packet
      parts.push(new Uint8Array([2, 0, 7, 0, 0, 0, 0, 0])); // an empty packet
    }
  }
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

interface ScanDef {
  name: string;
  fields: FieldDef[];
  /** the points as the file declares them (defaults to the field values' length) */
  declared?: number;
  chunk?: number;
  extra?: boolean;
  pose?: { t: number[]; q: number[] };
  colorLimits?: boolean;
  intensityLimits?: { min: number; max: number; scale: number };
  codecs?: string;
  /** a bogus fileOffset, for a scan whose data is outside the file */
  badOffset?: boolean;
}

/** An E57 file. `pageCorrupt` flips a CRC byte of that page (0-based). */
function buildE57(scans: ScanDef[], opts: { images?: number; root?: string; header?: (h: DataView) => void; xmlRoot?: string; crcFlip?: number; coordinate?: string } = {}): Uint8Array {
  const log: number[] = new Array(48).fill(0);
  const pushBytes = (b: Uint8Array): void => {
    for (const x of b) log.push(x);
  };
  const padTo4 = (): void => {
    while (log.length % 4) log.push(0);
  };
  const scanXml: string[] = [];
  for (const scan of scans) {
    padTo4();
    const count = scan.fields[0].values.length;
    const declared = scan.declared ?? count;
    const streams = scan.fields.map(stream);
    const body = packets(streams, scan.chunk ?? 64, scan.extra ?? false);
    const sectionAt = log.length;
    const header = new Uint8Array(32);
    const hv = new DataView(header.buffer);
    header[0] = 1;
    hv.setBigUint64(8, BigInt(32 + body.length), true);
    hv.setBigUint64(16, BigInt(phys(sectionAt + 32)), true);
    pushBytes(header);
    pushBytes(body);
    const at = scan.badOffset ? 9_999_999 : phys(sectionAt);
    const protoXml = scan.fields
      .map((f) => (f.type === "String" ? `<${f.name} type="String"/>` : `<${f.name} type="${f.type}" ${f.attrs}/>`))
      .join("");
    const pose = scan.pose
      ? `<pose type="Structure"><translation type="Structure"><x type="Float">${scan.pose.t[0]}</x><y type="Float">${scan.pose.t[1]}</y><z type="Float">${scan.pose.t[2]}</z></translation><rotation type="Structure"><w type="Float">${scan.pose.q[0]}</w><x type="Float">${scan.pose.q[1]}</x><y type="Float">${scan.pose.q[2]}</y><z type="Float">${scan.pose.q[3]}</z></rotation></pose>`
      : "";
    const colour = scan.colorLimits
      ? `<colorLimits type="Structure"><colorRedMinimum type="Integer">0</colorRedMinimum><colorRedMaximum type="Integer">255</colorRedMaximum><colorGreenMinimum type="Integer">0</colorGreenMinimum><colorGreenMaximum type="Integer">255</colorGreenMaximum><colorBlueMinimum type="Integer">0</colorBlueMinimum><colorBlueMaximum type="Integer">255</colorBlueMaximum></colorLimits>`
      : "";
    const il = scan.intensityLimits;
    const intensity = il
      ? `<intensityLimits type="Structure"><intensityMinimum type="ScaledInteger" minimum="0" maximum="${Math.round(il.max / il.scale)}" scale="${il.scale}">0</intensityMinimum><intensityMaximum type="ScaledInteger" minimum="0" maximum="${Math.round(il.max / il.scale)}" scale="${il.scale}">${Math.round(il.max / il.scale)}</intensityMaximum></intensityLimits>`
      : "";
    scanXml.push(
      `<vectorChild type="Structure"><guid type="String"><![CDATA[{${scan.name}-guid}]]></guid><name type="String"><![CDATA[${scan.name}]]></name>${pose}${colour}${intensity}` +
        `<points type="CompressedVector" fileOffset="${at}" recordCount="${declared}"><prototype type="Structure">${protoXml}</prototype>` +
        `<codecs type="Vector" allowHeterogeneousChildren="1">${scan.codecs ?? ""}</codecs></points></vectorChild>`,
    );
  }
  const images = Array.from({ length: opts.images ?? 0 }, (_, i) => `<vectorChild type="Structure"><guid type="String"><![CDATA[image${i}]]></guid></vectorChild>`).join("");
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?><${opts.xmlRoot ?? "e57Root"} type="Structure" xmlns="http://www.astm.org/COMMIT/E57/2010-e57-v1.0">` +
    `<formatName type="String"><![CDATA[ASTM E57 3D Imaging Data File]]></formatName>` +
    `<guid type="String"><![CDATA[{root-guid}]]></guid><versionMajor type="Integer">1</versionMajor><versionMinor type="Integer">0</versionMinor>` +
    `<coordinateMetadata type="String"><![CDATA[${opts.coordinate ?? ""}]]></coordinateMetadata>` +
    `<data3D type="Vector" allowHeterogeneousChildren="1">${scanXml.join("")}</data3D>` +
    `<images2D type="Vector" allowHeterogeneousChildren="1">${images}</images2D></${opts.xmlRoot ?? "e57Root"}>`;
  padTo4();
  const xmlBytes = new TextEncoder().encode(xml);
  const xmlAt = log.length;
  pushBytes(xmlBytes);
  const logicalLength = Math.ceil(log.length / DATA) * DATA;
  while (log.length < logicalLength) log.push(0);
  const pages = logicalLength / DATA;
  const file = new Uint8Array(pages * PAGE);
  for (let p = 0; p < pages; p++) {
    file.set(Uint8Array.from(log.slice(p * DATA, (p + 1) * DATA)), p * PAGE);
    const crc = crc32c(file, p * PAGE, p * PAGE + DATA);
    new DataView(file.buffer).setUint32(p * PAGE + DATA, crc, false);
  }
  const hv = new DataView(file.buffer);
  file.set(new TextEncoder().encode("ASTM-E57"), 0);
  hv.setUint32(8, 1, true);
  hv.setUint32(12, 0, true);
  hv.setBigUint64(16, BigInt(file.length), true);
  hv.setBigUint64(24, BigInt(phys(xmlAt)), true);
  hv.setBigUint64(32, BigInt(xmlBytes.length), true);
  hv.setBigUint64(40, BigInt(PAGE), true);
  if (opts.header) opts.header(hv);
  if (opts.crcFlip !== undefined) file[opts.crcFlip * PAGE + DATA] ^= 0xff;
  return file;
}

// ---- The tests ----

/** A deterministic set of raw integers. */
const raws = (n: number, seed: number, lo: number, hi: number): number[] => {
  let s = seed >>> 0;
  return Array.from({ length: n }, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return lo + (s % (hi - lo + 1));
  });
};

// 1. Scan A: ScaledInteger points (scale 0.001), colour and an invalid-state bit, in small packets with an index
//    and an empty packet between them, so records straddle the packet boundaries.
const N = 120;
const ax = raws(N, 1, -900, 900);
const ay = raws(N, 2, -800, 800);
const az = raws(N, 3, -700, 700);
const inv = Array.from({ length: N }, (_, i) => (i % 7 === 3 ? 1 : 0));
const cr = raws(N, 4, 0, 255);
const cg = raws(N, 5, 0, 255);
const cb = raws(N, 6, 0, 255);
const scanA: ScanDef = {
  name: "A",
  chunk: 5,
  extra: true,
  fields: [
    scaled("cartesianX", -1048576, 1048575, 0.001, ax.map((v) => v * 0.001)),
    scaled("cartesianY", -1048576, 1048575, 0.001, ay.map((v) => v * 0.001)),
    scaled("cartesianZ", -1048576, 1048575, 0.001, az.map((v) => v * 0.001)),
    integer("colorRed", 0, 255, cr),
    integer("colorGreen", 0, 255, cg),
    integer("colorBlue", 0, 255, cb),
    integer("cartesianInvalidState", 0, 1, inv),
  ],
};
// 2. Scan B: Float double points, a quarter turn about z and a translation, no colour.
const bx = [1, 0, 2.5, -3];
const by = [0, 1, 0.25, 4];
const bz = [0.5, 2, -1, 0];
const scanB: ScanDef = {
  name: "B",
  pose: { t: [10, 20, 30], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
  fields: [float("cartesianX", "double", bx), float("cartesianY", "double", by), float("cartesianZ", "double", bz)],
};
// 3. Scan C: spherical single points, one with sphericalInvalidState 2 (left out), colour limits 0..255 (identity).
const cr_ = [2, 3.5, 1.25, 4];
const caz = [0, Math.PI / 2, -Math.PI / 4, 1];
const cel = [0, 0.5, -0.2, 0.1];
const scanC: ScanDef = {
  name: "C",
  colorLimits: true,
  fields: [
    float("sphericalRange", "single", cr_),
    float("sphericalAzimuth", "single", caz),
    float("sphericalElevation", "single", cel),
    integer("sphericalInvalidState", 0, 2, [0, 0, 2, 0]),
  ],
};
// 4. Scan D: Float points with an intensity ScaledInteger (scale 0.0001, raw 0..1000) and intensityLimits 0 .. 0.1.
const dInt = [0, 500, 1000];
const scanD: ScanDef = {
  name: "D",
  intensityLimits: { min: 0, max: 0.1, scale: 0.0001 },
  fields: [
    float("cartesianX", "single", [1, 2, 3]),
    float("cartesianY", "single", [1, 2, 3]),
    float("cartesianZ", "single", [1, 2, 3]),
    scaled("intensity", 0, 1000, 0.0001, dInt.map((v) => v * 0.0001)),
  ],
};

{
  const file = parseE57(buildE57([scanA, scanB, scanC, scanD], { images: 2 }));
  check(file.version === "E57 1.0" && file.mm === 1000, "E57 1.0, in metres (1000 mm to the unit)");
  const expectCount = inv.filter((v) => v === 0).length + bx.length + 3 + 3;
  check(file.count === expectCount, `scans A to D give ${expectCount} points (A drops ${inv.filter((v) => v === 1).length} invalid, C drops one): ${file.count}`);
  // Scan A's first point (index 0 is valid) is its stored ScaledInteger values.
  check(near(file.xyz[0], ax[0] * 0.001) && near(file.xyz[1], ay[0] * 0.001) && near(file.xyz[2], az[0] * 0.001), "scan A: ScaledInteger positions read exactly");
  const rgb = file.rgb!;
  check(rgb[0] === cr[0] && rgb[1] === cg[0] && rgb[2] === cb[0], "scan A: colour read at its integer values (no limits: identity)");
  // Scan B: a quarter turn about z then the translation: (1,0,0.5) -> (10, 21, 30.5).
  const bStart = inv.filter((v) => v === 0).length;
  check(near(file.xyz[bStart * 3], 10) && near(file.xyz[bStart * 3 + 1], 21) && near(file.xyz[bStart * 3 + 2], 30.5), "scan B: a quarter turn about z and the translation are applied");
  check(near(file.xyz[(bStart + 2) * 3], 10 - 0.25, 1e-9) && near(file.xyz[(bStart + 2) * 3 + 1], 20 + 2.5, 1e-9), "scan B: (2.5, 0.25) turns to (-0.25, 2.5) and is translated");
  check(file.warnings.some((w) => w.includes("some scans have no colour")), "a scan without colour is reported when others have it");
  check(file.warnings.includes('scan "A": 17 points with an invalid state left out') && file.warnings.includes('scan "C": 1 points with an invalid state left out'), "invalid points are left out and counted per scan (A: 17, C: 1)");
  check(file.warnings.some((w) => w.includes("2 2D images counted")), "2D images are counted, not read");
  // Scan C: spherical to Cartesian; the point with state 2 is left out.
  const cStart = bStart + bx.length;
  const r0 = cr_[0];
  check(near(file.xyz[cStart * 3], r0 * Math.cos(cel[0]) * Math.cos(caz[0]), 1e-6), "scan C: spherical x = r cos(el) cos(az)");
  const r1 = cr_[1];
  check(near(file.xyz[(cStart + 1) * 3 + 1], r1 * Math.cos(cel[1]) * Math.sin(caz[1]), 1e-5) && near(file.xyz[(cStart + 1) * 3 + 2], r1 * Math.sin(cel[1]), 1e-5), "scan C: spherical y and z, from the second point");
  // Scan D: intensity raw 0..1000 at scale 1e-4 with limits 0..0.1, to 16 bits.
  check(file.intensity !== undefined && file.intensity[file.count - 3] === 0 && file.intensity[file.count - 2] === 32768 && file.intensity[file.count - 1] === 65535, `intensity: ScaledInteger limits scaled to 16 bits (${file.intensity?.slice(-3).join(", ")})`);
}

// 5. Limits and fields Rodeo leaves out: codecs named, a String field, a missing points element.
{
  const withCodecs = { ...scanD, name: "E", codecs: '<vectorChild type="Structure"/>' };
  const withString: ScanDef = { name: "F", fields: [float("cartesianX", "single", [1]), float("cartesianY", "single", [1]), float("cartesianZ", "single", [1]), { name: "label", type: "String", attrs: "", values: [0] }] };
  const off: ScanDef = { ...scanD, name: "G", badOffset: true };
  const file = parseE57(buildE57([withCodecs, withString, off, scanD]));
  check(file.warnings.some((w) => w.includes("codecs other than the default bit packing")), "a scan naming codecs is left out with that reason");
  check(file.warnings.some((w) => w.includes("field label has type String")), "a String field leaves its scan out with the field named");
  check(file.warnings.some((w) => w.includes("scan \"G\" left out")), "a scan whose data is outside the file is left out, not read past its end");
  check(file.count === 3, `only the scan that reads is kept: ${file.count}`);
}

// 6. Short data: a scan declares more points than its packets hold, which is a warning and the points there are.
{
  const short = { ...scanD, name: "H", declared: 10 };
  const file = parseE57(buildE57([short]));
  check(file.count === 3 && file.warnings.some((w) => w.includes("the data has 3 of the 10 points")), `declared 10 points with 3 in the data: ${file.count} read, warned`);
}

// 7. The pages: a CRC flipped on the first page is a warning; the data still reads.
{
  const file = parseE57(buildE57([scanB], { crcFlip: 0 }));
  check(file.count === bx.length && file.warnings.some((w) => w.includes("1 pages fail their checksum")), "a bad page checksum is a warning and the points still read");
}

// 8. Refused files: each with its reason.
{
  const good = buildE57([scanB]);
  const sig = good.slice();
  sig[0] = 0x58;
  check(throwsWith(() => parseE57(sig), "no ASTM-E57 signature"), "a file without the E57 signature is refused");
  check(throwsWith(() => parseE57(buildE57([scanB], { header: (h) => h.setUint32(8, 2, true) })), "E57 2.0 is not a version Rodeo reads"), "E57 major version 2 is refused");
  check(throwsWith(() => parseE57(buildE57([scanB], { header: (h) => h.setBigUint64(40, 2048n, true) })), "page size 2048"), "a page size other than 1024 is refused");
  check(throwsWith(() => parseE57(buildE57([scanB], { header: (h) => h.setBigUint64(16, BigInt(good.length + 4096), true) })), "short or truncated"), "a file shorter than its header says is refused");
  check(throwsWith(() => parseE57(good.subarray(0, good.length - 100)), "short or truncated"), "a file cut short of its header's length is refused");
  const padded = new Uint8Array(good.length + 100);
  padded.set(good);
  check(throwsWith(() => parseE57(padded), "whole number of 1024-byte pages"), "a file that is not a whole number of pages is refused");
  check(throwsWith(() => parseE57(buildE57([scanB], { xmlRoot: "notE57" })), "not <e57Root>"), "a document whose root is not e57Root is refused");
  check(throwsWith(() => parseE57(new Uint8Array(20)), "shorter than the 48-byte header"), "a file shorter than its header is refused");
}

// 9. A seeded run of corrupted copies: each reads or refuses with an Error, never anything else.
{
  const base = buildE57([scanA, scanB, scanC, scanD], { images: 1 });
  let s = 777;
  const rnd = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  let read = 0;
  let refused = 0;
  let other = 0;
  for (let t = 0; t < 500; t++) {
    const copy = base.slice(0, t % 4 === 0 ? Math.floor(rnd() * base.length) : base.length);
    for (let k = 0; k < 6 && copy.length; k++) copy[Math.floor(rnd() * copy.length)] = Math.floor(rnd() * 256);
    try {
      parseE57(copy);
      read++;
    } catch (e) {
      if (e instanceof Error) refused++;
      else other++;
    }
  }
  check(other === 0 && read + refused === 500, `500 corrupted copies: ${read} read, ${refused} refused with a message, ${other} other errors`);
}

// 10. The real files, when E57_SAMPLES names a folder: counts and sums checked against pye57 0.4.
const EXPECTED: Record<string, { count: number; sum: number[]; scans: number }> = {
  "cryinc-bunnyFloat.e57": { count: 30571, sum: [-841.093297774, 3151.198741853, 264.243972042], scans: 1 },
  "cryinc-bunnyInt19.e57": { count: 30571, sum: [-841.093298, 3151.198742, 264.243972], scans: 1 },
  "cryinc-bunnyInt21.e57": { count: 30571, sum: [-841.093298, 3151.198742, 264.243972], scans: 1 },
  "cryinc-bunnyInt24.e57": { count: 30571, sum: [-841.093298, 3151.198742, 264.243972], scans: 1 },
  "cryinc-cartesian_invalid_state_single.e57": { count: 1, sum: [-1, -2, -3], scans: 1 },
  "cryinc-empty_creation_date_time.e57": { count: 2090, sum: [-16812.262330532, 12566.194438457, 620734.605621338], scans: 1 },
  "cryinc-float_intensity_without_min_max.e57": { count: 1, sum: [1, 1, 1], scans: 1 },
  "cryinc-integer_intensity.e57": { count: 2, sum: [5.5, 7.7, 9.9], scans: 1 },
  "cryinc-las2e57_no_images_tag.e57": { count: 153, sum: [-0.898, -0.129, -0.035], scans: 1 },
  "cryinc-no_ext_namespace.e57": { count: 1, sum: [1, 2, 3], scans: 1 },
  "cryinc-original_guids.e57": { count: 1, sum: [1, 2, 3], scans: 1 },
  "cryinc-packet_boundary.e57": { count: 4, sum: [6, 12, 18], scans: 1 },
  "cryinc-read_error.e57": { count: 2651, sum: [0, 0, 0], scans: 1 },
  "cryinc-scaled_integer_intensity.e57": { count: 2, sum: [5.5, 7.7, 9.9], scans: 1 },
  "cryinc-structured_grouping.e57": { count: 200, sum: [1900, -900, 27.999999244], scans: 1 },
  "cryinc-tinyCartesianFloatRgb.e57": { count: 2090, sum: [-16812.262330532, 12566.194438457, 620734.605621338], scans: 1 },
  "cryinc-tiny_pc_and_images.e57": { count: 2, sum: [1, 1, 1], scans: 1 },
  "cryinc-tiny_pc_with_extension.e57": { count: 1, sum: [1, 2, 3], scans: 1 },
  "cryinc-tiny_spherical.e57": { count: 180, sum: [89.954356669, 0.000869022, 114.645905078], scans: 1 },
  "libE57-3rdParty-las2e57-ColourRepresentation.e57": { count: 153, sum: [-0.898, -0.129, -0.035], scans: 1 },
  "libE57-ColouredCubeFloat.e57": { count: 7680, sum: [-49.720847696, 17.862877548, -30.592817962], scans: 1 },
  "libE57-bunnyDouble.e57": { count: 30571, sum: [-841.093298, 3151.198742, 264.243972], scans: 1 },
  "libE57-bunnyInt32.e57": { count: 30571, sum: [-841.093298, 3151.198742, 264.243972], scans: 1 },
  "libE57-self-ColouredCubeDouble.e57": { count: 7680, sum: [-49.720847696, 17.862877548, -30.592817962], scans: 1 },
  "libE57-self-InvalidCVHeader.e57": { count: 0, sum: [0, 0, 0], scans: 1 },
  "libE57-self-ZeroPoints.e57": { count: 0, sum: [0, 0, 0], scans: 1 },
  "pye57-pumpAVisualReferenceImage.e57": { count: 155201, sum: [-74913.309952999, -409112.126518001, -147000.510633999], scans: 1 },
  "pye57-test.e57": { count: 160838, sum: [48469933949.20633, 811023736937.6885, 14481354.170382291], scans: 4 },
  "pye57-testSpherical.e57": { count: 155201, sum: [-74913.308605911, -409112.124330856, -147000.511020476], scans: 1 },
  "pye57-testWithNormals.e57": { count: 2, sum: [3, 0, 0], scans: 1 },
  "pye57-translationWithoutRotation.e57": { count: 4, sum: [18, 22, 24], scans: 1 },
};
/** Files pye57 has no scans or points for, or crashes on: ours reads what there is (0 points) or leaves the bad scan out. */
const OURS_ONLY: Record<string, { count: number; why: string }> = {
  "libE57-self-MultipleScansHomogeneousError.e57": { count: 1, why: "its second scan has no prototype, so it is left out; pye57 crashes on it" },
  "libE57-self-NoPrototype.e57": { count: 0, why: "its one scan has no prototype; pye57 crashes on it" },
  "libE57-self-ZeroPointsInvalid.e57": { count: 0, why: "a scan with zero records; pye57 refuses it" },
  "cryinc-empty_pc.e57": { count: 0, why: "a point set with zero records; pye57 reports an internal error" },
  "libE57-self-chinese-name.e57": { count: 0, why: "no scans; pye57 reads none" },
  "libE57-self-unicode-name.e57": { count: 0, why: "no scans; pye57 reads none" },
  "libE57-self-empty.e57": { count: 0, why: "no scans; pye57 reads none" },
  "libE57-self-PinholeImageWithDistortionParameters.e57": { count: 0, why: "images only, no scans; pye57 reads none" },
};
/** Files pye57 refuses or cannot read; ours must read them with a warning (a bad page) or refuse them. */
const REFUSED = ["libE57-self-InvalidFileLength.e57"];
const READ_WITH_WARNING: Record<string, string> = {
  "cryinc-corrupt_crc.e57": "pages fail their checksum",
  "libE57-self-bad-crc.e57": "pages fail their checksum",
};

function near(a: number, b: number, tol = 1e-9): boolean {
  return Math.abs(a - b) <= Math.max(tol, tol * Math.abs(b));
}

const dir = process.env.E57_SAMPLES;
if (dir) {
  // Walks the folder and its subfolders; the table is keyed by file name, which is unique across them.
  for (const rel of readdirSync(dir, { recursive: true }).map(String).sort()) {
    const name = basename(rel);
    if (!/\.e57$/i.test(name)) continue;
    const bytes = new Uint8Array(readFileSync(join(dir, rel)));
    if (REFUSED.includes(name)) {
      let threw = false;
      try {
        parseE57(bytes);
      } catch (e) {
        threw = e instanceof Error;
      }
      check(threw, `${name}: refused (its header says a longer file)`);
      continue;
    }
    let cloud;
    try {
      cloud = parseE57(bytes);
    } catch (e) {
      check(false, `${name}: ${(e as Error).message}`);
      continue;
    }
    console.log(`     ${name}: ${cloud.count} points${cloud.rgb ? ", colour" : ""}${cloud.intensity ? ", intensity" : ""}${cloud.warnings.length ? `; ${cloud.warnings.join("; ")}` : ""}`);
    if (READ_WITH_WARNING[name]) {
      check(cloud.warnings.some((w) => w.includes(READ_WITH_WARNING[name])), `${name}: read, with the bad page as a warning`);
      continue;
    }
    const only = OURS_ONLY[name];
    if (only) {
      check(cloud.count === only.count, `${name}: ${only.count} points (${only.why})`);
      continue;
    }
    const exp = EXPECTED[name];
    if (!exp) {
      check(false, `${name}: no pye57 reference in this check's table`);
      continue;
    }
    const sums = [0, 0, 0];
    for (let i = 0; i < cloud.count; i++) for (let k = 0; k < 3; k++) sums[k] += cloud.xyz[i * 3 + k];
    const okSums = exp.sum.every((v, k) => near(sums[k], v, 1e-9));
    check(cloud.count === exp.count, `${name}: ${exp.count} points as pye57 reads them`);
    check(okSums, `${name}: sums of x, y, z match pye57 (${sums.map((v) => v.toPrecision(10)).join(", ")})`);
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) FAILED`);
if (failures > 0) process.exit(1);
