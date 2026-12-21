// Checks codecs.wasm (the Rust in ../rust: unzip, zip, cfb, parts and step21) against unzip.ts, zip.ts, cfb.ts, parts.ts
// and step21.ts: the same entries, bytes, strings and error messages, to the bit. Run from web/:
//   npx tsx packages/codecs/src/archiveWasm.check.ts </dev/null
// Made-up inputs: zips made by zipFiles (stored and deflated, empty files, names with Unicode, folders) and zips made in
// code with the odd features (data descriptors, stored with sizes in the descriptor, ZIP64 fields in any mix, comments,
// the UTF-8 flag off with high bytes, a bad CRC, an unknown method, repeated names, a damaged directory), each cut short
// and with bytes changed; compound files made in code and cut short and scrambled; joinParts, encodeParts and stepString
// on random strings with emoji, lone surrogates (strict throws for those; call gives NO_WASM), quotes, backslashes and
// control characters; every .zip, .3mf, .usdz, .gdtf, .bcf, .sh3d, .kmz and .xlsx under ~/Desktop/openvwx-scratch/
// version-samples (cut and scrambled too), and every compound file there that isCompoundFile says yes to; one 50 MB
// zipFiles, timed; and index.ts's routing with no module. `npx tsx scripts/rust.ts check` makes sure codecs.wasm was built
// from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { differ, NO_WASM } from "@rodeo.build/format";
import { crc32 } from "./bytes.ts";
import { isCompoundFile, readCompoundFileTs } from "./cfb.ts";
import { encodePartsTs, joinParts } from "./parts.ts";
import * as routed from "./index.ts";
import { stepString } from "./step21.ts";
import { unzip } from "./unzip.ts";
import { zipFiles } from "./zip.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const WASM_PATH = new URL("../codecs.wasm", import.meta.url);
await wasm.use(readFileSync(WASM_PATH));
const call1 = (op: number, x: unknown): unknown => wasm.strict(op, [x]);
check(wasm.inUse(), `codecs.wasm starts (${readFileSync(WASM_PATH).length.toLocaleString("en")} bytes)`);

// ---- helpers -----------------------------------------------------------------------------------------------------

/** a seeded generator (mulberry32), so every run checks the same inputs */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = prng(1209);
const int = (n: number): number => Math.floor(rnd() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

type Outcome = { value: unknown } | { error: string } | { trap: string };

/** what the call gives: its value, the error it throws, or the trap of WebAssembly (which fails a check) */
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
const show = (o: Outcome): string => ("value" in o ? "gives a value" : "error" in o ? `throws "${o.error}"` : `traps: ${o.trap}`);

const stats = new Map<string, { n: number; bad: number; first: string; values: number; errors: number }>();
/** Compares codecs.wasm (`rust`, strict, so NO_WASM is a failure) with the TypeScript (`ts`), by value or by error. */
function cmp(section: string, rust: () => unknown, ts: () => unknown, what: () => string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0, errors: 0 };
  stats.set(section, s);
  s.n++;
  const r = run(rust);
  const t = run(ts);
  let d = "";
  if ("trap" in r) d = `codecs.wasm ${show(r)}`;
  else if ("value" in r && "value" in t) d = differ(r.value, t.value);
  else if ("error" in r && "error" in t && r.error === t.error) d = "";
  else d = `codecs.wasm ${show(r)} but the TypeScript ${show(t)}`;
  if ("value" in t) s.values++;
  else s.errors++;
  if (d) {
    s.bad++;
    if (!s.first) s.first = `${d}\n     in ${what()}`;
  }
}
function report(section: string, label: string): void {
  const s = stats.get(section) ?? { n: 0, bad: 0, first: "", values: 0, errors: 0 };
  const split = s.errors ? ` (${s.values.toLocaleString("en")} gave values, ${s.errors.toLocaleString("en")} threw the same error)` : "";
  check(s.bad === 0, `${label}: ${s.n.toLocaleString("en")} compared${split}${s.bad ? `, ${s.bad} differ: ${s.first}` : ", the same"}`);
}

const enc = new TextEncoder();
const u8 = (...n: number[]): Uint8Array => new Uint8Array(n);
const le16 = (n: number): Uint8Array => u8(n & 0xff, (n >>> 8) & 0xff);
const le32 = (n: number): Uint8Array => u8(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
const le64 = (n: number): Uint8Array => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function randBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = int(256);
  return b;
}
function textBytes(n: number): Uint8Array {
  const words = ["the ", "wall ", "Level 1 ", "été ", "\n", "0.25 ", "IfcWall(", "'"];
  let s = "";
  while (s.length < n) s += pick(words);
  return enc.encode(s.slice(0, n));
}

