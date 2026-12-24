// Checks archicad's container in Rust (../rust/src/pln.rs and objects.rs: QuickLZ, zero masks, allocations, compressed
// groups, the walk of blocks, the gathering of objects by class, and readPln's decoding of the payloads it finds)
// against the TypeScript (pln.ts, objects.ts), to the bit (differ). Run from web/:
//   npx tsx packages/archicad/src/archicadContainerWasm.check.ts </dev/null
// Made-up data: QuickLZ level 1 streams that this check writes (a writer that mirrors the expander's control words and
// hash table; the TypeScript expands each back to its data first), in short and long headers, as stored chunks, several
// chunks to an allocation, with a level 3 header; cut short and with bytes changed. Made-up ROF files, block by block
// (objects of a few classes, system tags, free space, junk, compressed groups, a block past the end): objectsInFile (whole,
// with wanted null and with a few classes, cut and changed) against objectsInFileTs, readObjects by ranges (which must give
// what objectsInFile gives), blocksIn, expandGroup, allocationPayload, zeroMask and the probes. decodePln on made-up
// preview, meta and Project Info payloads. Every public project under ARCHICAD_SAMPLES (default:
// ~/Desktop/openvwx-scratch/version-samples/pln and .../plan, recursively; never committed): whole, cut at many points and
// (under 20 MB) with bytes changed. Timed: the largest project through objectsInFile, module against TypeScript.
// `npx tsx scripts/rust.ts check` makes sure archicad.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import * as pln from "./pln.ts";
import { objectsInFile, objectsInFileTs, readObjects, type ArchicadObject } from "./objects.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../archicad.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `archicad.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// ---- comparing ---------------------------------------------------------------------------------------------------

/** A call the module handed to the TypeScript (a size it can't allocate): counted, and not compared. */
const HANDED = { handed: true } as const;
let handedOver = 0;

/** The result, or the error message, so a TypeScript throw and the module's must match. */
function outcome(f: () => unknown): { value: unknown } | { error: string } | typeof HANDED {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof HandedToTypeScript) return HANDED;
    if (e instanceof WebAssembly.RuntimeError) return { error: `trap: ${e.message}` };
    return { error: (e as Error).message };
  }
}

/** As outcome, for a promise. */
async function settle(p: Promise<unknown>): Promise<{ value: unknown } | { error: string }> {
  try {
    return { value: await p };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** An outcome as text, for a mismatch's report (bytes by their length). */
function show(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) => (v instanceof Uint8Array ? `bytes(${v.length})` : v))?.slice(0, 300) ?? "undefined";
}

const families = new Map<string, { compared: number; bad: number; first: string }>();
/** Counts one comparison of the module's outcome with the TypeScript's under `family`. */
function record(family: string, rust: { value: unknown } | { error: string } | typeof HANDED, ts: { value: unknown } | { error: string } | typeof HANDED): void {
  let f = families.get(family);
  if (!f) families.set(family, (f = { compared: 0, bad: 0, first: "" }));
  if (rust === HANDED || ts === HANDED) {
    handedOver++;
    return;
  }
  f.compared++;
  const d = differ(rust, ts);
  if (d) {
    f.bad++;
    if (!f.first) f.first = `${d}\n      module: ${show(rust)}\n      TypeScript: ${show(ts)}`;
  }
}
/** The module's call (`rust`, which throws where the TypeScript would and never falls back) against the TypeScript's `ts`. */
function same(family: string, ts: () => unknown, rust: () => unknown): void {
  record(family, outcome(rust), outcome(ts));
}

/** The module's call for `op` on `input`, a function for `same`. */
const mod = (op: number, input: unknown): (() => unknown) => () => wasm.strict(op, input);

/** A Map of class → objects as rows: [class, [[guid, payload]…]…], in the Map's order (what the module gives). */
function rowsOf(objects: Map<string, ArchicadObject[]>): unknown[] {
  return [...objects].map(([cls, list]) => [cls, list.map((o) => [o.guid, o.data])]);
}

// ---- made-up bytes -----------------------------------------------------------------------------------------------

let seed = 0x5eed2026;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;

const WORDS = ["wall", "slab", "roof", "story", "Archicad", "sill", "head", "hatch", "  ", "\u0000", "level", "ok", "pln"];

