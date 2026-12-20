// Checks e57.wasm (the Rust in ../rust) against read.ts: the same point cloud, or the same error, to the bit. Run from web/:
//   npx tsx packages/e57/src/e57Wasm.check.ts </dev/null
// E57 files made up here with the builder of e57.check.ts (copied below): scans of Cartesian scaled and float points,
// spherical points, invalid states, colour and intensity limits, poses, counts declared past the data, codecs it refuses,
// bad offsets, images and bad CRCs; the same files cut and bit-flipped; the E57 samples (default:
// ~/Desktop/openvwx-scratch/version-samples/e57), and a 200,000 point scan, timed. E57_WASM_ROUNDS sets how many made-up
// files there are (default 1 round of 1,200). `npx tsx scripts/rust.ts check` makes sure e57.wasm was built from the Rust.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseE57 as parseE57Ts } from "./read.ts";
import { parseE57 } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesWasm = readFileSync(new URL("../e57.wasm", import.meta.url));
await wasm.use(bytesWasm);
check(wasm.inUse(), `e57.wasm starts (${bytesWasm.length.toLocaleString("en")} bytes)`);

let compared = 0;
let firstDiff = "";
/** read.ts's point cloud or message, and e57.wasm's: a trap fails, rather than falling back */
function compare(file: Uint8Array, label: string): void {
  const go = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  const ts = go(() => parseE57Ts(file));
  const rust = go(() => wasm.strict(0, [file]));
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${label}`;
}

// ---- the builder of e57.check.ts ------------------------------------------------------------------------------------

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

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 7;
const rnd = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rnd() * n);
const pickOf = <T>(a: readonly T[]): T => a[int(a.length)]!;

/** A made-up scan: Cartesian (scaled or single or double) or spherical points, with what the file may carry */
function randomScan(): ScanDef {
  const n = 1 + int(40);
  const ints = (lo: number, hi: number): number[] => Array.from({ length: n }, () => lo + int(hi - lo + 1));
  const reals = (): number[] => Array.from({ length: n }, () => rnd() * 6 - 3);
  const fields: FieldDef[] = [];
  const spherical = rnd() < 0.2;
  if (spherical) {
    fields.push(scaled("sphericalRange", 0, 1048575, 0.001, ints(0, 900).map((v) => v * 0.001)));
    fields.push(float("sphericalAzimuth", "double", reals()));
    fields.push(float("sphericalElevation", pickOf(["single", "double"] as const), reals()));
  } else if (rnd() < 0.25) {
    fields.push(float("cartesianX", "single", reals()), float("cartesianY", "double", reals()), float("cartesianZ", "single", reals()));
  } else {
    fields.push(scaled("cartesianX", -1048576, 1048575, 0.001, ints(-900, 900).map((v) => v * 0.001)));
    fields.push(scaled("cartesianY", -1048576, 1048575, 0.001, ints(-800, 800).map((v) => v * 0.001)));
    fields.push(scaled("cartesianZ", -1048576, 1048575, 0.001, ints(-700, 700).map((v) => v * 0.001)));
  }
  if (rnd() < 0.3) fields.push(integer(spherical ? "sphericalInvalidState" : "cartesianInvalidState", 0, 1, ints(0, 1)));
  if (rnd() < 0.5) fields.push(integer("colorRed", 0, 255, ints(0, 255)), integer("colorGreen", 0, 255, ints(0, 255)), integer("colorBlue", 0, 255, ints(0, 255)));
  if (rnd() < 0.3) fields.push(integer("intensity", 0, 1023, ints(0, 1023)));
  const scan: ScanDef = {
    name: pickOf(["A", "B", "Scan with a long name", ""]),
    fields,
    chunk: 1 + int(5),
    extra: rnd() < 0.5,
    colorLimits: rnd() < 0.3,
    intensityLimits: rnd() < 0.3 ? { min: 0, max: 1023, scale: 1 } : undefined,
  };
  if (rnd() < 0.4) {
    const q = [rnd(), rnd(), rnd(), rnd()];
    const len = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);
    scan.pose = { t: [rnd() * 10, -rnd() * 5, rnd()], q: q.map((v) => v / len) };
  }
  if (rnd() < 0.05) scan.declared = n + int(5);
  if (rnd() < 0.03) scan.codecs = "x";
  if (rnd() < 0.03) scan.badOffset = true;
  return scan;
}

const rounds = Number(process.env.E57_WASM_ROUNDS ?? 1);

// a file the TypeScript reads, so the made-up ones are not all refusals
const good = parseE57Ts(buildE57([{ name: "G", chunk: 2, extra: false, fields: [scaled("cartesianX", -1048576, 1048575, 0.001, [1, 2, 3].map((v) => v * 0.001)), scaled("cartesianY", -1048576, 1048575, 0.001, [0, 1, 0].map((v) => v * 0.001)), scaled("cartesianZ", -1048576, 1048575, 0.001, [0, 0, 1].map((v) => v * 0.001))] }]));
check(good.count === 3, `the built file reads as a cloud of 3 points (got ${good.count})`);
compare(buildE57([{ name: "G", chunk: 2, extra: false, fields: [scaled("cartesianX", -1048576, 1048575, 0.001, [1, 2, 3].map((v) => v * 0.001)), scaled("cartesianY", -1048576, 1048575, 0.001, [0, 1, 0].map((v) => v * 0.001)), scaled("cartesianZ", -1048576, 1048575, 0.001, [0, 0, 1].map((v) => v * 0.001))] }]), "the 3 point file");

for (let k = 0; k < 1200 * rounds; k++) {
  const scans: ScanDef[] = Array.from({ length: 1 + int(3) }, () => randomScan());
  const opts = { images: int(3), crcFlip: rnd() < 0.1 ? int(4) : undefined };
  let file = buildE57(scans, opts);
  const r = rnd();
  if (r < 0.1) file = file.slice(0, int(file.length));
  else if (r < 0.2) {
    file = file.slice();
    file[int(file.length)] ^= 1 << int(8);
  }
  compare(file, `made up ${k}`);
}
check(!firstDiff, `${(1200 * rounds).toLocaleString("en")} made-up files, whole, cut and bit-flipped, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples ------------------------------------------------------------------------------------------------------

const folder = process.env.E57_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/e57`;
if (existsSync(folder)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).sort().flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : n.toLowerCase().endsWith(".e57") ? [p] : [];
    });
  const names = walk(folder);
  for (const p of names) compare(readFileSync(p), p.slice(folder.length + 1));
  check(!firstDiff, `${names.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no E57 sample folder; samples not compared");

// ---- big, timed ---------------------------------------------------------------------------------------------------

{
  const n = 200000;
  const big = buildE57([{ name: "Big", chunk: 3, extra: true, colorLimits: true, fields: [
    scaled("cartesianX", -1048576, 1048575, 0.001, Array.from({ length: n }, (_, i) => ((i * 7919) % 1801 - 900) * 0.001)),
    scaled("cartesianY", -1048576, 1048575, 0.001, Array.from({ length: n }, (_, i) => ((i * 104729) % 1601 - 800) * 0.001)),
    scaled("cartesianZ", -1048576, 1048575, 0.001, Array.from({ length: n }, (_, i) => ((i * 1299709) % 1401 - 700) * 0.001)),
    integer("colorRed", 0, 255, Array.from({ length: n }, (_, i) => i % 256)),
    integer("colorGreen", 0, 255, Array.from({ length: n }, (_, i) => (i * 3) % 256)),
    integer("colorBlue", 0, 255, Array.from({ length: n }, (_, i) => (i * 5) % 256)),
  ] }]);
  let t = performance.now();
  const ts = parseE57Ts(big);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = parseE57(big);
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(1)} MB scan of ${ts.count.toLocaleString("en")} points reads the same: TypeScript ${tsMs.toFixed(0)} ms, e57.wasm ${rustMs.toFixed(0)} ms`);
}

// a record whose fields are all constant takes no bits, so a count past 8 bytes per record still reads its points
const constScan = buildE57([{ name: "K", chunk: 2, extra: false, declared: 100000, fields: [integer("cartesianX", 7, 7, [7]), integer("cartesianY", 3, 3, [3]), integer("cartesianZ", 0, 0, [0])] }]);
compare(constScan, "an all-constant scan declaring 100,000 points in 2 KB");
check(parseE57Ts(constScan).count === 100000, `an all-constant scan declaring 100,000 points, past 8 bits per byte, reads all 100,000 (got ${parseE57Ts(constScan).count})`);

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const small = buildE57([{ name: "G", chunk: 2, extra: false, fields: [scaled("cartesianX", -1048576, 1048575, 0.001, [1, 2, 3].map((v) => v * 0.001)), scaled("cartesianY", -1048576, 1048575, 0.001, [0, 1, 0].map((v) => v * 0.001)), scaled("cartesianZ", -1048576, 1048575, 0.001, [0, 0, 1].map((v) => v * 0.001))] }]);
check(wasm.call(0, [new Uint8Array(0)]) === NO_WASM && differ(parseE57(small), parseE57Ts(small)) === "", "with no module, parseE57 is read.ts's");

console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