/** unzip.ts's Map as the array codecs.wasm gives: each entry's thunk called, its error kept */
function unzipTs(bytes: Uint8Array): unknown[] {
  const files = unzip(bytes);
  return [...files].map(([name, thunk]) => {
    try {
      return [name, thunk()];
    } catch (e) {
      return [name, null, e instanceof Error ? e.message : String(e)];
    }
  });
}
/** index.ts's unzip (each entry inflated by the routed inflateRaw) as the same array */
function unzipRouted(bytes: Uint8Array): unknown[] {
  const files = routed.unzip(bytes);
  return [...files].map(([name, thunk]) => {
    try {
      return [name, thunk()];
    } catch (e) {
      return [name, null, e instanceof Error ? e.message : String(e)];
    }
  });
}
/** cfb.ts's Map as the array codecs.wasm gives */
function cfbTs(bytes: Uint8Array): unknown[] {
  const streams = readCompoundFileTs(bytes);
  return [...streams].map(([name, thunk]) => {
    try {
      return [name, thunk()];
    } catch (e) {
      return [name, null, e instanceof Error ? e.message : String(e)];
    }
  });
}
/** the MS-DOS time and date zipFiles stamped on its headers (what the module is given, so both write the same) */
function stampOf(zip: Uint8Array, files: readonly (readonly [string, Uint8Array])[]): [number, number] {
  if (!files.length) return [0, 0];
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  return [v.getUint16(10, true), v.getUint16(12, true)];
}
/** zipFiles through codecs.wasm, with the stamp zipFiles gave (for the same bytes) */
function zipWasm(files: readonly (readonly [string, Uint8Array])[], stored: boolean, zip: Uint8Array): unknown {
  const [time, date] = stampOf(zip, files);
  return wasm.strict(400, [files.map(([n, d]) => [n, d]), stored, time, date]);
}

// ---- odd zips made in code -----------------------------------------------------------------------------------------

interface Spec {
  /** the name's bytes (its own spelling: a high byte with the UTF-8 flag off is kept as it is) */
  name: Uint8Array;
  data: Uint8Array;
  /** the compression method written (0 stored, 8 deflate, anything else an unknown method) */
  method?: number;
  /** the general purpose flags (0x0008: sizes and CRC in a data descriptor after the data; 0x0800: names in UTF-8) */
  flags?: number;
  /** the body written instead of the data's own compression */
  body?: Uint8Array;
  /** a CRC that is wrong */
  badCrc?: boolean;
  /** extra bytes in the local header, and in the central directory (before any ZIP64 field) */
  localExtra?: Uint8Array;
  centralExtra?: Uint8Array;
  comment?: Uint8Array;
  /** ZIP64: which of the uncompressed size, compressed size and offset are written as 0xFFFFFFFF with their values in
   *  the extra field (in that order), a random mix */
  zip64?: [boolean, boolean, boolean];
}

function buildZip(specs: readonly Spec[], opts: { comment?: Uint8Array; zip64End?: boolean; badEnd?: boolean } = {}): Uint8Array {
  const out: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (b: Uint8Array): void => {
    out.push(b);
    offset += b.length;
  };
  for (const s of specs) {
    const method = s.method ?? 8;
    const flags = s.flags ?? 0x0800;
    const body = s.body ?? (method === 8 ? new Uint8Array(deflateRawSync(s.data)) : s.data);
    const crc = s.badCrc ? (crc32(s.data) ^ 0x5a5a5a5a) >>> 0 : crc32(s.data);
    const descriptor = (flags & 0x0008) !== 0;
    const local = concatBytes([
      le32(0x04034b50),
      le16(20),
      le16(flags),
      le16(method),
      le16(0x6000),
      le16(0x5a21),
      le32(descriptor ? 0 : crc),
      le32(descriptor ? 0 : body.length),
      le32(descriptor ? 0 : s.data.length),
      le16(s.name.length),
      le16(s.localExtra?.length ?? 0),
      s.name,
      s.localExtra ?? u8(),
    ]);
    const localAt = offset;
    push(local);
    push(body);
    if (descriptor) push(concatBytes([le32(0x08074b50), le32(crc), le32(body.length), le32(s.data.length)]));
    // the central directory's fields, with ZIP64 values where asked
    const z = s.zip64 ?? [false, false, false];
    const zipExtra: Uint8Array[] = [];
    const sizes = [s.data.length, body.length, localAt];
    if (z[0]) zipExtra.push(le64(sizes[0]!));
    if (z[1]) zipExtra.push(le64(sizes[1]!));
    if (z[2]) zipExtra.push(le64(sizes[2]!));
    const zipField = zipExtra.length ? concatBytes([le16(0x0001), le16(zipExtra.reduce((n, b) => n + b.length, 0)), ...zipExtra]) : u8();
    const extra = concatBytes([s.centralExtra ?? u8(), zipField]);
    central.push(
      concatBytes([
        le32(0x02014b50),
        le16(20),
        le16(20),
        le16(flags),
        le16(method),
        le16(0x6000),
        le16(0x5a21),
        le32(crc),
        le32(z[1] ? 0xffffffff : body.length),
        le32(z[0] ? 0xffffffff : s.data.length),
        le16(s.name.length),
        le16(extra.length),
        le16(s.comment?.length ?? 0),
        le16(0),
        le16(0),
        le32(0),
        le32(z[2] ? 0xffffffff : localAt),
        s.name,
        extra,
        s.comment ?? u8(),
      ]),
    );
  }
  const cdStart = offset;
  for (const c of central) push(c);
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  if (opts.zip64End) {
    const z64At = offset;
    push(
      concatBytes([
        le32(0x06064b50),
        le64(44),
        le16(45),
        le16(45),
        le32(0),
        le32(0),
        le64(specs.length),
        le64(specs.length),
        le64(cdSize),
        le64(cdStart),
      ]),
    );
    push(concatBytes([le32(0x07064b50), le32(0), le64(z64At), le32(1)]));
    push(
      concatBytes([
        le32(0x06054b50),
        le16(0),
        le16(0),
        le16(0xffff),
        le16(0xffff),
        le32(0xffffffff),
        le32(0xffffffff),
        le16(opts.comment?.length ?? 0),
        opts.comment ?? u8(),
      ]),
    );
  } else {
    push(
      concatBytes([
        le32(opts.badEnd ? 0x06054b51 : 0x06054b50),
        le16(0),
        le16(0),
        le16(specs.length),
        le16(specs.length),
        le32(cdSize),
        le32(cdStart),
        le16(opts.comment?.length ?? 0),
        opts.comment ?? u8(),
      ]),
    );
  }
  return concatBytes(out);
}