/** Bytes that compress: text from a few words (kind 0), runs (1), and bytes that don't (2). */
function madeUp(n: number, kind = int(3)): Uint8Array {
  const out = new Uint8Array(n);
  if (kind === 0) {
    let p = 0;
    while (p < n) {
      const w = pick(WORDS);
      for (let i = 0; i < w.length && p < n; i++) out[p++] = w.charCodeAt(i);
    }
  } else if (kind === 1) {
    let p = 0;
    while (p < n) {
      const v = int(256);
      const run = 1 + int(40);
      for (let i = 0; i < run && p < n; i++) out[p++] = v;
    }
  } else {
    for (let i = 0; i < n; i++) out[i] = int(256);
  }
  return out;
}

const cat = (...parts: (Uint8Array | number[])[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const le32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
const be32 = (v: number): number[] => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const le16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
const pad16 = (b: Uint8Array): Uint8Array => cat(b, new Uint8Array((16 - (b.length % 16)) % 16));
const put32 = (b: Uint8Array, o: number, v: number): void => {
  for (let i = 0; i < 4; i++) b[o + i] = (v >>> (8 * i)) & 0xff;
};
const hexBytes = (s: string): Uint8Array => Uint8Array.from(s.match(/../g)!.map((x) => parseInt(x, 16)));
const guidText = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
const randomGuid = (): Uint8Array => Uint8Array.from({ length: 16 }, () => int(256));

// ---- writing QuickLZ level 1 -------------------------------------------------------------------------------------

/**
 * The body of a level 1 chunk for `src`, made the way the expander reads it: a control word per 31 items (a 1 bit for a
 * match, a 0 for literals), a literal of four bytes when four bits are left (its code, 0000), else the bits left (the code
 * is the end of the word), the same hash table, and the expander's tail, where the last 11 bytes are literals and the
 * expander skips 4 bytes whenever it would read a word.
 */
function packBody(src: Uint8Array): number[] {
  const n = src.length;
  const body: number[] = [];
  const table = new Int32Array(4096);
  const at = (i: number): number => (i >= 0 && i < n ? src[i]! : 0);
  const hashAt = (p: number): number => {
    const v = at(p) | (at(p + 1) << 8) | (at(p + 2) << 16);
    return ((v >>> 12) ^ v) & 0xfff;
  };
  let hashed = -1;
  const hashUpTo = (to: number): void => {
    while (hashed < to) {
      hashed++;
      table[hashAt(hashed)] = hashed;
    }
  };
  let word = -1;
  let bits = 0;
  let r = 0; // data bits left in the expander's control word (0: it reads a new word next)
  const endWord = (): void => {
    if (word >= 0) for (let i = 0; i < 4; i++) body[word + i] = ((bits | 0x80000000) >>> (8 * i)) & 0xff;
  };
  let d = 0;
  const lastMatchStart = n - 11;
  while (d < n) {
    if (r === 0) {
      endWord();
      word = body.length;
      body.push(0, 0, 0, 0);
      bits = 0;
      r = 31;
    }
    if (d + 3 <= n) {
      // a match: three bytes or more that the table's position for their hash holds, from before d
      const h = hashAt(d);
      const from = table[h]!;
      let len = 0;
      if (from >= 0 && from < d && at(from) === at(d) && at(from + 1) === at(d + 1) && at(from + 2) === at(d + 2)) {
        len = 3;
        while (len < 255 && d + len < n && at(from + len) === at(d + len)) len++;
      }
      if (len) {
        bits |= 1 << (31 - r);
        r--;
        if (len <= 17) body.push(((h & 0xf) << 4) | (len - 2), (h >> 4) & 0xff);
        else body.push((h & 0xf) << 4, (h >> 4) & 0xff, len);
        const old = d;
        d += len;
        hashUpTo(old);
        hashed = d - 1;
        continue;
      }
    }
    if (d >= lastMatchStart) break; // the tail: literals to the end, whatever the bits say
    const k = r >= 4 ? 4 : r;
    for (let i = 0; i < k; i++) body.push(at(d + i));
    r -= k;
    d += k;
    hashUpTo(d - 3);
  }
  endWord();
  while (d < n) {
    if (r === 0) {
      body.push(0, 0, 0, 0);
      r = 31;
    }
    body.push(src[d]!);
    d++;
    r--;
  }
  return body;
}

/** A QuickLZ chunk: its header (short when both sizes fit a byte, else long) and `body`; stored when not `packed`. */
function chunkOf(body: ArrayLike<number>, packed: boolean, size: number, level = 1, long = false): Uint8Array {
  const isLong = long || body.length + 3 > 255 || size > 255;
  const head = isLong ? 9 : 3;
  const out = new Uint8Array(head + body.length);
  out[0] = (packed ? 1 : 0) | (level << 2) | (isLong ? 2 : 0);
  if (isLong) {
    put32(out, 1, out.length);
    put32(out, 5, size);
  } else {
    out[1] = out.length;
    out[2] = size;
  }
  out.set(Array.from(body), head);
  return out;
}

/** A level 1 chunk of `src`: packed (it must expand back to `src`) or stored. */
function chunk(src: Uint8Array, packed = true, long = false): Uint8Array {
  return packed ? chunkOf(packBody(src), true, src.length, 1, long) : chunkOf(src, false, src.length, 1, long);
}

/** A zero-byte mask for `b`: each mask byte says, low bit first, which of the next 8 bytes are stored. */
function zeroMaskOf(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length; i += 8) {
    let mask = 0;
    const kept: number[] = [];
    for (let k = 0; k < 8 && i + k < b.length; k++) {
      if (b[i + k]) {
        mask |= 1 << k;
        kept.push(b[i + k]!);
      }
    }
    out.push(mask, ...kept);
  }
  return Uint8Array.from(out);
}

// ---- writing allocations, groups and files -----------------------------------------------------------------------

type Form = "plain" | "plain4" | "mask" | "qlz" | "qlzSplit";

/**
 * An allocation of `payload` as Archicad stores it: BL, its size in 16-byte units, the tag, a version, the form and the
 * stored code, the object's GUID, then the payload in the form asked (pln.ts's layout).
 */
function allocationOf(payload: Uint8Array, form: Form, tag: number, guid: Uint8Array, wide: boolean): Uint8Array {
  let formByte: number;
  let code = 0;
  let body: Uint8Array;
  if (form === "plain") {
    formByte = 0xb0;
    body = cat(le32(payload.length), payload);
  } else {
    formByte = wide ? 0xa7 : 0xa0;
    let stored: Uint8Array;
    let extra: number[];
    if (form === "plain4") {
      code = 0x84;
      stored = payload;
      extra = le32(int(1 << 30));
    } else if (form === "mask") {
      code = 0x85;
      stored = zeroMaskOf(payload);
      extra = [...le32(payload.length), ...le32(0)];
    } else {
      code = 0x86;
      const pieces: Uint8Array[] = [];
      const step = form === "qlzSplit" ? 37 + int(200) : Math.max(1, payload.length);
      for (let s = 0; s < payload.length; s += step) pieces.push(chunk(payload.subarray(s, s + step), rand() < 0.8, rand() < 0.2));
      if (!pieces.length) pieces.push(chunk(new Uint8Array(0), false));
      stored = cat(...pieces);
      extra = [...le32(payload.length), ...le32(0)];
    }
    const lengthField = wide ? le32(stored.length) : le16(stored.length);
    body = cat(lengthField, extra, stored);
  }
  const head = new Uint8Array(27);
  head[0] = 0x42;
  head[1] = 0x4c;
  head[6] = tag & 0xff;
  head[7] = (tag >> 8) & 0xff;
  head[8] = 1;
  head[9] = formByte;
  head[10] = code;
  head.set(guid, 11);
  const out = pad16(cat(head, body));
  put32(out, 2, out.length / 16);
  return out;
}

/** A compressed group of `allocations`, expanded in chunks of 600 to 1000 bytes (some stored). */
function groupOf(allocations: Uint8Array[]): Uint8Array {
  const content = cat(...allocations);
  const chunks: Uint8Array[] = [];
  for (let s = 0; s < content.length; s += 600 + int(400)) chunks.push(chunk(content.subarray(s, s + 600), rand() < 0.85, rand() < 0.1));
  const head = new Uint8Array(32);
  head.set([0x79, 0xa8, 0xa9, 0x96, 0x45, 0xb4, 0x4a, 0xf3, 0x98, 0x38, 0x33, 0xc3, 0x3a, 0x06, 0x1b, 0x06]);
  put32(head, 16, content.length);
  put32(head, 24, chunks.length);
  const parts: Uint8Array[] = [head];
  for (const c of chunks) parts.push(new Uint8Array(le32(c.length)), c);
  return pad16(cat(...parts));
}

const ROF_HEAD = new Uint8Array(32);
ROF_HEAD.set(new TextEncoder().encode("ROF FDB "));

/** The class GUIDs readPln reads (pln.ts's PREVIEW_CLASS, META_CLASS and INFO_CLASS), and five made up. */
const PREVIEW = hexBytes("988b37d87c434747863dee9d096469d5");
const META = hexBytes("ba0d826fd47cd743bec2f8c75b687d63");
const INFO = hexBytes("ea2d06e2fbcfe6488b07a0eefac20d71");
const MADE_UP: Uint8Array[] = [0, 1, 2, 3, 4].map(() => randomGuid());
const CLASSES = [PREVIEW, META, INFO, ...MADE_UP];

/** A random ROF file of `items` blocks: objects (some grouped), system blocks, free space, junk, and sometimes a block
 * that claims more than the file holds. */
function rofFile(items: number): Uint8Array {
  const parts: Uint8Array[] = [ROF_HEAD];
  const forms: Form[] = ["plain", "plain4", "mask", "qlz", "qlzSplit"];
  for (let i = 0; i < items; i++) {
    const roll = rand();
    if (roll < 0.45) {
      const payload = cat(pick(CLASSES), new Uint8Array(23).map(() => int(256)), madeUp(int(300)));
      parts.push(allocationOf(payload, pick(forms), 0x30 + int(0xc0), randomGuid(), rand() < 0.3));
    } else if (roll < 0.6) {
      const members: Uint8Array[] = [];
      for (let k = 0, n = 1 + int(4); k < n; k++) {
        const payload = cat(pick(CLASSES), new Uint8Array(23).map(() => int(256)), madeUp(int(200)));
        members.push(allocationOf(payload, pick<Form>(["plain4", "mask", "qlz"]), 0x40, randomGuid(), false));
      }
      parts.push(groupOf(members));
    } else if (roll < 0.7) {
      parts.push(allocationOf(madeUp(int(60)), "plain", 0xf001, new Uint8Array(16), false));
    } else if (roll < 0.8) {
      parts.push(new Uint8Array(16 * (1 + int(4))));
    } else if (roll < 0.85) {
      parts.push(madeUp(16 * (1 + int(3)), 2));
    } else {
      const a = allocationOf(madeUp(100), "plain", 0x30, new Uint8Array(16), false);
      put32(a, 2, (a.length + 256) / 16);
      parts.push(a);
    }
  }
  return cat(...parts);
}

/** Cut and changed copies of `file`: `n` of them, alternately cut at a random point and with a few bytes past the header changed. */
function variantsOf(file: Uint8Array, n: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let k = 0; k < n; k++) {
    if (k % 2 === 0) out.push(file.subarray(0, int(file.length + 1)));
    else {
      const copy = file.slice();
      for (let f = 1 + int(4); f > 0 && copy.length > 32; f--) copy[32 + int(copy.length - 32)] = int(256);
      out.push(copy);
    }
  }
  return out;
}

