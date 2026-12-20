// Checks obj.wasm (the Rust in ../rust) against read.ts, curves.ts and surfaces.ts: the same model, or the same error,
// to the bit. Run from web/:
//   npx tsx packages/obj/src/objWasm.check.ts </dev/null
// On the OBJ, MTL and zip texts made up here (every statement the reader handles, bad and missing words, numbers of
// every shape, continuation lines, comments, line ends, UTF-16, material libraries with their options, textures
// present, absent, a TGA and a broken image, trims and holes, curves and surfaces), then the same texts cut short and
// with lines dropped or digits changed, on the OBJ_SAMPLES folder (default: ~/Desktop/openvwx-scratch/version-samples/obj,
// each .obj read with its folder's other files, as obj.check.ts reads it), and on a big mesh and a big trimmed surface,
// each timed alone. OBJ_WASM_ROUNDS sets how many made-up texts to make (default 1 round of 3000). `npx tsx
// scripts/rust.ts check` makes sure obj.wasm was built from the Rust as it is.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, decodeText, HandedToTypeScript } from "@rodeo.build/format";
import { parseObj as parseObjTs, parseObjZip as parseObjZipTs, readObj as readObjTs } from "./read.ts";
import { parseObj, parseObjZip, readObj } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../obj.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `obj.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const enc = new TextEncoder();
let compared = 0;
let handed = 0;
let firstDiff = "";
let progress = "";

/** The result of running a function: its value, its error message, or a trap (a failure). */
type Run = { value: unknown } | { error: string } | { trap: string };
function run(f: () => unknown): Run {
  try {
    return { value: f() };
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
    return { error: (e as Error).message };
  }
}

/** Compares the TypeScript's result on a call with the Rust's (op on the same input), to the bit. */
function compare(label: string, op: number, input: unknown[], tsRun: () => unknown): void {
  const ts = run(tsRun);
  let rust: Run;
  try {
    rust = run(() => wasm.strict(op, input));
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      handed++;
      return;
    }
    throw e;
  }
  compared++;
  let d = "";
  if ("trap" in rust) d = `the module trapped: ${rust.trap}`;
  else if ("trap" in ts) d = `the TypeScript trapped: ${ts.trap}`;
  else if ("error" in ts || "error" in rust) {
    if (!("error" in ts && "error" in rust && ts.error === rust.error)) d = `error: ts ${"error" in ts ? ts.error : "ok"} / rust ${"error" in rust ? rust.error : "ok"}`;
  } else d = differ(rust.value, ts.value) || "";
  if (d && !firstDiff) firstDiff = `${label}: ${d}`;
}

/** Compares a file's model read by parseObj/readObj (text, files, name) on both sides. */
function compareText(label: string, text: string, files: Map<string, Uint8Array> | undefined, name: string | undefined): void {
  compare(`${label} parseObj`, 0, [text, files, name], () => parseObjTs(text, files, name));
  compare(`${label} readObj`, 1, [text, files, name], () => readObjTs(text, files, name));
}

// ---- the check's own texts ----------------------------------------------------------------------------------------

/** A 1x1 PNG, enough for the reader to see its type from its first bytes. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64"));

/** A 2 by 2 uncompressed 24-bit TGA: a picture that pictureOf decodes (it is named .tga). */
const TGA = Uint8Array.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 2, 0, 24, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);

/** A stored zip of the named files. */
function zip(files: Record<string, Uint8Array>): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  const u16 = (v: number): number[] => [v & 255, (v >> 8) & 255];
  const u32 = (v: number): number[] => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  for (const name of Object.keys(files)) {
    const nameBytes = enc.encode(name);
    const data = files[name]!;
    const local = new Uint8Array([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0)]);
    chunks.push(local, nameBytes, data);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(at)]), nameBytes);
    at += local.length + nameBytes.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(Object.keys(files).length), ...u16(Object.keys(files).length), ...u32(cdSize), ...u32(at), ...u16(0)]);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

const CUBE = "v -1 -1 1\nv 1 -1 1\nv 1 1 1\nv -1 1 1\nv -1 -1 -1\nv 1 -1 -1\nv 1 1 -1\nv -1 1 -1\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n";

const OWN: { text: string; files?: Map<string, Uint8Array>; name?: string }[] = [
  { text: CUBE },
  { text: "mtllib c.mtl\nusemtl red\n" + CUBE, files: new Map([["c.mtl", enc.encode("newmtl red\nKd 1 0 0\nd 0.5\n")]]) },
  { text: "mtllib c.mtl\nusemtl red\n" + CUBE, files: new Map([["c.mtl", enc.encode("newmtl red\nKd 1 0 0\nTr 0.25\n")]]) },
  { text: "mtllib c.mtl\nusemtl tex\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n" + CUBE.replace(/f (\d) (\d) (\d) (\d)/g, "f $1/1 $2/2 $3/3 $4/4"), files: new Map([["c.mtl", enc.encode("newmtl tex\nKd 1 1 1\nmap_Kd tex.png\n")], ["tex.png", PNG]]) },
  { text: "mtllib c.mtl\nusemtl tex\nvt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n" + CUBE.replace(/f (\d) (\d) (\d) (\d)/g, "f $1/1 $2/2 $3/3 $4/4"), files: new Map([["c.mtl", enc.encode("newmtl tex\nmap_Kd -s 2 2 1 -o 0.5 0.1 pic.tga\n")], ["pic.tga", TGA]]) },
  { text: "mtllib c.mtl\nusemtl tex\nvt 0 0\nf 1/1 2/1 3/1\n", files: new Map([["c.mtl", enc.encode("newmtl tex\nmap_Kd missing.png\n")]]) },
  { text: "mtllib c.mtl\nusemtl tex\nvt 0 0\nvt 1 1\nf 1/1 2/2 3/9\n", files: new Map([["c.mtl", enc.encode("newmtl tex\nmap_Kd bad.jpg\n")], ["bad.jpg", enc.encode("not a picture")]]) },
  { text: "mtllib gone.mtl\nusemtl nowhere\n" + CUBE },
  { text: CUBE, name: "cube" },
  { text: "o a\nf 1 2 3\ng b\nf 1 2 3\nusemtl m\nf -1 -2 -3\n" + "v 0 0 0\nv 1 0 0\nv 0 1 0\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nl 1 2 3\nl 1 2\np 1 2 3\np 4\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2\nf 1 2 3 4 5 6 7 8 9\nf x y z\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//9\nf 1/x/1 2 3\n" },
  { text: "v 1 2\nv 0 0 0 0.5 0.5 0.5\nv 1 0 0 255 0 0\nv 0 1 0 1 1 0\nf 1 2 3\nf 2 3 4\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 1 300 200 100\nf 1 2 3\nf 2 3 4\n" },
  { text: "v 0 0 0 # comment with # more\nv 1 0 0\nv 0 1 0\nf 1 2 3 # done\n" },
  { text: "v 0 0 0\r\nv 1 0 0\rv 0 1 0\n\nf 1 2 3\r\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 \\\n2 3\n" },
  { text: "v 0 0 0 # not a comment\nv 1 0 0\nv 0 1 0\nf 1 2 3\n" },
  { text: "newmtl a\nKd 2 -1 0.5\nd 3\nd -halo 0.25\nTr 0.5\nKe 1 0 0\nPr 0.5\nbump b.png\nmap_Ks s.png\n", files: undefined },
  { text: "mtllib m.mtl\nusemtl a b\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", files: new Map([["m.mtl", enc.encode("newmtl a b\nKd 0 0 1\nKe 0 0 0\n")]]) },
  { text: "mtllib m.mtl\nusemtl constructor\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n", files: new Map([["m.mtl", enc.encode("newmtl constructor\nconstructor x\n__proto__ y\ntoString 3\nKd 1 1 1\n")]]) },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bspline\ndeg 3\nparm u 0 0 0 0 1 1 1 1\nvp 0 0\nvp 1 0\nvp 1 1\nvp 0 1\ncurv 0 1 1 2 3 4\ncurv2 1 2 3 4\nsurf 0 1 0 1 1 2 3 4 5 6 7 8\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1\ncurv 0 1 1 2\nparm u 0 1 2\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1\nsurf 0 1 0 1 1 2 3 4\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bspline\ndeg 1 1\nparm u 0 0 1 1\nparm v 0 0 1 1\nsurf 0 1 0 1 1 2 3 4\ntrim 0 1 1 0 1 1 0 1 2 1 0 3\nhole 0 1 1\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bspline\ndeg 1 1\nparm u 0 0 1 1\nparm v 0 0 1 1\nsurf 0 1 0 1 1 2 3 4\nhole 0 1 1 0\nend\n" },
  { text: "vp 0 0\nvp 1 0\nvp 1 1\nvp 0 1\ncstype bezier\ndeg 1\ncurv2 1 2\ncurv2 3 4 -1\nparm u 0 1\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\ncstype rational\ndeg 1\ncurv 0 1 1 2\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bspline\ndeg 1000000000\nsurf 0 1 0 1 1 2 3 4\nend\n" },
  { text: "v 0 0 0\nv 1 0 0\nv 0 1 0\nv 1 1 0\ncstype bezier\ndeg 1e9\nsurf 0 1 0 1 1 2 3 4\ntrim 0 1 1\nend\n" },
  { text: "usemtl a\nf 1 2 3\n" },
  { text: "" },
  { text: "# nothing here\n" },
];

const ownFiles = [...OWN];
for (const [i, t] of ownFiles.entries()) compareText(`own ${i}`, t.text, t.files, t.name);
check(!firstDiff, `the check's own ${ownFiles.length} texts read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the zips: an OBJ with its library and picture, two OBJs, a directory entry, a broken one
const ZIPS: Uint8Array[] = [
  zip({ "m/cube.obj": enc.encode(CUBE + "usemtl tex\nvt 0 0\n"), "m/cube.mtl": enc.encode("newmtl tex\nmap_Kd t.png\nKd 0.2 0.4 0.6\n"), "m/t.png": PNG }),
  zip({ "a.obj": enc.encode(CUBE), "b.obj": enc.encode("v 0 0 0\n"), "c.mtl": enc.encode("newmtl x\n") }),
  zip({ "dir/": new Uint8Array(0), "dir/only.obj": enc.encode(CUBE.replace(/^/, "mtllib lib.mtl\n")), "lib.mtl": enc.encode("newmtl q\nKd 1 0 0\n") }),
  zip({ "readme.txt": enc.encode("no models here") }),
  enc.encode("PK not really a zip"),
];
for (const [i, z] of ZIPS.entries()) {
  compare(`zip ${i}`, 2, [z], () => parseObjZipTs(z));
}
check(!firstDiff, `${ZIPS.length} zips read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- made-up texts ------------------------------------------------------------------------------------------------

let seed = 1208;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T,>(a: readonly T[]): T => a[int(a.length)]!;

const NUMS = ["0", "1", "-1", "2", "3", "4", "5", "-2", "0.5", "1e3", "-0", "1.5", "abc", "", "NaN", "Infinity", "1e999", "+2", "007", "2/3", "9999999999999999999999", "-.5", "1.", ".25e-2", "x1", "1e+2", "0x10"];
const num = (): string => (rand() < 0.6 ? String(int(9) - 2) : rand() < 0.5 ? (rand() * 4 - 2).toFixed(int(4)) : pick(NUMS));
const idx = (n: number): string => (rand() < 0.85 ? String(1 + int(Math.max(1, n))) : pick(["-1", String(n + 1), "0", "-", "1.5", "a", "-" + String(1 + int(4))]));
const ref = (n: number): string => pick([idx(n), `${idx(n)}/${idx(n)}`, `${idx(n)}//${idx(n)}`, `${idx(n)}/${idx(n)}/${idx(n)}`, `${idx(n)}/`, `/${idx(n)}`]);
const sep = (): string => pick([" ", " ", "  ", "\t"]);

const KEYWORDS_OBJ = ["v", "v", "v", "vt", "vt", "vn", "f", "f", "f", "l", "p", "o", "g", "usemtl", "usemtl", "mtllib", "cstype", "deg", "parm", "vp", "curv2", "curv", "surf", "trim", "hole", "end", "s", "constructor", "__proto__", "f"];
const MTL_HEADS = ["Kd", "Kd", "d", "Tr", "map_Kd", "map_Kd", "Ke", "Pr", "Pm", "bump", "norm", "disp", "refl", "decal", "map_Bump", "aniso", "Ka", "Ks", "Ns", "illum", "constructor", "__proto__", "toString", "hasOwnProperty", "map_Ks"];
const IMAGES = ["tex.png", "tex.tga", "t.jpg", "missing.png", "bad.jpg", "a b.png", "TEX.PNG", "x.tga", "dir/tex.tga", "pic"];
const OPTIONS = ["-s 2 2 1", "-o 0.5 0.1", "-t 1 2 3", "-blendu on", "-bm 0.5", "-mm 1 2", "-clamp on", "-colorspace sRGB", "-s 1e999 1", "-o -1", "-type sphere", "-texres 512", "-imfchan r", "-halo"];

function objText(): string {
  const n = 3 + int(14);
  const lines: string[] = [];
  if (rand() < 0.3) lines.push("mtllib " + pick(["m.mtl", "M.MTL", "x.mtl", "a b.mtl", "gone.mtl", "m.mtl m2.mtl", "m\\ x.mtl"]));
  if (rand() < 0.2) lines.push("mtllib m.mtl");
  for (let i = 0; i < n; i++) {
    const kw = pick(KEYWORDS_OBJ);
    const k = int(8);
    const words: string[] = [];
    for (let j = 0; j < k; j++) words.push(rand() < 0.5 ? num() : rand() < 0.5 ? ref(n) : pick(["tex", "red", "a b", "", "u", "v", "1", "m", "off"]));
    switch (kw) {
      case "v":
        lines.push(["v", ...Array.from({ length: 3 + int(4) }, () => num())].join(sep()));
        break;
      case "vt":
        lines.push(["vt", ...Array.from({ length: int(3) }, () => num())].join(sep()));
        break;
      case "vn":
        lines.push(["vn", ...Array.from({ length: int(4) }, () => num())].join(sep()));
        break;
      case "f":
        lines.push(["f", ...Array.from({ length: int(6) }, () => ref(n + 2))].join(sep()));
        break;
      case "l":
      case "p":
        lines.push([kw, ...Array.from({ length: int(4) }, () => ref(n))].join(sep()));
        break;
      case "usemtl":
        lines.push("usemtl " + pick(["tex", "red", "a b", "", "constructor", "missing"]));
        break;
      case "o":
      case "g":
        lines.push(`${kw} ${pick(["a", "b c", "", "constructor"])}`);
        break;
      case "mtllib":
        lines.push("mtllib " + pick(["m.mtl", "x.mtl", "m.mtl x.mtl", "y\\ z.mtl"]));
        break;
      case "cstype":
        lines.push("cstype " + pick(["bspline", "bezier", "bspline", "rational", "", "bmatrix"]));
        break;
      case "deg":
        lines.push("deg " + num() + (rand() < 0.5 ? " " + num() : ""));
        break;
      case "parm":
        lines.push(`parm ${pick(["u", "v", "w"])} ${Array.from({ length: int(7) }, () => num()).join(" ")}`);
        break;
      case "vp":
        lines.push(["vp", ...Array.from({ length: int(4) }, () => num())].join(" "));
        break;
      case "curv2":
        lines.push(["curv2", ...Array.from({ length: int(5) }, () => ref(n))].join(" "));
        break;
      case "curv":
        lines.push(["curv", num(), num(), ...Array.from({ length: int(6) }, () => ref(n))].join(" "));
        break;
      case "surf":
        lines.push(["surf", num(), num(), num(), num(), ...Array.from({ length: int(9) }, () => ref(n))].join(" "));
        break;
      case "trim":
      case "hole":
        lines.push([kw, ...Array.from({ length: int(10) }, () => (rand() < 0.5 ? num() : pick(["1", "-1", "2", "-2", "0", "3"])))].join(" "));
        break;
      case "end":
        lines.push("end");
        break;
      default:
        lines.push(`${kw}${words.length ? " " + words.join(" ") : ""}`);
    }
    if (rand() < 0.05) lines.push("# comment " + pick(["#", "é", " x"]));
    if (rand() < 0.04) lines.push("");
    if (rand() < 0.03) lines[lines.length - 1] = lines[lines.length - 1] + " \\";
  }
  const br = pick(["\n", "\n", "\r\n", "\r"]);
  return lines.join(br) + (rand() < 0.7 ? br : "");
}

function mtlText(): string {
  const lines: string[] = [];
  const n = 1 + int(4);
  for (let m = 0; m < n; m++) {
    lines.push("newmtl " + pick(["tex", "red", "a b", "", "constructor", "m", "tex"]));
    const k = int(9);
    for (let j = 0; j < k; j++) {
      const head = pick(MTL_HEADS);
      if (head === "map_Kd" || head === "map_Bump" || head === "map_Ks") lines.push(`${head} ${rand() < 0.5 ? pick(OPTIONS) + " " : ""}${pick(IMAGES)}`);
      else if (head === "Kd") lines.push(`Kd ${num()} ${num()} ${num()}`);
      else if (head === "d" || head === "Tr") lines.push(`${head} ${pick(["0.5", "2", "-1", "0.25 -halo 0.7", "abc", "1e-3"])}`);
      else if (head === "Ke") lines.push(`Ke ${pick(["0 0 0", "1 0 0", "-1 2 3", "0.2"])}`);
      else lines.push(`${head} ${num()}`);
      if (rand() < 0.1) lines.push("# note");
    }
  }
  return lines.join(pick(["\n", "\r\n"])) + "\n";
}

function picturesFor(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const r = rand();
  if (r < 0.6) files.set("tex.png", PNG);
  if (r < 0.4) files.set("tex.tga", TGA);
  if (r < 0.2) files.set("t.jpg", enc.encode("junk"));
  if (rand() < 0.2) files.set("a b.png", PNG);
  if (rand() < 0.2) files.set("x.tga", TGA.slice(0, 10));
  return files;
}

/** A bezier surface of 16 random points, cut by a closed bezier trim loop (curv2 1 with four vp) and some holes, most of
 * the time well formed, so the cut and its clipping run; a reference out of range now and then. */
function trimmedSurface(): string {
  const rows: string[] = [];
  const coord = (): string => (rand() < 0.5 ? String(int(5) - 2) : (rand() * 4 - 2).toFixed(2));
  for (let v = 0; v < 16; v++) rows.push(`v ${coord()} ${coord()} ${coord()}`);
  rows.push("vp 0 0", "vp 1 0", "vp 1 1", "vp 0 0", "vp 0.25 0.25", "vp 0.5 0.25", "vp 0.5 0.5", "vp 0.25 0.5");
  rows.push("cstype bezier", "deg 3 3", "curv2 1 2 3 4");
  if (rand() < 0.5) rows.push("curv2 5 6 7 8");
  rows.push("trim 0 1 1");
  if (rand() < 0.4) rows.push("hole 0 1 2");
  if (rand() < 0.1) rows.push("trim 0 1 1 0 1 2");
  const refs = Array.from({ length: 16 }, (_, i) => String(i + 1));
  if (rand() < 0.1) refs[int(16)] = pick(["-1", "17", "x"]);
  rows.push(`surf ${pick(["0 1 0 1", "0 1 0 1", "0 2 0 1", "0 1 0 1"])} ${refs.join(" ")}`);
  rows.push("end");
  return rows.join("\n");
}

function madeUp(): { text: string; files: Map<string, Uint8Array>; name: string | undefined } {
  const files = picturesFor();
  let text: string;
  const kind = rand();
  if (kind < 0.6) text = objText();
  else if (kind < 0.8) {
    // a face-heavy mesh with materials, textures and sometimes trims
    const rows: string[] = [];
    const nv = 3 + int(12);
    rows.push("mtllib m.mtl");
    for (let v = 0; v < nv; v++) rows.push(`v ${num()} ${num()} ${num()}`, `vt ${num()} ${num()}`);
    for (let f = 0; f < 6; f++) rows.push(`usemtl ${pick(["tex", "red", "m"])}`, `f ${ref(nv)} ${ref(nv)} ${ref(nv)}`, `f ${ref(nv)} ${ref(nv)} ${ref(nv)} ${ref(nv)}`);
    text = rows.join("\n");
    files.set("m.mtl", enc.encode(mtlText()));
  } else if (kind < 0.9) text = trimmedSurface();
  else text = objText() + "\n" + objText();
  if (rand() < 0.5) files.set("m.mtl", enc.encode(mtlText()));
  const r = rand();
  if (r < 0.1) text = text.slice(0, int(text.length + 1));
  else if (r < 0.15) {
    const all = text.split("\n");
    if (all.length > 1) all.splice(int(all.length), 1);
    text = all.join("\n");
  } else if (r < 0.2) text = text.replace(/\d/, pick(["", "x", "9", "-", "."]));
  const name = pick(["model", "", "m", undefined]) as string | undefined;
  return { text, files, name };
}

const rounds = Number(process.env.OBJ_WASM_ROUNDS ?? 1);
const made = 3000 * rounds;
for (let k = 0; k < made; k++) {
  const { text, files, name } = madeUp();
  // the Rust reads the same text as the TypeScript: a text in UTF-16 comes in as the decoded string, as the reader is given
  const useFiles = rand() < 0.8 ? files : undefined;
  compareText(`made-up ${k}`, text, useFiles, name);
  if (k % 500 === 499) progress = `${k + 1} made-up`;
}
check(!firstDiff, `${made.toLocaleString("en")} made-up texts (whole, cut and changed) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// the same made-up texts as a zip, and as UTF-8 bytes read through the byte path (parseObj's read in index.ts)
for (let k = 0; k < 150 * rounds; k++) {
  const { text, files } = madeUp();
  const z = zip({ "w/model.obj": enc.encode(text), "w/m.mtl": enc.encode(mtlText()), "w/tex.png": PNG, ...(files.has("tex.tga") ? { "w/tex.tga": TGA } : {}) });
  compare(`zip made-up ${k}`, 2, [z], () => parseObjZipTs(z));
}
check(!firstDiff, `150 made-up zips read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- the public samples -------------------------------------------------------------------------------------------

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const samples = process.env.OBJ_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/obj`;
let sampleCount = 0;
if (existsSync(samples)) {
  const all = walk(samples, []);
  const dirFiles = new Map<string, Map<string, Uint8Array>>();
  for (const p of all.filter((q) => /\.(obj|zip)$/i.test(q))) {
    sampleCount++;
    if (/\.zip$/i.test(p)) {
      const z = new Uint8Array(readFileSync(p));
      compare(p, 2, [z], () => parseObjZipTs(z));
      continue;
    }
    const dir = p.slice(0, p.lastIndexOf("/"));
    let files = dirFiles.get(dir);
    if (!files) {
      files = new Map<string, Uint8Array>();
      for (const q of all) if (q.startsWith(dir + "/")) files.set(q.split("/").pop() ?? q, new Uint8Array(readFileSync(q)));
      dirFiles.set(dir, files);
    }
    const name = (p.split("/").pop() ?? p).replace(/\.obj$/i, "");
    const text = decodeText(new Uint8Array(readFileSync(p)));
    compare(`${p} readObj`, 1, [text, files, name], () => readObjTs(text, files, name));
    compare(`${p} parseObj`, 0, [text, files, name], () => parseObjTs(text, files, name));
  }
  check(!firstDiff, `${sampleCount} public samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no OBJ sample folder; samples not compared");

// ---- big, timed, each alone ---------------------------------------------------------------------------------------

function timed(label: string, text: string, files: Map<string, Uint8Array> | undefined, name: string): void {
  let t = performance.now();
  const ts = parseObjTs(text, files, name);
  const tsMs = performance.now() - t;
  const tsOut = ts;
  // the TypeScript's model is kept only for the comparison; the module reads the same text alone afterwards
  t = performance.now();
  const rust = wasm.strict(0, [text, files, name]);
  const rustMs = performance.now() - t;
  const d = differ(rust, tsOut) || "";
  check(d === "", `${label}: TypeScript ${tsMs.toFixed(0)} ms, obj.wasm ${rustMs.toFixed(0)} ms${d ? ` (${d})` : ""}`);
}

{
  // a 200 by 200 mesh of two triangles a cell, with a texture, as the editor's big imports are
  const n = 200;
  const rows: string[] = ["mtllib big.mtl", "usemtl tex"];
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) rows.push(`v ${x / n} ${y / n} ${Math.sin(x / 9) * Math.cos(y / 7)}`);
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) rows.push(`vt ${x / n} ${y / n}`);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x + 1;
      rows.push(`f ${a}/${a} ${a + 1}/${a + 1} ${a + n + 2}/${a + n + 2}`, `f ${a}/${a} ${a + n + 2}/${a + n + 2} ${a + n + 1}/${a + n + 1}`);
    }
  const files = new Map<string, Uint8Array>([
    ["big.mtl", enc.encode("newmtl tex\nKd 0.5 0.5 0.5\nmap_Kd tex.png\n")],
    ["tex.png", PNG],
  ]);
  timed(`a mesh of ${(2 * n * n).toLocaleString("en")} textured faces`, rows.join("\n"), files, "big");
}
{
  // a big trimmed bspline surface: 40 by 40 control points, a trim loop and a hole
  const n = 40;
  const rows: string[] = [];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) rows.push(`v ${x} ${y} ${Math.sin(x / 5) * Math.cos(y / 4)}`);
  const knots = Array.from({ length: n + 4 }, (_, i) => (i < 3 ? 0 : i > n ? n - 3 : i - 3)).join(" ");
  rows.push("cstype bspline", "deg 3 3", `parm u ${knots}`, `parm v ${knots}`);
  rows.push(`surf 0 ${n - 3} 0 ${n - 3} ${Array.from({ length: n * n }, (_, i) => i + 1).join(" ")}`);
  rows.push("vp 0 0", "vp 1 0", "vp 1 1", "vp 0 1", "vp 0.25 0.25", "vp 0.75 0.25", "vp 0.75 0.75", "vp 0.25 0.75");
  rows.push("cstype bspline", "deg 1", "parm u 0 0 1 1", "curv2 1 2 3 4 1", "curv2 5 6 7 8 1", "end");
  rows.push("trim 0 1 1 0 1 1 0 1 2 1 0 3", "hole 0 1 1 1 0 2", "end");
  timed("a trimmed 40 by 40 surface", rows.join("\n"), undefined, "surface");
}

// ---- routing ------------------------------------------------------------------------------------------------------

await wasm.use(null);
const sample = OWN[0]!.text;
const routedOk =
  !wasm.inUse() &&
  !differ(parseObj(sample), parseObjTs(sample)) &&
  !differ(readObj(sample).file, readObjTs(sample).file) &&
  !differ(parseObjZip(ZIPS[0]!), parseObjZipTs(ZIPS[0]!));
check(routedOk, "with no module, parseObj, readObj and parseObjZip are read.ts's");

console.log(`\n${compared.toLocaleString("en")} comparisons; ${handed} handed to the TypeScript ${progress ? `(${progress})` : ""}`);
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