/** a compound file of one storage with streams, its FAT, directory and mini stream made in code (512-byte sectors) */
function buildCfb(streams: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const size = 512;
  const sectorsOf = (n: number): number => Math.ceil(n / size);
  // the directory: root, then one entry per stream (a chain of siblings, all under the root)
  const entries: { name: string; type: number; left: number; right: number; start: number; len: number }[] = [];
  entries.push({ name: "Root Entry", type: 5, left: 0xffffffff, right: 0xffffffff, start: 0xfffffffe, len: 0 });
  // streams under the cutoff go to the mini stream (64-byte sectors)
  const mini: Uint8Array[] = [];
  const miniFat: number[] = [];
  const bigs: { data: Uint8Array; idx: number }[] = [];
  const big: Uint8Array[] = [];
  const ents: number[] = [];
  streams.forEach((s, i) => {
    const e = { name: s.name, type: 2, left: 0xffffffff, right: i + 2 < streams.length + 1 ? i + 2 : 0xffffffff, start: 0xfffffffe, len: s.data.length };
    entries.push(e);
    ents.push(entries.length - 1);
    if (s.data.length < 4096) {
      const first = miniFat.length;
      const k = Math.max(1, Math.ceil(s.data.length / 64));
      for (let j = 0; j < k; j++) miniFat.push(j === k - 1 ? 0xfffffffe : miniFat.length + 1);
      const padded = new Uint8Array(k * 64);
      padded.set(s.data);
      mini.push(padded);
      e.start = first;
    } else {
      bigs.push({ data: s.data, idx: entries.length - 1 });
      big.push(s.data);
    }
  });
  // the root's child is the first stream; the streams are siblings chained through right
  const miniBytes = concatBytes(mini);
  const miniFatSectors = Math.ceil((miniFat.length * 4) / size);
  const dirSectors = Math.ceil((entries.length * 128) / size);
  const bigSectors = big.map((b) => sectorsOf(b.length));
  const fatEntriesNeeded = 1 + dirSectors + miniFatSectors + sectorsOf(miniBytes.length) + bigSectors.reduce((a, b) => a + b, 0);
  const fatSectorCount = Math.ceil(fatEntriesNeeded / (size / 4));
  // sector numbers: FAT first, then directory, mini FAT, mini stream (the root's chain), then each big stream
  let next = fatSectorCount;
  const dirStart = next;
  next += dirSectors;
  const miniFatStart = next;
  next += miniFatSectors;
  const rootStart = next;
  next += sectorsOf(miniBytes.length);
  const fat = new Uint32Array(fatSectorCount * (size / 4)).fill(0xffffffff);
  const chainSectors = (start: number, n: number): void => {
    for (let k = 0; k < n; k++) fat[start + k] = k === n - 1 ? 0xfffffffe : start + k + 1;
  };
  chainSectors(0, fatSectorCount);
  chainSectors(dirStart, dirSectors);
  chainSectors(miniFatStart, miniFatSectors);
  chainSectors(rootStart, sectorsOf(miniBytes.length));
  const bigStarts: number[] = [];
  let at = next;
  bigs.forEach((b, i) => {
    const n = bigSectors[i]!;
    chainSectors(at, n);
    bigStarts.push(at);
    entries[b.idx]!.start = at;
    at += n;
  });
  // the directory bytes
  const dir = new Uint8Array(dirSectors * size);
  const dv = new DataView(dir.buffer);
  entries.forEach((e, i) => {
    const b = i * 128;
    const name = [...e.name].map((c) => c.charCodeAt(0));
    name.push(0);
    name.forEach((c, k) => dv.setUint16(b + k * 2, c, true));
    dv.setUint16(b + 0x40, (e.name.length + 1) * 2, true);
    dir[b + 0x42] = e.type;
    dv.setUint32(b + 0x44, e.left, true);
    dv.setUint32(b + 0x48, e.right, true);
    dv.setUint32(b + 0x4c, i === 0 ? (entries.length > 1 ? 1 : 0xffffffff) : 0xffffffff, true);
    dv.setUint32(b + 0x74, e.start, true);
    dv.setUint32(b + 0x78, e.len, true);
  });
  const fatBytes = new Uint8Array(fat.buffer);
  const miniFatBytes = new Uint8Array(new Uint32Array(miniFat).buffer);
  const head = new Uint8Array(size);
  const hv = new DataView(head.buffer);
  head.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  hv.setUint16(0x18, 0x3e, true);
  hv.setUint16(0x1a, 3, true);
  hv.setUint16(0x1c, 0xfffe, true);
  hv.setUint16(0x1e, 9, true);
  hv.setUint16(0x20, 6, true);
  hv.setUint32(0x2c, fatSectorCount, true);
  hv.setUint32(0x30, dirStart, true);
  hv.setUint32(0x38, 4096, true);
  hv.setUint32(0x3c, miniFatSectors ? miniFatStart : 0xfffffffe, true);
  hv.setUint32(0x40, miniFatSectors, true);
  hv.setUint32(0x44, 0xfffffffe, true);
  for (let i = 0; i < 109; i++) hv.setUint32(0x4c + i * 4, i < fatSectorCount ? i : 0xffffffff, true);
  // the root's start and size
  dv.setUint32(0x74, rootStart, true);
  dv.setUint32(0x78, miniBytes.length, true);
  const sectorBytes = (b: Uint8Array): Uint8Array => {
    const pad = new Uint8Array(sectorsOf(b.length) * size);
    pad.set(b);
    return pad;
  };
  const padTo = (b: Uint8Array, n: number): Uint8Array => {
    const pad = new Uint8Array(n);
    pad.set(b.subarray(0, n));
    return pad;
  };
  return concatBytes([
    head,
    padTo(fatBytes, fatSectorCount * size),
    padTo(dir, dirSectors * size),
    padTo(miniFatBytes, miniFatSectors * size),
    sectorBytes(miniBytes),
    ...bigs.map((b) => sectorBytes(b.data)),
  ]);
}