// ---- decodePln's payloads ----------------------------------------------------------------------------------------

/** A PNG of w by h: its signature, an IHDR, a made-up IDAT and an IEND (the CRCs are not read). */
function pngOf(w: number, h: number): Uint8Array {
  const chunkOfPng = (type: string, data: Uint8Array): Uint8Array => cat(be32(data.length), new TextEncoder().encode(type), data, new Uint8Array(4));
  return cat(
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunkOfPng("IHDR", Uint8Array.from([...be32(w), ...be32(h), 8, 2, 0, 0, 0])),
    chunkOfPng("IDAT", madeUp(int(40), 2)),
    chunkOfPng("IEND", new Uint8Array(0)),
  );
}

const utf16 = (s: string): Uint8Array => cat([1, 0], le32(s.length), Uint8Array.from([...s].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])));
const pairsOf = (list: [string, string][]): Uint8Array => cat([1, 0], le32(list.length), ...list.flatMap(([a, b]) => [utf16(a), utf16(b)]));

/** A payload of the preview class: its class GUID, 10 bytes, the PNG (and sometimes the credit picture after it). */
function previewPayload(w: number, h: number): Uint8Array {
  return cat(PREVIEW, new Uint8Array(10), pngOf(w, h), rand() < 0.3 ? pngOf(1, 1) : new Uint8Array(0));
}

