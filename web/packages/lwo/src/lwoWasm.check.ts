// Checks lwo.wasm (the Rust in ../rust) against read.ts: the same model, or the same error, to the bit. Run from web/:
//   npx tsx packages/lwo/src/lwoWasm.check.ts </dev/null
// On LightWave files made up here (LWO2 with layers, points, faces, tags, UV maps and overrides, clips, textured
// surfaces with and without their picture beside the file, LWOB with its surfaces and detail polygons, LWO3, a 4-byte
// VX index, a concave face, patches, curves, node trees, bad indices and counts), then the same files cut short and
// changed, on LWO_SAMPLES (default: ~/Desktop/openvwx-scratch/version-samples/lwo, walked recursively, each with the
// other files of its folder beside it) and on a big textured grid, timed. Set LWO_WASM_ROUNDS for more made-up files
// (default 1). `npx tsx scripts/rust.ts check` makes sure lwo.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM, type MeshModel } from "@rodeo.build/format";
import { readLwo as readLwoTs } from "./read.ts";
import { readLwo, wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../lwo.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `lwo.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

/** read.ts's model or message, and lwo.wasm's: a trap fails, rather than falling back */
function both(file: Uint8Array, name: string, files?: Map<string, Uint8Array>): { ts: unknown; rust: unknown } {
  const run = (f: () => unknown): unknown => {
    try {
      return { model: f() };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  return { ts: run(() => readLwoTs(file, name, files)), rust: run(() => wasm.strict(0, [file, name, files] as const) as MeshModel) };
}

let compared = 0;
let firstDiff = "";
function compare(file: Uint8Array, name: string, files?: Map<string, Uint8Array>): void {
  const { ts, rust } = both(file, name, files);
  compared++;
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${file.length} bytes, head ${JSON.stringify(new TextDecoder("latin1").decode(file.subarray(0, 96)))}\n     read.ts: ${JSON.stringify(ts).slice(0, 300)}\n     lwo.wasm: ${JSON.stringify(rust).slice(0, 300)}`;
}

// ---- byte builders (the lwo.check.ts shapes) ----------------------------------------------------------------------

const text = (s: string): number[] => [...new TextEncoder().encode(s)];
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const i16 = (n: number): number[] => u16(n & 0xffff);
const f32 = (x: number): number[] => {
  const dv = new DataView(new ArrayBuffer(4));
  dv.setFloat32(0, x);
  return [...new Uint8Array(dv.buffer)];
};
const vec = (p: readonly number[]): number[] => [...f32(p[0] ?? 0), ...f32(p[1] ?? 0), ...f32(p[2] ?? 0)];
const vx = (i: number): number[] => (i < 0xff00 ? u16(i) : [0xff, (i >> 16) & 255, (i >> 8) & 255, i & 255]);
const s0 = (s: string): number[] => {
  const b = [...text(s), 0];
  return b.length & 1 ? [...b, 0] : b;
};
const even = (b: number[]): number[] => (b.length & 1 ? [...b, 0] : b);
const chunk = (id: string, body: number[]): number[] => [...text(id), ...u32(body.length), ...even(body)];
const sub = (id: string, body: number[]): number[] => [...text(id), ...u16(body.length), ...even(body)];
const lwFile = (type: string, chunks: number[][]): Uint8Array => {
  const body = [...text(type), ...chunks.flat()];
  return new Uint8Array([...text("FORM"), ...u32(body.length), ...body]);
};

const TGA = new Uint8Array([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 0, 0, 0, 0]);
const NOT_A_PICTURE = new TextEncoder().encode("definitely not a picture");

const CUBE_PTS = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const CUBE_QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]];
const LAYER = (name: string): number[] => chunk("LAYR", [...u16(0), ...u16(0), ...vec([0, 0, 0]), ...s0(name)]);