/** a cut, or bytes changed, of the bytes: what a damaged download or a bad writer leaves */
function damaged(bytes: Uint8Array, mode: number): Uint8Array {
  if (mode === 0) return bytes.slice(0, int(bytes.length + 1));
  const out = bytes.slice();
  const flips = 1 + int(8);
  for (let i = 0; i < flips && out.length; i++) {
    // half the changes land in the first sectors or the last bytes (the headers and directories), the rest anywhere
    const p = rnd() < 0.5 ? int(Math.min(out.length, 8192)) : rnd() < 0.5 ? out.length - 1 - int(Math.min(out.length, 512)) : int(out.length);
    out[p] = int(256);
  }
  return out;
}

const describe = (b: Uint8Array): string => `${b.length} bytes, starts ${[...b.slice(0, 8)].map((x) => x.toString(16).padStart(2, "0")).join(" ")}`;

// ---- zips made by zipFiles -----------------------------------------------------------------------------------------

{
  const section = "zipFiles";
  const cases: [string, Uint8Array][][] = [
    [],
    [["empty.txt", new Uint8Array(0)]],
    [["folder/", new Uint8Array(0)], ["folder/a.txt", enc.encode("hello")]],
    [["été/中文.txt", enc.encode("\u{1F600} unicode name")], ["ÿ\u0000x", u8(1, 2, 3)]],
    [["a.bin", randBytes(70_000)], ["b.txt", textBytes(300_000)]],
    [["one.txt", textBytes(9)], ["two.txt", textBytes(1)], ["three.bin", randBytes(33)]],
  ];
  for (let i = 0; i < 60; i++) {
    const n = int(12);
    const files: [string, Uint8Array][] = [];
    for (let k = 0; k < n; k++) files.push([`dir${int(4)}/f${k}-${int(999)}.dat`, rnd() < 0.5 ? randBytes(int(3000)) : textBytes(int(6000))]);
    cases.push(files);
  }
  for (const files of cases) {
    for (const stored of [false, true]) {
      const ts = zipFiles(files, stored);
      const what = () => `zipFiles of ${files.length} files, stored ${stored}`;
      cmp(section, () => zipWasm(files, stored, ts), () => ts, what);
      // cut and changed copies of the zip go through unzip, as a corrupt download would
      for (let v = 0; v < 6; v++) {
        const bytes = damaged(ts, v % 2);
        cmp("unzip (of zipFiles' output, cut and changed)", () => call1(300, bytes), () => unzipTs(bytes), () => `${describe(bytes)} from a zipFiles of ${files.length} files`);
      }
      cmp("unzip (of zipFiles' output)", () => call1(300, ts), () => unzipTs(ts), what);
    }
  }
  report(section, "zipFiles: stored and deflated, the same bytes as zip.ts (the module given zip.ts's stamp)");
  report("unzip (of zipFiles' output)", "unzip of zipFiles' output");
  report("unzip (of zipFiles' output, cut and changed)", "unzip of cut and changed zipFiles output");
}

// ---- odd zips made in code ----------------------------------------------------------------------------------------