/** A payload of the meta class: the versions and times at 48 to 64, and some bytes after. */
function metaPayload(): Uint8Array {
  const d = new Uint8Array(68 + int(20));
  d.set(META, 0);
  const version = (): number => (rand() < 0.1 ? int(1000) : 10000 + int(90000));
  const time = (): number => 946684801 + int(3_000_000_000 - 946684801);
  put32(d, 48, version());
  put32(d, 52, version());
  put32(d, 56, time());
  put32(d, 60, version());
  put32(d, 64, rand() < 0.1 ? 0 : time());
  return d;
}

/** A list of Project Info fields as Archicad 30 saves them, some made of others (deeper than is read, now and then), some with a label. */
function infoFieldList(depth: number): Uint8Array {
  const n = depth > 9 ? 0 : depth && rand() < 0.02 ? 1 : int(depth ? 3 : 6);
  const field = (i: number): Uint8Array => {
    const labelled = rand() < 0.02 ? 2 : rand() < 0.3 ? 1 : 0;
    const parts = depth < 2 || rand() < 0.5 ? infoFieldList(depth + 1) : cat([1, 0], le32(0));
    return cat([1, 0], utf16(rand() < 0.1 ? "Same" : `KEY_${depth}_${i}`), utf16(rand() < 0.4 ? " " : ` value é ${int(99)}\r`), le32(int(2)), le32(labelled), parts, labelled ? utf16(rand() < 0.1 ? "" : `Label ${i}`) : []);
  };
  return cat([1, 0], le32(n), ...Array.from({ length: n }, (_, i) => field(i)));
}

