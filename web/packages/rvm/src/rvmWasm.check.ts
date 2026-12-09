// Checks rvm.wasm (the Rust in ../rust) against read.ts: the same model (or the same error) to the bit, and the same
// attribute groups from parseRvmAtt. Run from web/:
//   npx tsx packages/rvm/src/rvmWasm.check.ts </dev/null
// On the files rvm.check.ts builds (every primitive kind, groups, colours, transparency, attributes, refusals), on made-up
// files (every primitive kind with random parameters, nested groups, colours, facet groups with holes, text and binary
// .att files with odd names and values, and the same files cut short and with bytes changed), on every .rvm under
// RVM_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/rvm, its .att beside it), on a 100,000-primitive file,
// timed, and on the routing of index.ts. Set RVM_WASM_ROUNDS for more made-up files (default 1 = 3,000 + their cut and
// changed copies). `npx tsx scripts/rust.ts check` makes sure rvm.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { parseRvmAtt as parseRvmAttTs, readRvm as readRvmTs } from "./read.ts";
import { parseRvmAtt, readRvm } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytesOfWasm = readFileSync(new URL("../rvm.wasm", import.meta.url));
await wasm.use(bytesOfWasm);
check(wasm.inUse(), `rvm.wasm starts (${bytesOfWasm.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and rvm.wasm's: a trap fails, rather than falling back */
type Outcome = { value: unknown } | { error: string } | { trap: string };
function run(f: () => unknown): Outcome {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

let compared = 0;
let firstDiff = "";
const describe = (bytes: Uint8Array, att: unknown): string => `${bytes.length} bytes, att ${att === undefined ? "none" : typeof att === "string" ? `text ${att.length}` : "bytes"}`;

/** compares a whole read: the model or the error, file by file */
function compare(bytes: Uint8Array, name: string, att?: Uint8Array | string): void {
  const ts = run(() => readRvmTs(bytes, name, att));
  const rust = run(() => wasm.strict(0, [bytes, name, att]));
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${name} (${describe(bytes, att)})`;
}