{
  const section = "unzip (odd zips)";
  const bases: Spec[][] = [];
  const te = (s: string): Uint8Array => enc.encode(s);
  bases.push([{ name: te("plain.txt"), data: textBytes(500) }]);
  bases.push([{ name: te("stored.bin"), data: randBytes(300), method: 0 }]);
  bases.push([{ name: te("descriptor.txt"), data: textBytes(2000), flags: 0x0808 }]);
  bases.push([{ name: te("stored-descriptor.bin"), data: randBytes(400), method: 0, flags: 0x0008 }]);
  bases.push([{ name: te("zip64.txt"), data: textBytes(800), zip64: [true, true, true] }]);
  bases.push([{ name: te("zip64-some.txt"), data: textBytes(800), zip64: [false, true, true] }]);
  bases.push([{ name: te("zip64-offset.txt"), data: textBytes(800), zip64: [false, false, true] }]);
  bases.push([{ name: te("zip64-sizes.bin"), data: randBytes(90), method: 0, zip64: [true, true, false] }]);
  bases.push([{ name: te("comment.txt"), data: textBytes(120), comment: te("per-file comment") }]);
  bases.push([{ name: te("local-extra.txt"), data: textBytes(120), localExtra: u8(0x55, 0x54, 5, 0, 1, 2, 3, 4, 5) }]);
  bases.push([{ name: te("central-extra.txt"), data: textBytes(120), centralExtra: u8(0x55, 0x54, 1, 0, 9) }]);
  bases.push([{ name: Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0xff, 0x2e, 0x74]), data: textBytes(60), flags: 0 }]);
  bases.push([{ name: te("bad-crc.txt"), data: textBytes(300), badCrc: true }]);
  bases.push([{ name: te("unknown.bin"), data: randBytes(64), method: 12, body: randBytes(40) }]);
  bases.push([{ name: te("unknown-stored.bin"), data: randBytes(64), method: 99, body: randBytes(64) }]);
  bases.push([
    { name: te("dup.txt"), data: textBytes(40) },
    { name: te("other.txt"), data: textBytes(50) },
    { name: te("dup.txt"), data: textBytes(70) },
  ]);
  bases.push([
    { name: te("a/"), data: u8() },
    { name: te("a/b.txt"), data: textBytes(900), zip64: [true, false, true] },
    { name: te("é.txt"), data: textBytes(10), method: 0 },
  ]);
  bases.push([]);
  bases.push([{ name: te("pathological-" + "x".repeat(300)), data: textBytes(5) }]);
  for (let i = 0; i < 40; i++) {
    const specs: Spec[] = [];
    const count = 1 + int(5);
    for (let k = 0; k < count; k++) {
      const data = rnd() < 0.5 ? randBytes(int(500)) : textBytes(int(1500));
      const z: [boolean, boolean, boolean] = [rnd() < 0.3, rnd() < 0.3, rnd() < 0.3];
      specs.push({
        name: te(`odd/${i}-${k}.${pick(["txt", "bin", "xml"])}`),
        data,
        method: pick([0, 8, 8, 8, 0, 12]),
        flags: pick([0x0800, 0x0000, 0x0008, 0x0808]),
        badCrc: rnd() < 0.1,
        comment: rnd() < 0.2 ? te("c") : undefined,
        localExtra: rnd() < 0.2 ? u8(1, 2, 3, 4) : undefined,
        zip64: z,
      });
    }
    bases.push(specs);
  }
  const plain: Uint8Array[] = [];
  bases.forEach((specs, i) => {
    const variants: [string, Uint8Array][] = [
      ["as built", buildZip(specs)],
      ["ZIP64 end record", buildZip(specs, { zip64End: true })],
      ["with a zip comment", buildZip(specs, { comment: te(`comment ${i} with a , and é`) })],
      ["directory signature changed", buildZip(specs, { badEnd: true })],
    ];
    for (const [label, bytes] of variants) {
      plain.push(bytes);
      cmp(section, () => call1(300, bytes), () => unzipTs(bytes), () => `${label}, base ${i}, ${describe(bytes)}`);
      cmp("unzip routed (index.ts)", () => unzipRouted(bytes), () => unzipTs(bytes), () => `${label}, base ${i}, ${describe(bytes)}`);
      for (let v = 0; v < 12; v++) {
        const dam = damaged(bytes, v % 2);
        cmp(`${section}, cut or changed`, () => call1(300, dam), () => unzipTs(dam), () => `${label}, base ${i}, damaged to ${describe(dam)}`);
        cmp("unzip routed (index.ts)", () => unzipRouted(dam), () => unzipTs(dam), () => `${label}, base ${i}, damaged to ${describe(dam)}`);
      }
    }
  });
  report(section, "zips made in code (descriptors, ZIP64, comments, odd flags, bad CRCs, unknown methods, repeated names)");
  report("unzip routed (index.ts)", "index.ts's unzip, entries inflated through the routed inflateRaw, on the same zips whole, cut and changed");
  report(`${section}, cut or changed`, "the same zips cut short and with bytes changed");
  // a zip with no end record at all
  cmp(section, () => call1(300, u8(1, 2, 3)), () => unzipTs(u8(1, 2, 3)), () => "3 bytes");
  cmp(section, () => call1(300, new Uint8Array(0)), () => unzipTs(new Uint8Array(0)), () => "no bytes");
  report(section, "a zip too short to have an end record");
}