/** A payload of the Project Info class as Archicad 30 saves it: groups of fields (sometimes none), cut short or changed now and then. */
function infoGroupsPayload(): Uint8Array {
  const n = int(5);
  const group = (i: number): Uint8Array => cat([2, 0], new Uint8Array(16).fill(i + 1), [1, 0], utf16(`Group ${i}`), infoFieldList(0));
  const d = cat(INFO, new Uint8Array(20 + int(80)), [1, 0], le32(n), ...Array.from({ length: n }, (_, i) => group(i)), madeUp(40, 2));
  if (rand() < 0.15) return d.subarray(0, 16 + int(d.length - 16));
  if (rand() < 0.15) d[16 + int(d.length - 16)] = int(256);
  return d;
}

/** A payload of the Project Info class: its labelled fields, then the custom ones (sometimes none), or Archicad 30's groups. */
function infoPayload(): Uint8Array {
  if (rand() < 0.5) return infoGroupsPayload();
  const keys = ["Name", "Address", "Client", "Date", "Notes", "Code"];
  const labels: [string, string][] = keys.map((k, i) => [`Label ${i} ${k}`, k]);
  const values: [string, string][] = keys.map((k) => [k, rand() < 0.4 ? "  " : `value of ${k} é ${int(99)}`]);
  const custom: [string, string][] = rand() < 0.5 ? [] : [["Custom label", "cust"]];
  const customValues: [string, string][] = custom.map(([, k]) => [k, " custom value "]);
  return cat(INFO, new Uint8Array(16), pairsOf(labels), pairsOf(values), pairsOf(custom), pairsOf(customValues));
}

// ---- the checks ----------------------------------------------------------------------------------------------------