const lwo2Cube = (type = "LWO2"): Uint8Array =>
  lwFile(type, [
    chunk("TAGS", s0("Grey")),
    LAYER("Cube"),
    chunk("PNTS", CUBE_PTS.flatMap((p) => vec(p))),
    chunk("POLS", [...text("FACE"), ...CUBE_QUADS.flatMap((q) => [...u16(4), ...q.flatMap((i) => vx(i))])]),
    chunk("PTAG", [...text("SURF"), ...CUBE_QUADS.flatMap((_, i) => [...vx(i), ...u16(0)])]),
    chunk("SURF", [...s0("Grey"), ...s0(""), ...sub("COLR", vec([0.5, 0.5, 0.5]))]),
  ]);

const lwobCube = lwFile("LWOB", [
  chunk("SRFS", s0("Grey")),
  chunk("PNTS", CUBE_PTS.flatMap((p) => vec(p))),
  chunk("POLS", CUBE_QUADS.flatMap((q) => [...u16(4), ...q.flatMap((i) => u16(i)), ...i16(1)])),
  chunk("SURF", [...s0("Grey"), ...sub("COLR", [255, 128, 0]), ...sub("TRAN", i16(64)), ...sub("TIMG", s0("wood.tga"))]),
]);

/** a textured triangle: UV by a map, a VMAD override on one corner, a clip whose picture is named by its STIL path */
const textured = (files: boolean | "sky" = true): Uint8Array =>
  lwFile("LWO2", [
    chunk("TAGS", s0("Pic")),
    LAYER("P"),
    chunk("PNTS", [...vec([0, 0, 0]), ...vec([1, 0, 0]), ...vec([0, 1, 0])]),
    chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)]),
    chunk("PTAG", [...text("SURF"), ...vx(0), ...u16(0)]),
    chunk("VMAP", [...text("TXUV"), ...u16(2), ...s0("UV"), ...vx(0), ...f32(0), ...f32(0), ...vx(1), ...f32(1), ...f32(0), ...vx(2), ...f32(0), ...f32(1)]),
    chunk("VMAD", [...text("TXUV"), ...u16(2), ...s0("UV"), ...vx(2), ...vx(0), ...f32(0.5), ...f32(0.5)]),
    chunk("CLIP", [...u16(0), ...u16(1), ...sub("STIL", s0(files === "sky" ? "sky.jpg" : "textures/wood.tga"))]),
    chunk("SURF", [
      ...s0("Pic"),
      ...s0(""),
      ...sub("COLR", vec([1, 1, 1])),
      ...sub("BLOK", [...sub("IMAP", [...s0("1"), ...sub("CHAN", text("COLR"))]), ...sub("IMAG", vx(1)), ...sub("PROJ", u16(5)), ...sub("VMAP", s0("UV"))]),
    ]),
  ]);
const TEXTURED_FILES = new Map([["WOOD.TGA", TGA]]);

const PSEUDO_ROUNDS = Number(process.env.LWO_WASM_ROUNDS ?? 1);

// ---- the check's own files --------------------------------------------------------------------------------------