// ---- zips in the samples -------------------------------------------------------------------------------------------

const SAMPLES = join(homedir(), "Desktop", "openvwx-scratch", "version-samples");
const LIMIT = 100 * 1024 * 1024;

/** the files under dir (recursively) whose names end in one of exts, the ones over 100 MB left out */
function samples(dir: string, exts: string[]): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (exts.some((e) => name.toLowerCase().endsWith(e)) && st.size <= LIMIT) out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

const unzipTimes: [string, number, number, number][] = [];
{
  const section = "unzip (samples)";
  const files = samples(SAMPLES, [".zip", ".3mf", ".usdz", ".gdtf", ".bcf", ".sh3d", ".kmz", ".xlsx"]);
  console.log(`     ${files.length} archive samples under ${SAMPLES}`);
  for (const p of files) {
    const bytes = new Uint8Array(readFileSync(p));
    const name = p.slice(SAMPLES.length + 1);
    cmp(section, () => call1(300, bytes), () => unzipTs(bytes), () => name);
    cmp(`${section}, routed`, () => unzipRouted(bytes), () => unzipTs(bytes), () => name);
    {
      // every entry read, the TypeScript's inflate against index.ts's (best of 3 each)
      const time = (f: () => unknown): number => {
        let b = Infinity;
        for (let k = 0; k < 3; k++) {
          const t0 = performance.now();
          f();
          b = Math.min(b, performance.now() - t0);
        }
        return b;
      };
      // (a sample that isn't a zip throws from the directory, the same in both, compared above)
      try {
        unzip(bytes);
        unzipTimes.push([name, bytes.length, time(() => unzipTs(bytes)), time(() => unzipRouted(bytes))]);
      } catch {
        // not timed
      }
    }
    // a cut and a changed copy of the bigger ones, each a second parse
    if (bytes.length < 16 * 1024 * 1024) {
      cmp(`${section}, cut or changed`, () => call1(300, bytes.slice(0, bytes.length >> 1)), () => unzipTs(bytes.slice(0, bytes.length >> 1)), () => `${name}, cut in half`);
      const dam = damaged(bytes, 1);
      cmp(`${section}, cut or changed`, () => call1(300, dam), () => unzipTs(dam), () => `${name}, bytes changed`);
    }
  }
  report(section, "archive samples");
  report(`${section}, routed`, "index.ts's unzip on the archive samples");
  let tsAll = 0;
  let rAll = 0;
  let slower = 0;
  for (const [name, size, ts, r] of unzipTimes) {
    tsAll += ts;
    rAll += r;
    if (r > ts * 1.05 && ts > 0.5) {
      slower++;
      console.log(`     slower routed: ${name} (${size} bytes) ${ts.toFixed(2)} ms TypeScript, ${r.toFixed(2)} ms routed`);
    }
  }
  if (process.env.UNZIP_TABLE) for (const [name, size, ts, r] of [...unzipTimes].sort((a, b) => b[2] - a[2]).slice(0, 25)) console.log(`     ${(ts / r).toFixed(2)}  ${ts.toFixed(2)} / ${r.toFixed(2)} ms  ${size}  ${name.split("/").pop()!.slice(-30)}`);
  console.log(`     every entry of ${unzipTimes.length} archives read: TypeScript ${tsAll.toFixed(0)} ms, index.ts (inflate in codecs.wasm) ${rAll.toFixed(0)} ms`);
  check(slower === 0, `no archive over 0.5 ms reads more than 5% slower routed (${slower})`);
  report(`${section}, cut or changed`, "archive samples cut short and changed");
}

// ---- compound files ------------------------------------------------------------------------------------------------