// QuickLZ: the writer's streams expand to their data (the TypeScript first), and the module agrees on them, whole, with a
// limit, cut and changed, and on their headers; a level 3 header is refused the same way.
{
  let streams = 0;
  let notBack = 0;
  for (let k = 0; k < 500; k++) {
    const size = k < 20 ? k : int(k < 400 ? 900 : 3000);
    const src = madeUp(size);
    for (const [packed, long] of [
      [true, false],
      [true, true],
      [false, false],
    ] as const) {
      const c = chunk(src, packed, long);
      streams++;
      if (differ(pln.qlzDecompress(c, 0), src)) notBack++;
      same("QuickLZ: qlzDecompress", () => pln.qlzDecompress(c, 0), mod(12, [c, 0, null]));
      const limit = int(size + 6);
      same("QuickLZ: qlzDecompress with a limit", () => pln.qlzDecompress(c, 0, limit), mod(12, [c, 0, limit]));
      same("QuickLZ: qlzHeader", () => pln.qlzHeader(c, 0), mod(20, [c, 0]));
      const cut = c.subarray(0, int(c.length + 1));
      same("QuickLZ: cut", () => pln.qlzDecompress(cut, 0), mod(12, [cut, 0, null]));
      const bad = c.slice();
      for (let f = 0; f < 3 && bad.length > 0; f++) bad[int(bad.length)] = int(256);
      same("QuickLZ: changed", () => pln.qlzDecompress(bad, 0), mod(12, [bad, 0, null]));
      same("QuickLZ: changed, with a limit", () => pln.qlzDecompress(bad, 0, limit), mod(12, [bad, 0, limit]));
    }
    const l3 = chunkOf(packBody(src), true, size, 3);
    same("QuickLZ: level 3 is refused", () => pln.qlzDecompress(l3, 0), mod(12, [l3, 0, null]));
  }
  check(notBack === 0, `QuickLZ writer: ${streams} streams expand back to their data (${notBack} do not)`);
}

// Small readers: isRof, isAllocation, isGroup, allocation, groupBytes, classOf, qlzHeader and zeroMask, on made-up bytes at
// made-up offsets, whole and cut.
{
  for (let k = 0; k < 4000; k++) {
    const file = rofFile(1 + int(6));
    const o = int(file.length + 40) - 8;
    const cut = file.subarray(0, int(file.length + 1));
    for (const b of [file, cut]) {
      same("readers: isRof", () => pln.isRof(b), mod(23, [b]));
      same("readers: isAllocation", () => pln.isAllocation(b, o), mod(24, [b, o]));
      same("readers: isGroup", () => pln.isGroup(b, o), mod(25, [b, o]));
      same(
        "readers: allocation",
        () => {
          const a = pln.allocation(b, o);
          return [a.bytes, a.tag];
        },
        mod(27, [b, o]),
      );
      same("readers: groupBytes", () => pln.groupBytes(b, o), mod(28, [b, o]));
      same("readers: classOf", () => pln.classOf(b, o), mod(26, [b, o]));
      same("readers: qlzHeader", () => pln.qlzHeader(b, o), mod(20, [b, o]));
      const stored = int(300);
      const size = int(400);
      same("readers: zeroMask", () => pln.zeroMask(b, o, stored, size), mod(22, [b, o, stored, size]));
    }
  }
  const names = [...families.keys()].filter((x) => x.startsWith("readers"));
  check(names.every((x) => families.get(x)!.bad === 0), `small readers: ${names.map((x) => `${x.slice(9)} ${families.get(x)!.compared}`).join(", ")} compared`);
}