const FIXED: { bytes: Uint8Array; files?: Map<string, Uint8Array> }[] = [
  { bytes: lwo2Cube() },
  { bytes: lwo2Cube("LWO3") },
  { bytes: lwobCube },
  { bytes: textured(), files: TEXTURED_FILES },
  { bytes: textured(), files: new Map([["WOOD.TGA", TGA], ["sky.jpg", NOT_A_PICTURE]]) },
  { bytes: textured(), files: new Map() },
  { bytes: textured("sky"), files: new Map([["sky.jpg", NOT_A_PICTURE]]) },
  // a 4-byte VX index (0xff prefix) that is past the points: a bad index, skipped
  { bytes: lwFile("LWO2", [LAYER("L"), chunk("PNTS", [...vec([0, 0, 0]), ...vec([1, 0, 0]), ...vec([0, 1, 0])]), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(0xff01)])]) },
  // a concave L-shaped face, earcut in its plane
  { bytes: lwFile("LWO2", [LAYER("L"), chunk("PNTS", [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]].flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(6), ...[0, 1, 2, 3, 4, 5].flatMap((k) => vx(k))])]) },
  // a LWOB detail polygon (a negative surface index), with a subpatch and curves counted
  { bytes: lwFile("LWOB", [chunk("SRFS", s0("A")), chunk("PNTS", [...vec([0, 0, 0]), ...vec([1, 0, 0]), ...vec([0, 1, 0])]), chunk("POLS", [...u16(3), ...u16(0), ...u16(1), ...u16(2), ...i16(-1)]), chunk("CRVS", []), chunk("PCHS", []), chunk("SURF", [...s0("A")])]) },
  // patches, subdivision, curves, bones and metaballs in one LWO2 layer
  { bytes: lwFile("LWO2", [LAYER("M"), chunk("PNTS", CUBE_PTS.flatMap((p) => vec(p))), chunk("POLS", [...text("PTCH"), ...u16(4), ...vx(0), ...vx(1), ...vx(2), ...vx(3), ...u16(4), ...vx(4), ...vx(5), ...vx(6), ...vx(7)]), chunk("NODS", [...text("x")]), chunk("BBOX", vec([0, 0, 0]))]) },
  // layers: named, unnamed, and points before any LAYR (an implicit layer 0)
  { bytes: lwFile("LWO2", [chunk("PNTS", CUBE_PTS.slice(0, 3).flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)]), chunk("LAYR", [...u16(7), ...u16(0), ...vec([0, 0, 0]), ...s0("")]), chunk("PNTS", CUBE_PTS.slice(0, 3).flatMap((p) => vec(p))), chunk("POLS", [...text("FACE"), ...u16(3), ...vx(0), ...vx(1), ...vx(2)])]) },
  // cut chunks: a surface that ends inside its colour, and a point list that ends mid-point
  { bytes: lwFile("LWO2", [LAYER("C"), chunk("PNTS", [...vec([0, 0, 0]), ...vec([1, 0, 0]), 1, 2, 3]), chunk("SURF", [...s0("S"), ...s0(""), ...sub("COLR", [0, 0, 0])])]) },
  { bytes: new Uint8Array([...text("FORM"), ...u32(4), ...text("LWOB")]) },
  { bytes: new Uint8Array([...text("FORM"), ...u32(4), ...text("LWXX")]) },
  { bytes: new TextEncoder().encode("not an object file, certainly") },
  { bytes: new Uint8Array(0) },
];
FIXED.forEach((f, i) => compare(f.bytes, `fixed ${i}`, f.files));
check(!firstDiff, `the check's own files read the same (${FIXED.length})${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up files ------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const coord = (): number => rand() * 4 - 2;
const TAG_NAMES = ["Grey", "Pic", "", "Red", "a b"];
const PICTURES = ["wood.tga", "WOOD.TGA", "sub/wood.tga", "x.png", "y.jpg", "ghost.tga"];
const POLY_TYPES = ["FACE", "FACE", "FACE", "PTCH", "SUBD", "CURV", "BONE", "MBAL", "FACE"];

function madeUpLwo(): { bytes: Uint8Array; files?: Map<string, Uint8Array> } {
  const chunks: number[][] = [];
  const np = int(12);
  const points = Array.from({ length: np }, () => [coord(), coord(), coord()]);
  const count = (n: number) => int(n);
  let type = "LWO2";
  if (rand() < 0.3) {
    type = "LWOB";
    const tags = Array.from({ length: 1 + count(3) }, () => pick(TAG_NAMES));
    chunks.push(chunk("SRFS", tags.flatMap((t) => s0(t))));
    chunks.push(chunk("PNTS", points.flatMap((p) => vec(p))));
    const polys: number[] = [];
    for (let k = count(6); k > 0; k--) {
      const n = count(5);
      polys.push(...u16(n));
      for (let j = 0; j < n; j++) polys.push(...u16(rand() < 0.1 ? int(20) : int(Math.max(1, np))));
      polys.push(...i16(int(5) - 1));
    }
    chunks.push(chunk("POLS", polys));
    for (const t of tags) {
      const body = [...s0(t)];
      if (rand() < 0.8) body.push(...sub("COLR", [int(256), int(256), int(256)]));
      if (rand() < 0.5) body.push(...sub("TRAN", i16(int(300) - 20)));
      if (rand() < 0.5) body.push(...sub("TIMG", s0(pick(PICTURES))));
      chunks.push(chunk("SURF", body));
    }
    if (rand() < 0.3) chunks.push(chunk("CRVS", [0, 0]));
  } else {
    type = pick(["LWO2", "LWO2", "LWO3"]);
    if (rand() < 0.7) chunks.push(chunk("TAGS", [...s0(pick(TAG_NAMES)), ...s0(pick(TAG_NAMES))]));
    for (let k = count(3); k > 0; k--) chunks.push(chunk("LAYR", [...u16(count(3)), ...u16(0), ...vec([0, 0, 0]), ...s0(pick(["", "A", "B c"]))]));
    chunks.push(chunk("PNTS", points.flatMap((p) => vec(p))));
    const polys: number[] = [...text(pick(["FACE", "FACE", "PTCH"]))];
    for (let k = count(6); k > 0; k--) {
      const n = count(5);
      polys.push(...u16(n | (rand() < 0.1 ? 0x400 : 0)));
      for (let j = 0; j < n; j++) polys.push(...(rand() < 0.05 ? vx(0xff00 + int(3)) : vx(rand() < 0.1 ? int(np + 3) : int(Math.max(1, np)))));
    }
    chunks.push(chunk("POLS", polys));
    if (rand() < 0.2) chunks.push(chunk("POLS", [...text(pick(POLY_TYPES)), ...u16(3), ...vx(0), ...vx(1), ...vx(2)]));
    chunks.push(chunk("PTAG", [...text("SURF"), ...Array.from({ length: count(4) }, () => [...vx(int(8)), ...u16(int(4))]).flat()]));
    if (rand() < 0.2) chunks.push(chunk("PTAG", [...text("PART"), ...vx(0), ...u16(1)]));
    for (const name of ["UV", "uv", "Tex"]) {
      if (rand() < 0.5) {
        const dim = rand() < 0.8 ? 2 : 3;
        chunks.push(chunk("VMAP", [...text("TXUV"), ...u16(dim), ...s0(name), ...Array.from({ length: count(5) }, () => [...vx(int(np + 2)), ...Array.from({ length: dim }, () => f32(coord())).flat()]).flat()]));
      }
      if (rand() < 0.4) chunks.push(chunk("VMAD", [...text("TXUV"), ...u16(2), ...s0(name), ...Array.from({ length: count(3) }, () => [...vx(int(np + 2)), ...vx(int(4)), ...f32(coord()), ...f32(coord())]).flat()]));
    }
    for (let k = count(3); k > 0; k--) chunks.push(chunk("CLIP", [...u16(0), ...u16(int(3)), ...sub("STIL", s0(pick(PICTURES))), ...sub("XXXX", [1])]));
    for (let k = count(3); k > 0; k--) {
      const blocks: number[] = [];
      if (rand() < 0.8) {
        blocks.push(...sub("IMAP", [...s0("1"), ...sub("CHAN", text(pick(["COLR", "COLR", "DIFF"])))]));
        blocks.push(...sub("IMAG", vx(int(3))));
        if (rand() < 0.8) blocks.push(...sub("PROJ", u16(rand() < 0.8 ? 5 : int(7))));
        if (rand() < 0.8) blocks.push(...sub("VMAP", s0(pick(["UV", "uv", "Tex", "Nope"]))));
      }
      const body = [...s0(pick(TAG_NAMES)), ...s0("")];
      if (rand() < 0.7) body.push(...sub("COLR", vec([rand(), rand(), rand()])));
      if (rand() < 0.5) body.push(...sub("TRAN", f32(rand())));
      if (blocks.length) body.push(...sub("BLOK", blocks));
      chunks.push(chunk("SURF", body));
    }
    if (rand() < 0.2) chunks.push(chunk("NODS", text("node")));
    if (rand() < 0.2) chunks.push(chunk("JUNK", [int(256), int(256), int(256)]));
  }
  let all = lwFile(type, chunks);
  const files = new Map<string, Uint8Array>();
  if (rand() < 0.5) files.set(pick(PICTURES), rand() < 0.5 ? TGA : NOT_A_PICTURE);
  // cut or changed now and then
  const r = rand();
  if (r < 0.1) all = all.subarray(0, int(all.length + 1));
  else if (r < 0.15 && all.length) {
    all = all.slice();
    all[int(all.length)] = int(256);
  }
  return { bytes: all, files: rand() < 0.6 ? files : undefined };
}

for (let k = 0; k < 2000 * PSEUDO_ROUNDS; k++) {
  const made = madeUpLwo();
  compare(made.bytes, pick(["model", "", "日本 part", "a b"]), made.files);
  const cut = made.bytes.subarray(0, int(made.bytes.length + 1));
  compare(cut, "cut", made.files);
}
check(!firstDiff, `${(2000 * PSEUDO_ROUNDS).toLocaleString("en")} made-up files, whole and cut, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples: each with the other files of its folder beside it --------------------------------------------------

const folder = process.env.LWO_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/lwo`;
if (existsSync(folder)) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.lwo$/i.test(n) ? [p] : [];
    });
  const files = walk(folder).sort();
  for (const f of files) {
    const dir = f.slice(0, f.lastIndexOf("/"));
    const siblings = new Map<string, Uint8Array>();
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (p !== f && statSync(p).isFile()) siblings.set(n, new Uint8Array(readFileSync(p)));
    }
    compare(new Uint8Array(readFileSync(f)), f.slice(folder.length + 1), siblings);
  }
  check(!firstDiff, `${files.length} samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
} else console.log("no LWO sample folder; samples not compared");