{
  const section = "readCompoundFile";
  const isCfbWasm = (b: Uint8Array): boolean => call1(500, b) === true;
  // made in code: a storage holding streams small (mini) and large, and one at the cutoff
  const made = [
    buildCfb([
      { name: "BasicFileInfo", data: textBytes(120) },
      { name: "Formats", data: randBytes(9000) },
      { name: "Empty", data: new Uint8Array(0) },
      { name: "Tiny", data: textBytes(3) },
    ]),
    buildCfb([{ name: "Only", data: randBytes(5000) }]),
    buildCfb([{ name: "Edge", data: randBytes(4095) }, { name: "Edge2", data: randBytes(4096) }]),
    buildCfb([]),
  ];
  for (const b of made) {
    check(isCfbWasm(b) === isCompoundFile(b) && isCompoundFile(b), `isCompoundFile of a file made in code (${describe(b)})`);
    cmp(section, () => call1(501, b), () => cfbTs(b), () => `a made file of ${b.length} bytes`);
    for (let v = 0; v < 40; v++) {
      const dam = damaged(b, v % 2);
      cmp(`${section}, cut or changed`, () => call1(501, dam), () => cfbTs(dam), () => `a made file, damaged to ${describe(dam)}`);
    }
  }
  // isCompoundFile on random and cut inputs
  for (let i = 0; i < 300; i++) {
    const b = i % 3 === 0 ? randBytes(int(600)) : damaged(made[0]!, 1).slice(0, int(700));
    cmp("isCompoundFile", () => call1(500, b), () => isCompoundFile(b), () => `${describe(b)}`);
  }
  report("isCompoundFile", "isCompoundFile on random and cut inputs");
  cmp(section, () => call1(501, u8(1, 2, 3)), () => cfbTs(u8(1, 2, 3)), () => "3 bytes");
  report(section, "compound files made in code");
  report(`${section}, cut or changed`, "compound files made in code, cut short and changed");

  // the compound files in the samples: the ones isCompoundFile says yes to, read in full when they are small
  const cfbExts = [".max", ".rvt", ".rfa", ".doc", ".msg", ".ipt", ".iam", ".sldprt", ".dgn", ".nwd"];
  const candidates = samples(SAMPLES, cfbExts);
  let cfbCount = 0;
  let bigOnes = 0;
  for (const p of candidates) {
    const bytes = new Uint8Array(readFileSync(p));
    if (!isCompoundFile(bytes)) continue;
    cfbCount++;
    const name = p.slice(SAMPLES.length + 1);
    cmp(section, () => call1(501, bytes), () => cfbTs(bytes), () => name);
    if (bytes.length < 8 * 1024 * 1024) {
      for (let v = 0; v < 2; v++) {
        const dam = damaged(bytes, v);
        cmp(`${section}, cut or changed`, () => call1(501, dam), () => cfbTs(dam), () => `${name}, ${v ? "changed" : "cut"}`);
      }
    } else bigOnes++;
  }
  console.log(`     ${cfbCount} compound samples (${bigOnes} of them over 8 MB: read once, not cut or changed)`);
  check(cfbCount > 0, "compound samples found");
  report(section, "compound samples (isCompoundFile yes)");
  report(`${section}, cut or changed`, "compound samples cut short and changed");
}

// ---- parts and step21 -----------------------------------------------------------------------------------------------

{
  const PIECES = ["a", "Z", " ", "'", "\\", "\n", "\r", "\t", "\u0001", "\u007f", "é", "ß", "中", "\u{1F600}", "\u{10FFFF}", " ", "\u0000", "￿", "\"", ",", "("];
  const LONE = ["\ud800", "\udc00", "\udfff", "x\ud83d"];
  const randString = (lone: boolean): string => {
    let s = "";
    const n = int(30);
    for (let i = 0; i < n; i++) s += lone && rnd() < 0.05 ? pick(LONE) : pick(PIECES);
    return s;
  };
  const strictThrows = (f: () => unknown): boolean => {
    try {
      f();
      return false;
    } catch {
      return true;
    }
  };

  for (let i = 0; i < 500; i++) {
    const s = randString(false);
    cmp("stepString", () => call1(1400, s), () => stepString(s), () => JSON.stringify(s));
    const lines = Array.from({ length: int(12) }, () => randString(false));
    const sep = pick(["\n", "", ", ", "\r\n"]);
    cmp("joinParts", () => wasm.strict(1300, [lines, sep]), () => joinParts(lines, sep), () => JSON.stringify([lines, sep]));
    cmp("joinParts", () => wasm.strict(1300, [lines, undefined]), () => joinParts(lines), () => JSON.stringify(lines));
    cmp("encodeParts", () => call1(1301, lines), () => encodePartsTs(lines), () => JSON.stringify(lines));
  }
  report("stepString", "stepString on random strings (emoji, quotes, backslashes, controls)");
  report("joinParts", "joinParts on random lines (with and without a separator)");
  report("encodeParts", "encodeParts on random pieces");

  // lone surrogates: only the TypeScript takes them; strict throws, call gives NO_WASM
  for (const s of ["\ud800", "a\udc00b", "\ud83d", "x\udfff"]) {
    check(strictThrows(() => call1(1400, s)) && wasm.call(1400, [s]) === NO_WASM, `stepString of a lone surrogate (${JSON.stringify(s)}) is left to the TypeScript`);
    check(strictThrows(() => call1(1301, [s])) && wasm.call(1301, [[s]]) === NO_WASM, `encodeParts of a lone surrogate (${JSON.stringify(s)}) is left to the TypeScript`);
  }
  check(stepString("\ud800") === "'\\X2\\D800\\X0\\'", "stepString of a lone surrogate still gives the TypeScript's text");

  // pieces: a joined text past the piece size, counted in UTF-16 units (emoji take two each)
  const emoji = "\u{1F600}".repeat(6_000_000);
  const big = [emoji, emoji, "tail"];
  cmp("joinParts (pieces)", () => wasm.strict(1300, [big, "\n"]), () => joinParts(big, "\n"), () => "three lines, 36 M UTF-16 units");
  report("joinParts (pieces)", "joinParts past the piece size (24 M UTF-16 units, in two pieces)");

  // the routed joinParts (index.ts): from 30,000 lines once op 1300 is warm; below that the TypeScript answers
  wasm.warmHere();
  check(wasm.warm(1300), "op 1300 is warm after warmHere, so the routed joinParts reaches the module");
  const many = Array.from({ length: 30000 + int(500) }, (_, i) => `line ${i} ${randString(false)}`);
  check(differ(routed.joinParts(many), joinParts(many)) === "", `routed joinParts of ${many.length} lines gives the TypeScript's pieces`);
  const few = many.slice(0, 500);
  check(differ(routed.joinParts(few, "\r\n"), joinParts(few, "\r\n")) === "", "routed joinParts of 500 lines gives the TypeScript's pieces");
}