/** compares the attribute groups of an .att text */
function compareAtt(text: string): void {
  const ts = run(() => parseRvmAttTs(text));
  const rust = run(() => wasm.strict(1, text));
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in att ${JSON.stringify(text.slice(0, 300))}`;
}

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

// ---- a writer for the binary layout (as rvm.check.ts writes it) ----------------------------------------------------

class W {
  readonly bytes: number[] = [];
  private readonly dv = new DataView(new ArrayBuffer(8));
  u8(v: number): void {
    this.bytes.push(v & 255);
  }
  u32(v: number): void {
    for (const s of [24, 16, 8, 0]) this.bytes.push((v >>> s) & 255);
  }
  f32(v: number): void {
    this.dv.setFloat32(0, v, false);
    for (let i = 0; i < 4; i++) this.bytes.push(this.dv.getUint8(i));
  }
  str(s: string): void {
    const b = enc(s);
    const words = Math.ceil((b.length + 1) / 4);
    this.u32(words);
    for (let i = 0; i < words * 4; i++) this.bytes.push(i < b.length ? b[i]! : 0);
  }
  begin(id: string): number {
    const start = this.bytes.length;
    for (const c of id) this.bytes.push(0, 0, 0, c.charCodeAt(0));
    this.u32(0);
    this.u32(1);
    return start;
  }
  end(start: number): void {
    const at = start + 16;
    const next = this.bytes.length;
    this.bytes[at] = (next >>> 24) & 255;
    this.bytes[at + 1] = (next >>> 16) & 255;
    this.bytes[at + 2] = (next >>> 8) & 255;
    this.bytes[at + 3] = next & 255;
  }
  done(): Uint8Array {
    return new Uint8Array(this.bytes);
  }
}

const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
/** a rotation of a quarter turn about z, then a move */
const RIGID = [0, 1, 0, -1, 0, 0, 0, 0, 1, 1000, 2000, 3000];

function head(w: W, version = 2): void {
  const s = w.begin("HEAD");
  w.u32(version);
  w.str("AVEVA check");
  w.str("written in code");
  w.str("2026-12-07");
  w.str("check");
  if (version >= 2) w.str("UTF-8");
  w.end(s);
}
function modl(w: W): void {
  const s = w.begin("MODL");
  w.u32(1);
  w.str("/PROJ");
  w.str("/CHECK");
  w.end(s);
}
function endChunk(w: W): void {
  const s = w.begin("END:");
  w.u32(1);
  w.end(s);
}
function group(w: W, name: string, material: number, body: () => void, version = 2, transparency = 0): void {
  const s = w.begin("CNTB");
  w.u32(version);
  w.str(name);
  w.f32(0);
  w.f32(0);
  w.f32(0);
  w.u32(material);
  if (version > 2) {
    w.u8(transparency);
    w.u8(0);
    w.u8(0);
    w.u8(0);
  }
  w.end(s);
  body();
  const e = w.begin("CNTE");
  w.u32(2);
  w.end(e);
}
function prim(w: W, kind: number, m: number[], params: number[], id = "PRIM", transparency = 0): void {
  const s = w.begin(id);
  w.u32(1);
  w.u32(kind);
  for (const v of m) w.f32(v);
  for (let i = 0; i < 6; i++) w.f32(0);
  if (id === "OBST" || id === "INSU") {
    w.u8(transparency);
    w.u8(0);
    w.u8(0);
    w.u8(0);
  }
  for (const v of params) w.f32(v);
  w.end(s);
}
function facets(w: W, polygons: number[][][][], id = "PRIM"): void {
  const s = w.begin(id);
  w.u32(1);
  w.u32(11);
  for (const v of IDENT) w.f32(v);
  for (let i = 0; i < 6; i++) w.f32(0);
  w.u32(polygons.length);
  for (const poly of polygons) {
    w.u32(poly.length);
    for (const contour of poly) {
      w.u32(contour.length);
      for (const p of contour) {
        for (const c of p) w.f32(c);
        w.f32(0);
        w.f32(0);
        w.f32(0);
      }
    }
  }
  w.end(s);
}
function file(build: (w: W) => void): Uint8Array {
  const w = new W();
  head(w);
  modl(w);
  build(w);
  endChunk(w);
  return w.done();
}

// ---- the check's own files, as rvm.check.ts builds them -------------------------------------------------------------

const ATT_TEXT = [
  "CADC_Attributes_File v1.0 , start: NEW , end: END , name_end: := , sep: &end&",
  "NEW Header Information",
  "  Source:= PDMS Data &end& Date:= 12 11 2019",
  "END",
  "NEW /PLANT",
  "         Name:=  /PLANT",
  "        Weight(kg):=  0.349 &end& Type:= 'SCTN'",
  "    :MATERIAL::=  S431R B",
  "END",
  "NEW /NOPE",
  "  Name:= nothing",
  "END",
].join("\n");

const FIXED: { bytes: Uint8Array; name: string; att?: string }[] = [
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 2, RIGID, [1000, 2000, 3000]))), name: "box.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 1, RIGID, [2000, 1000, 1000, 500, 0, 0, 1000]))), name: "pyramid.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 3, RIGID, [500, 1000, 200, Math.PI / 2]))), name: "rtorus.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 3, IDENT, [500, 1000, 200, 2 * Math.PI]))), name: "rtorus-full.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 4, RIGID, [2000, 300, Math.PI]))), name: "ctorus.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 4, IDENT, [2000, 300, 2 * Math.PI]))), name: "ctorus-full.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 5, RIGID, [1000, 500]))), name: "edish.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 6, RIGID, [800, 200]))), name: "sdish.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 9, RIGID, [2000]))), name: "sphere.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 7, RIGID, [800, 400, 1000, 0, 0, 0, 0, 0, 0]))), name: "snout.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 8, RIGID, [500, 1000]))), name: "cylinder.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 8, [0.001, 0, 0, 0, 0.001, 0, 0, 0, 0.001, 2, 3, 4], [500, 1000]))), name: "metric.rvm" },
  { bytes: file((w) => group(w, "/ONE", 13, () => prim(w, 10, RIGID, [0, 1000]))), name: "line.rvm" },
  {
    bytes: file((w) => facets(w, [
      [[[0, 0, 0], [1000, 0, 0], [0, 1000, 0]]],
      [[[0, 0, 0], [1000, 0, 0], [1000, 1000, 0], [0, 1000, 0]]],
      [[[0, 0, 0], [2000, 0, 0], [2000, 2000, 0], [0, 2000, 0]], [[500, 500, 0], [1500, 500, 0], [1500, 1500, 0], [500, 1500, 0]]],
      [[[0, 0, 0], [2000, 0, 0], [2000, 1000, 0], [1000, 1000, 0], [1000, 2000, 0], [0, 2000, 0]]],
    ])),
    name: "facets.rvm",
  },
  {
    bytes: file((w) => group(w, "/PLANT", 13, () => {
      prim(w, 2, IDENT, [1000, 1000, 1000]);
      group(w, "/PIPE-1", 251, () => prim(w, 8, IDENT, [50, 2000]));
      group(w, "/EMPTY", 0, () => {});
      group(w, "/ZERO", 0, () => prim(w, 2, IDENT, [0, 0, 1000]));
    })), name: "tree.rvm", att: ATT_TEXT,
  },
  {
    bytes: file((w) => {
      group(w, "/UNK", 999, () => prim(w, 2, IDENT, [1000, 1000, 1000]));
      group(w, "/GLASS", 10, () => {
        group(w, "/PANE", 10, () => prim(w, 2, IDENT, [1000, 1000, 10]));
        prim(w, 2, IDENT, [500, 500, 500], "OBST", 50);
      }, 3, 30);
      prim(w, 2, IDENT, [100, 100, 100]);
      prim(w, 2, IDENT, [100, 100, 100], "INSU", 100);
      group(w, "/GONE", 13, () => prim(w, 2, IDENT, [1, 1, 1]));
    }),
    name: "transparent.rvm",
  },
  { bytes: file(() => {}), name: "empty.rvm" },
  { bytes: enc("HEAD\n   1\nAspose.3D\n"), name: "text.rvm" },
  { bytes: enc("AAAA not an rvm at all, just text and more text to fill it up enough"), name: "bad.rvm" },
  { bytes: new Uint8Array(0), name: "nothing.rvm" },
];
for (const f of FIXED) compare(f.bytes, f.name, f.att);
for (const f of FIXED) if (f.att !== undefined) compare(f.bytes, f.name, enc(f.att));
check(!firstDiff, `the check's own ${FIXED.length} files read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the model with its attributes given as text and as bytes, and the .att texts themselves
compareAtt(ATT_TEXT);
compareAtt("");
compareAtt("header only");
check(!firstDiff, `the .att text reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ----------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
/** a number that is mostly ordinary, now and then odd */
const odd = (lo: number, hi: number): number => (rand() < 0.02 ? pick([0, -0, NaN, Infinity, -Infinity, 1e-7, 300, -1]) : between(lo, hi));

const NAMES = ["/PLANT", "/PIPE-1", " /TRIM ", "", "/日本", "/xé", "constructor", "__proto__", "1", "/", "toString", "/PLANT", "group name with spaces"];
const MATERIALS = [0, 1, 2, 5, 10, 13, 23, 46, 64, 65, 206, 214, 239, 255, 256, 999, 0, 13];

/** the scale of one made-up file's matrices: metres (which sets its world to millimetres by 1000) or millimetres */
let fileScale = 1;

/** a random 3 by 4 matrix: a turn about z, the file's scale and a move; now and then odd */
function randomMatrix(): number[] {
  if (rand() < 0.05) return Array.from({ length: 12 }, () => odd(-2, 2));
  const scale = fileScale;
  const a = rand() < 0.5 ? 0 : between(0, 2 * Math.PI);
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = [between(-5000, 5000), between(-5000, 5000), between(-5000, 5000)];
  return [c * scale, s * scale, 0, -s * scale, c * scale, 0, 0, 0, scale, ...t];
}

/** a primitive's parameters for its kind: sane sizes, now and then odd */
function randomParams(kind: number): number[] {
  switch (kind) {
    case 1: return [between(1, 3000), between(1, 3000), between(1, 3000), between(1, 3000), between(-500, 500), between(-500, 500), odd(1, 3000)];
    case 2: return [odd(0.5, 3000), odd(0.5, 3000), odd(0.5, 3000)];
    // the sizes stay within a few thousand triangles a shape, so 3,000 made-up files fit in memory
    case 3: {
      const inner = between(10, 600);
      return [inner, inner + between(1, 600), between(1, 500), rand() < 0.1 ? 2 * Math.PI : between(0.1, 2 * Math.PI + 0.5)];
    }
    case 4: return [between(0, 600), between(1, 300), rand() < 0.1 ? 2 * Math.PI : between(0.1, 2 * Math.PI)];
    case 5: {
      const r0 = between(100, 1000);
      return [r0, r0 * between(0.2, 3)];
    }
    case 6: return [between(10, 400), odd(1, 400)];
    case 7: return [odd(1, 600), odd(1, 600), odd(1, 600), between(-300, 300), between(-300, 300), between(-0.5, 0.5), between(-0.5, 0.5), between(-0.5, 0.5), between(-0.5, 0.5)];
    case 8: return [odd(1, 600), odd(1, 3000)];
    case 9: return [odd(1, 600)];
    case 10: return [between(-3000, 3000), between(-3000, 3000)];
    default: return [];
  }
}

function genPrim(w: W, depth: number): void {
  if (rand() < 0.1) {
    // a facet group, sometimes with holes
    const polygons: number[][][][] = [];
    for (let p = int(4); p > 0; p--) {
      const contours: number[][][] = [];
      for (let c = pick([1, 1, 2, 3]); c > 0; c--) {
        const pts: number[][] = [];
        for (let v = pick([0, 1, 2, 3, 3, 4, 5, 6, 8]); v > 0; v--) pts.push([odd(-1000, 1000), odd(-1000, 1000), rand() < 0.7 ? 0 : odd(-1000, 1000)]);
        contours.push(pts);
      }
      polygons.push(contours);
    }
    facets(w, polygons, rand() < 0.1 ? "OBST" : "PRIM");
    return;
  }
  const kind = rand() < 0.03 ? pick([0, 12, 42]) : 1 + int(10);
  const id = rand() < 0.2 ? pick(["OBST", "INSU"]) : "PRIM";
  prim(w, kind, randomMatrix(), randomParams(kind), id, pick([0, 0, 0, 10, 30, 50, 99, 100, 120]));
  void depth;
}

function genGroup(w: W, depth: number): void {
  const version = pick([1, 2, 2, 3, 3, 4]);
  const transparency = pick([0, 0, 10, 30, 50, 99, 100, 120, 255]);
  group(w, pick(NAMES), pick(MATERIALS), () => {
    for (let n = int(4); n > 0; n--) {
      const r = rand();
      if (r < 0.7) genPrim(w, depth);
      else if (r < 0.8 && depth < 4) genGroup(w, depth + 1);
      else if (r < 0.82) {
        const s = w.begin("PRIM");
        w.u32(1);
        w.u32(10);
        for (let i = 0; i < 12; i++) w.f32(i % 5 === 0 ? 1 : 0);
        for (let i = 0; i < 6; i++) w.f32(0);
        w.f32(between(-100, 100));
        w.f32(between(-100, 100));
        w.end(s);
      } else if (r < 0.83) {
        const s = w.begin("XXXX");
        w.u32(1);
        w.end(s);
      } else genPrim(w, depth);
    }
  }, version, transparency);
}

function genModel(): Uint8Array {
  fileScale = pick([1, 1, 0.001]);
  const w = new W();
  head(w, pick([1, 2, 2, 2, 3]));
  modl(w);
  for (let n = int(5); n > 0; n--) {
    const r = rand();
    if (r < 0.6) genGroup(w, 1);
    else if (r < 0.85) genPrim(w, 0);
    else if (r < 0.9) {
      const s = w.begin("COLR");
      w.u32(1);
      w.u32(1);
      w.f32(0);
      w.end(s);
    } else if (r < 0.92) {
      const s = w.begin("CNTE");
      w.u32(1);
      w.end(s);
    }
  }
  if (rand() < 0.97) endChunk(w);
  return w.done();
}

/** a made-up .att text: groups, odd keys and values, separators, quotes, stray END lines and three kinds of line break */
function genAtt(): string {
  const br = pick(["\n", "\r\n", "\r"]);
  const lines: string[] = ["CADC_Attributes_File v1.0 , start: NEW , end: END , name_end: := , sep: &end&"];
  if (rand() < 0.5) lines.push("NEW Header Information", "  Source:= PDMS &end& Date:= 1", "END");
  const keys = ["Name", "Type", "1", "10", "01", "4294967295", "4294967294", "__proto__", "constructor", "a b", ":MATERIAL:", "Weight(kg)", "", "日本", "toString", "x:=y", "Name"];
  const values = ["/PLANT", "'SCTN'", "''", "'", "0.349", "S431R B", "", "a:=b", "  spaced  ", "日本語", "1 &end& Type:= x"];
  for (let g = int(5); g > 0; g--) {
    lines.push(`${pick(["NEW ", "NEW\t", "  NEW "])}${pick(NAMES)}`);
    for (let k = int(5); k > 0; k--) {
      const r = rand();
      if (r < 0.05) lines.push(pick(["", "   ", "ENDX", "END", "garbage", "NEW /X"]));
      else {
        const segs = Array.from({ length: 1 + int(3) }, () => `${pick(keys)}${pick([":=", " := ", ":=:=", "="])}${pick(values)}`);
        lines.push(`${pick(["", "  ", "\t"])}${segs.join(pick([" &end& ", "&end&"]))}${rand() < 0.1 ? "   " : ""}`);
      }
    }
    if (rand() < 0.9) lines.push("END");
  }
  if (rand() < 0.2) lines.push("END");
  return lines.join(br);
}

/** a made-up file, cut short or with a byte changed or a line dropped, now and then */
function mutate(bytes: Uint8Array): Uint8Array {
  const r = rand();
  if (r < 0.2) return bytes.slice(0, int(bytes.length + 1));
  if (r < 0.4 && bytes.length) {
    const out = bytes.slice();
    for (let k = 1 + int(3); k > 0; k--) out[int(out.length)] = int(256);
    return out;
  }
  if (r < 0.45 && bytes.length > 4) {
    const out = bytes.slice();
    out[int(out.length)] = pick([0x48, 0x4e, 0x45, 0x44, 0, 0xff]);
    return out;
  }
  return bytes;
}

const ROUNDS = Number(process.env.RVM_WASM_ROUNDS ?? 1);
for (let k = 0; k < 3000 * ROUNDS; k++) {
  const model = genModel();
  const att = rand() < 0.5 ? undefined : rand() < 0.5 ? genAtt() : enc(genAtt());
  const name = pick(["model.rvm", "", "日本 model", "a b"]);
  compare(model, name, att);
  // the same model cut or changed, with its attributes: every one is compared, the dishes included
  for (let m = 0; m < 2; m++) compare(mutate(model), name, att);
}
check(!firstDiff, `${(3000 * ROUNDS).toLocaleString("en")} made-up models, whole, cut and changed, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

for (let k = 0; k < 800 * ROUNDS; k++) {
  const text = genAtt();
  compareAtt(text);
  if (rand() < 0.2) compareAtt(text.slice(0, int(text.length + 1)));
}
check(!firstDiff, `${(800 * ROUNDS).toLocaleString("en")} made-up .att texts read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";
// a __proto__ attribute is kept as an own key by both readers
compareAtt("header\nNEW Thing\n__proto__ := kept&end&\nEND\n");
check(!firstDiff, `an .att text with a __proto__ attribute reads the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the samples: every .rvm under the folder, with the .att beside it -------------------------------------------

const SAMPLES = process.env.RVM_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/rvm`;
function walk(dir: string, out: string[]): void {
  for (const f of readdirSync(dir).sort()) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.rvm$/i.test(f)) out.push(p);
  }
}
if (existsSync(SAMPLES)) {
  const files: string[] = [];
  walk(SAMPLES, files);
  let biggest = "";
  let biggestSize = 0;
  for (const p of files) {
    const stem = p.replace(/\.rvm$/i, "");
    const attPath = ["att", "ATT"].map((e) => `${stem}.${e}`).find((c) => existsSync(c));
    const bytes = new Uint8Array(readFileSync(p));
    if (bytes.length > biggestSize) {
      biggest = p;
      biggestSize = bytes.length;
    }
    compare(bytes, p.slice(SAMPLES.length + 1), attPath ? new Uint8Array(readFileSync(attPath)) : undefined);
  }
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";

  // the biggest sample, timed
  if (biggest) {
    const stem = biggest.replace(/\.rvm$/i, "");
    const attPath = ["att", "ATT"].map((e) => `${stem}.${e}`).find((c) => existsSync(c));
    const bytes = new Uint8Array(readFileSync(biggest));
    const att = attPath ? new Uint8Array(readFileSync(attPath)) : undefined;
    let t = performance.now();
    const ts = readRvmTs(bytes, "big-sample", att);
    const tsMs = performance.now() - t;
    t = performance.now();
    const rust = wasm.strict(0, [bytes, "big-sample", att]);
    const rustMs = performance.now() - t;
    check(differ(rust, ts) === "", `the biggest sample, ${(bytes.length / 1e6).toFixed(1)} MB, reads the same: TypeScript ${tsMs.toFixed(0)} ms, rvm.wasm ${rustMs.toFixed(0)} ms`);
  }
} else console.log("no RVM sample folder; samples not compared");

// ---- big, timed: 100,000 primitives in 1,000 groups, boxes and cylinders in metres ---------------------------------

{
  const big = file((w) => {
    for (let g = 0; g < 1000; g++) {
      group(w, `/GROUP-${g}`, pick([13, 23, 251]), () => {
        for (let p = 0; p < 100; p++) {
          const x = (g % 40) * 2000 + (p % 10) * 150;
          const y = Math.floor(g / 40) * 2000 + Math.floor(p / 10) * 150;
          const m = [0.001, 0, 0, 0, 0.001, 0, 0, 0, 0.001, x, y, 0];
          if (p % 2) prim(w, 2, m, [800, 600, 400]);
          else prim(w, 8, m, [100, 800]);
        }
      }, 3, g % 7 === 0 ? 30 : 0);
    }
  });
  // each reader timed on its own, the other's model not yet in the heap: a model this size is gigabytes of JavaScript
  let t = performance.now();
  wasm.strict(0, [big, "big", undefined]);
  const rustMs = performance.now() - t;
  t = performance.now();
  readRvmTs(big, "big");
  const tsMs = performance.now() - t;
  const ts = readRvmTs(big, "big");
  const rust = wasm.strict(0, [big, "big", undefined]);
  check(differ(rust, ts) === "", `a ${(big.length / 1e6).toFixed(2)} MB file of 100,000 primitives reads the same: TypeScript ${tsMs.toFixed(0)} ms, rvm.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing: index.ts's functions give read.ts's when no module is in use, and the module's when it is ------------

{
  const sample = FIXED[14]!;
  const want = readRvmTs(sample.bytes, sample.name, sample.att);
  check(differ(readRvm(sample.bytes, sample.name, sample.att), want) === "", "with the module in use, readRvm gives read.ts's model");
  check(wasm.call(1, ATT_TEXT) !== NO_WASM, "with the module in use, parseRvmAtt is read by rvm.wasm");
  // an .att text with a lone surrogate cannot be passed to WebAssembly: the TypeScript reads it
  const lone = `NEW /PLANT\nName:= a\uD800\nEND`;
  check(wasm.call(1, lone) === NO_WASM && differ(parseRvmAtt(lone), parseRvmAttTs(lone)) === "", "a lone surrogate in the .att text: read.ts reads it");
  await wasm.use(null);
  check(wasm.call(0, [sample.bytes, sample.name, undefined]) === NO_WASM, "with no module, rvm.wasm is not called");
  check(differ(readRvm(sample.bytes, sample.name, sample.att), want) === "", "with no module, readRvm is read.ts's");
  check(differ(parseRvmAtt(ATT_TEXT), parseRvmAttTs(ATT_TEXT)) === "", "with no module, parseRvmAtt is read.ts's");
}

console.log(`\n${compared.toLocaleString("en")} comparisons`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