// Allocations and groups: allocationPayload (whole and with a limit), blocksIn and expandGroup, on built blocks, cut and changed.
{
  for (let k = 0; k < 1500; k++) {
    const payload = madeUp(int(900));
    const a = allocationOf(payload, pick<Form>(["plain", "plain4", "mask", "qlz", "qlzSplit"]), 0x31, new Uint8Array(16).fill(k & 255), rand() < 0.3);
    const limit = int(payload.length + 4);
    same("allocations: allocationPayload", () => pln.allocationPayload(a, 0), mod(14, [a, 0, null]));
    same("allocations: allocationPayload, with a limit", () => pln.allocationPayload(a, 0, limit), mod(14, [a, 0, limit]));
    const cutA = a.subarray(0, int(a.length + 1));
    same("allocations: allocationPayload, cut", () => pln.allocationPayload(cutA, 0), mod(14, [cutA, 0, null]));
    const badA = a.slice();
    badA[int(badA.length)] = int(256);
    same("allocations: allocationPayload, changed", () => pln.allocationPayload(badA, 0), mod(14, [badA, 0, null]));
    const g = groupOf([a, allocationOf(madeUp(int(120)), "qlz", 0x33, new Uint8Array(16), false)]);
    same("groups: expandGroup", () => pln.expandGroup(g, 0), mod(13, [g, 0]));
    for (const v of variantsOf(g, 2)) same("groups: expandGroup, cut or changed", () => pln.expandGroup(v, 0), mod(13, [v, 0]));
    const walk = cat(a, g, new Uint8Array(16), g);
    const from = int(40);
    const blocks = (b: Uint8Array): unknown[] => [...pln.blocksIn(b, from)].map((x) => [x.at, x.bytes, x.tag, x.group ? 1 : 0]);
    same("blocks: blocksIn", () => blocks(walk), mod(15, [walk, from]));
    const junk = variantsOf(walk, 2)[1]!;
    same("blocks: blocksIn, changed", () => blocks(junk), mod(15, [junk, from]));
  }
  check(
    ["allocations: allocationPayload", "groups: expandGroup", "blocks: blocksIn"].every((x) => families.get(x)!.bad === 0),
    `allocations, groups and blocks: ${["allocations: allocationPayload", "groups: expandGroup", "blocks: blocksIn"].map((x) => families.get(x)!.compared).join(", ")} compared`,
  );
}

// Objects: objectsInFile (module, through its public name) against objectsInFileTs, whole and with a few classes, cut and
// changed; readObjects by ranges against objectsInFileTs, which must agree on every file; and a group on its own (op 11
// through the same bytes as objectsInFileTs gives them).
{
  let files = 0;
  for (let k = 0; k < 600; k++) {
    const file = rofFile(2 + int(30));
    files++;
    const few = CLASSES.filter(() => rand() < 0.4).map(guidText);
    const sets: (string[] | null)[] = [null, few, [], [guidText(META), guidText(INFO), guidText(PREVIEW)]];
    for (const v of [file, ...variantsOf(file, 2)]) {
      for (const wanted of sets) {
        const ws = wanted === null ? null : new Set(wanted);
        same("objects: objectsInFile", () => rowsOf(objectsInFileTs(v, ws)), mod(10, [v, wanted]));
        record(
          "objects: objectsInFile, public name",
          outcome(() => rowsOf(objectsInFile(v, ws))),
          outcome(() => rowsOf(objectsInFileTs(v, ws))),
        );
      }
      const readRanged = async (b: Uint8Array): Promise<unknown> => rowsOf(await readObjects((o, n) => Promise.resolve(b.subarray(o, o + n)), b.length, null));
      record("objects: readObjects by ranges", await settle(readRanged(v)), outcome(() => rowsOf(objectsInFileTs(v, null))));
    }
  }
  check(families.get("objects: objectsInFile")!.bad === 0, `objectsInFile: ${families.get("objects: objectsInFile")!.compared} calls over ${files} made-up files, the module against the TypeScript`);
  check(families.get("objects: objectsInFile, public name")!.bad === 0, `objectsInFile through its public name: ${families.get("objects: objectsInFile, public name")!.compared} calls`);
  check(families.get("objects: readObjects by ranges")!.bad === 0, `readObjects by ranges gives what objectsInFile gives: ${families.get("objects: readObjects by ranges")!.compared} files`);
}

// decodePln: the payloads readPln's walk finds, decoded by the module and by the TypeScript.
{
  let n = 0;
  let grouped = 0;
  for (let k = 0; k < 1500; k++) {
    const previews = Array.from({ length: int(3) }, () => previewPayload(1 + int(4000), 1 + int(4000)));
    const metas = Array.from({ length: int(3) }, () => metaPayload());
    const infos = Array.from({ length: int(3) }, () => infoPayload());
    if (rand() < 0.2) previews.push(cat(PREVIEW, new Uint8Array(16), pngOf(3, 3).subarray(0, 40)));
    if (rand() < 0.2) infos.push(cat(INFO, madeUp(60, 2)));
    n++;
    const normal = (r: pln.PlnInfo): unknown => ({
      savedWith: r.savedWith,
      startedIn: r.startedIn,
      saved: r.saved?.getTime() ?? null,
      started: r.started?.getTime() ?? null,
      preview: r.preview,
      fields: r.fields,
    });
    if (pln.decodePln([], [], infos).fields.some((f) => f.label.startsWith("KEY_"))) grouped++;
    same("decodePln", () => normal(pln.decodePln(previews, metas, infos)), mod(16, [previews, metas, infos]));
  }
  check(families.get("decodePln")!.bad === 0 && grouped > 200, `readPln's decoding of the found payloads: ${n} sets, ${families.get("decodePln")!.compared} compared, ${grouped} with fields from Archicad 30's groups`);
}