// ---- a 50 MB zipFiles, timed ----------------------------------------------------------------------------------------

{
  const files: [string, Uint8Array][] = [];
  let total = 0;
  for (let i = 0; total < 50 * 1024 * 1024; i++) {
    const data = i % 2 ? textBytes(1_000_000) : randBytes(900_000);
    files.push([`mixed/${i}.${i % 2 ? "txt" : "bin"}`, data]);
    total += data.length;
  }
  const t0 = performance.now();
  const tsZip = zipFiles(files, false);
  const tTs = performance.now() - t0;
  const [time, date] = stampOf(tsZip, files);
  const t1 = performance.now();
  const rZip = wasm.strict(400, [files, false, time, date]) as Uint8Array;
  const tRust = performance.now() - t1;
  check(differ(rZip, tsZip) === "", `50 MB zipFiles (${files.length} files) gives the same ${tsZip.length.toLocaleString("en")} bytes: TypeScript ${tTs.toFixed(0)} ms, codecs.wasm ${tRust.toFixed(0)} ms`);
  console.log(`     50 MB zipFiles: TypeScript ${tTs.toFixed(0)} ms, codecs.wasm ${tRust.toFixed(0)} ms`);
  const t2 = performance.now();
  const tsStored = zipFiles(files, true);
  const tStoredTs = performance.now() - t2;
  const [time2, date2] = stampOf(tsStored, files);
  const t3 = performance.now();
  const rStored = wasm.strict(400, [files, true, time2, date2]) as Uint8Array;
  const tStoredRust = performance.now() - t3;
  check(differ(rStored, tsStored) === "", `50 MB stored zipFiles gives the same bytes: TypeScript ${tStoredTs.toFixed(0)} ms, codecs.wasm ${tStoredRust.toFixed(0)} ms`);
  console.log(`     50 MB stored zipFiles: TypeScript ${tStoredTs.toFixed(0)} ms, codecs.wasm ${tStoredRust.toFixed(0)} ms`);
}

// ---- routing: index.ts with the module gives the TypeScript's answers --------------------------------------------------

{
  const files: [string, Uint8Array][] = [
    ["a.txt", textBytes(5000)],
    ["b/é.bin", randBytes(2000)],
    ["empty", new Uint8Array(0)],
  ];
  // zipFiles stamps the clock's time, so the two archives are compared entry by entry, and their lengths
  const rz = routed.zipFiles(files, false);
  const tz = zipFiles(files, false);
  check(wasm.inUse() && differ(unzipTs(rz), unzipTs(tz)) === "" && rz.length === tz.length, "with the module, index.ts's deflated zipFiles gives the same archive");
  const rs = routed.zipFiles(files, true);
  check(differ(unzipTs(rs), unzipTs(zipFiles(files, true))) === "", "with the module, index.ts's stored zipFiles gives the same entries");
  const long = "IfcWall('wall é \u{1F600}',#12,$)\n".repeat(1000);
  check(differ(routed.stepString(long), stepString(long)) === "" && differ(routed.stepString("x'\\"), stepString("x'\\")) === "", "with the module, index.ts's stepString gives the TypeScript's text, long and short");
  check(routed.stepString(long).length === stepString(long).length, "with the module, a 37 KB stepString is the same length as the TypeScript's");
}

// ---- routing: index.ts with no module gives the TypeScript's answers --------------------------------------------------

await wasm.use(null);
check(!wasm.inUse(), "with wasm.use(null), no module is in use");
{
  const files: [string, Uint8Array][] = [
    ["a.txt", textBytes(5000)],
    ["b/é.bin", randBytes(2000)],
    ["empty", new Uint8Array(0)],
  ];
  const lines = ["one", "two \u{1F600}", "three"];
  const rz = routed.zipFiles(files, false);
  const tz = zipFiles(files, false);
  check(differ(unzipTs(rz), unzipTs(tz)) === "" && rz.length === tz.length, "with no module, index.ts's zipFiles gives the same archive (compared entry by entry)");
  check(differ(routed.stepString("a'bé"), stepString("a'bé")) === "", "with no module, index.ts's stepString gives the TypeScript's text");
  check(differ(routed.joinParts(lines, "\n"), joinParts(lines, "\n")) === "", "with no module, index.ts's joinParts gives the TypeScript's pieces");
  check(differ(routed.encodeParts(lines), encodePartsTs(lines)) === "", "with no module, index.ts's encodeParts gives the TypeScript's bytes");
}


console.log(`\n${failures ? `${failures} FAILED` : "all passed"}`);
process.exit(failures ? 1 : 0);