// ---- big, timed -------------------------------------------------------------------------------------------------

{
  const n = 200;
  const pts: number[][] = [];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) pts.push([x / n, y / n, Math.sin(x / 9) * Math.cos(y / 7)]);
  const quads: number[][] = [];
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      quads.push([a, a + 1, a + n + 2, a + n + 1]);
    }
  const big = lwFile("LWO2", [
    chunk("TAGS", s0("Pic")),
    LAYER("Grid"),
    chunk("PNTS", pts.flatMap((p) => vec(p))),
    chunk("POLS", [...text("FACE"), ...quads.flatMap((q) => [...u16(4), ...q.flatMap((i) => vx(i))])]),
    chunk("PTAG", [...text("SURF"), ...quads.flatMap((_, i) => [...vx(i), ...u16(0)])]),
    chunk("VMAP", [...text("TXUV"), ...u16(2), ...s0("UV"), ...pts.flatMap((p, i) => [...vx(i), ...f32(p[0]!), ...f32(p[1]!)])]),
    chunk("CLIP", [...u16(0), ...u16(1), ...sub("STIL", s0("wood.tga"))]),
    chunk("SURF", [...s0("Pic"), ...s0(""), ...sub("BLOK", [...sub("IMAP", [...s0("1"), ...sub("CHAN", text("COLR"))]), ...sub("IMAG", vx(1)), ...sub("PROJ", u16(5)), ...sub("VMAP", s0("UV"))])]),
  ]);
  const files = new Map([["wood.tga", TGA]]);
  let t = performance.now();
  const ts = readLwoTs(big, "grid.lwo", files);
  const tsMs = performance.now() - t;
  t = performance.now();
  const rust = wasm.strict(0, [big, "grid.lwo", files] as const) as MeshModel;
  const rustMs = performance.now() - t;
  check(differ(rust, ts) === "", `a textured LWO2 grid of ${quads.length.toLocaleString("en")} quads reads the same: TypeScript ${tsMs.toFixed(0)} ms, lwo.wasm ${rustMs.toFixed(0)} ms`);
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
check(wasm.call(0, [new Uint8Array(0), "", undefined]) === NO_WASM && differ(readLwo(FIXED[0]!.bytes, "cube.lwo"), readLwoTs(FIXED[0]!.bytes, "cube.lwo")) === "", "with no module, readLwo is read.ts's");
await wasm.use(bytes);
check(differ(readLwo(FIXED[3]!.bytes, "t.lwo", FIXED[3]!.files), readLwoTs(FIXED[3]!.bytes, "t.lwo", FIXED[3]!.files)) === "", "with the module handed over, readLwo is lwo.wasm's and the same");
console.log(`\n${compared.toLocaleString("en")} files compared`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