// Every family, all to the bit (a family's first difference is printed if one differs).
for (const [name, f] of families) if (f.bad !== 0) check(false, `${name}: ${f.bad} of ${f.compared} differ, first: ${f.first}`);

// ---- the public projects -------------------------------------------------------------------------------------------

const SAMPLE_ROOTS = (process.env.ARCHICAD_SAMPLES ?? "")
  .split(":")
  .filter(Boolean)
  .concat([join(homedir(), "Desktop/openvwx-scratch/version-samples/pln"), join(homedir(), "Desktop/openvwx-scratch/version-samples/plan")]);
const sampleFiles: string[] = [];
function walk(dir: string): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(pln|pla|tpl)$/i.test(e.name)) sampleFiles.push(p);
  }
}
for (const root of SAMPLE_ROOTS) walk(root);

let sampleCompared = 0;
let sampleBad = 0;
let sampleFirst = "";
const sampleWanted = [guidText(PREVIEW), guidText(META), guidText(INFO)];
for (const path of sampleFiles) {
  const data = new Uint8Array(readFileSync(path));
  const size = data.length;
  if (!pln.isRof(data)) continue;
  const cuts = Array.from({ length: 6 }, () => int(size + 1));
  const variants = size < 20 * 1024 * 1024 ? [data, ...cuts.map((c) => data.subarray(0, c)), ...variantsOf(data, 2)] : [data];
  for (const v of variants) {
    for (const wanted of [null, sampleWanted]) {
      sampleCompared++;
      const d = differ(
        outcome(mod(10, [v, wanted])),
        outcome(() => rowsOf(objectsInFileTs(v, wanted === null ? null : new Set(wanted)))),
      );
      if (d) {
        sampleBad++;
        if (!sampleFirst) sampleFirst = `${path}: ${d}`;
      }
    }
  }
  // readObjects by ranges gives what objectsInFile gives: the whole file and a cut one
  for (const v of [data, data.subarray(0, int(size + 1))]) {
    sampleCompared++;
    const ranged = await settle(readObjects((o, n) => Promise.resolve(v.subarray(o, o + n)), v.length, null).then(rowsOf));
    const d = differ(ranged, outcome(() => rowsOf(objectsInFileTs(v, null))));
    if (d) {
      sampleBad++;
      if (!sampleFirst) sampleFirst = `${path}, readObjects: ${d}`;
    }
  }
}
check(sampleBad === 0, `public projects: ${sampleFiles.length} files, ${sampleCompared} comparisons (${sampleBad} differ${sampleFirst ? `; first: ${sampleFirst}` : ""})`);

// Timing: the largest public project through objectsInFile, the module against the TypeScript (both warm).
const largest = sampleFiles.map((p) => [p, statSync(p).size] as const).sort((a, b) => b[1] - a[1])[0];
if (largest) {
  const data = new Uint8Array(readFileSync(largest[0]));
  const time = (f: () => unknown): number => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const moduleMs = time(() => objectsInFile(data, null));
  const tsMs = time(() => objectsInFileTs(data, null));
  console.log(
    `     objectsInFile on ${largest[0].split("/").pop()} (${(largest[1] / 1048576).toFixed(0)} MB): module ${moduleMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms`,
  );
}

console.log(`     ${handedOver} calls handed to the TypeScript (an expansion too big for the module to allocate; not compared)`);
console.log(failures === 0 ? "\nall archicad container checks pass" : `\n${failures} check(s) failed`);
if (failures) process.exitCode = 1;
