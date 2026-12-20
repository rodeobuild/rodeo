// Checks usd.wasm's writer (rust/src/write.rs) against write.ts's TypeScript: the same usda parts, the same images, the same
// .usdz bytes, to the bit. Run from web/:
//   npx tsx packages/usd/src/usdWriteWasm.check.ts </dev/null
// Made-up drawings (seeded: layers and objects missing or named oddly, records of every value kind, textures with and
// without images, MIME types the scene cannot carry, degenerate and non-finite triangles, colours that are not hex,
// opacities out of range, uvs of the wrong length, names with quotes, backslashes, line breaks, unicode, a lone surrogate)
// go out in every option combination, by layer and by texture, combined and not, with and without records and textures.
// The public samples (USD_SAMPLES: default ~/Desktop/openvwx-scratch/version-samples/usd and .../usdz) are read and written
// the same way. The .usdz packager is compared on made-up files and the timing of the biggest drawing printed.
// USD_WRITE_ROUNDS sets how many made-up drawings (default 300).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { differ, NO_WASM, facesOf } from "@rodeo.build/format";
import type { LayerInfo, Mesh3D, ObjectInfo, ObjectRecord, ResourceInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { parseUsd } from "./index.ts";
import { usdScene, usdzPackage, type UsdOptions } from "./write.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

// the module, compiled once: switching it on and off is then instant
const mod = await WebAssembly.compile(readFileSync(new URL("../usd.wasm", import.meta.url)));
await wasm.use(mod);
check(wasm.inUse(), "usd.wasm starts");

// count the calls into the module, and those it hands to the TypeScript (a name with a lone surrogate cannot go in, so
// those calls fall back; a crate that fails for any other reason would show here too)
let calls = 0;
let handedAway = 0;
const call = wasm.call;
wasm.call = (op: number, input: unknown) => {
  // usdIdent (op 4) hands over the names with characters NFKD changes, which is not a lone-surrogate drawing: counted apart
  if (op !== 4) calls++;
  const r = call(op, input);
  if (r === NO_WASM && op !== 4) handedAway++;
  return r;
};

/** The same write with the module in use, then with the TypeScript alone. */
async function both<T>(f: () => T): Promise<[T, T]> {
  await wasm.use(mod);
  const a = f();
  await wasm.use(null);
  const b = f();
  await wasm.use(mod);
  return [a, b];
}

/** The parts of a scene, compared as data: the text in its pieces, the images, the count of textures left out. */
function sceneData(s: ReturnType<typeof usdScene>): unknown {
  return { parts: [...s.parts], text: s.text, files: s.files.map(([p, b]) => [p, b]), left: s.texturesLeftOut };
}

// ---- seeded made-up drawings

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type R = () => number;
const pick = <T,>(r: R, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const int = (r: R, n: number): number => Math.floor(r() * n);

const NAMES = [
  "Wall", "wall", "Wall", "", "  ", "3D box", "Ünïcödé", 'a"b', "back\\slash", "line\nbreak", "crlf\r\nx", "Materials",
  "Layer", "Object", "naïve ﬁ", "x".repeat(300), "tab\there", "emoji 🙂", "__", "-5", "0", "é", "Color_ff0000", "Rodeo",
  "lone\uD800surrogate",
];
/** drawings that name something with a lone surrogate, which the module cannot take (the TypeScript writes them) */
const lone = { count: 0 };
const COLORS = ["#ff8800", "#FFF", "#00ff00", "red", "", "#zz1234", "#12", "#ffffff80", "#1 2 3", "#00000000", "#ﬁ00ff", "#abcdef"];
const OPACITIES = [1, 0.5, 0, -1, 2, Number.NaN, 0.333, 0.999, 0.004, Number.POSITIVE_INFINITY, 0.5];
const COORDS = [0, 1000, -1000, 0.0000001, -0, 1234.5678, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 3.4e38, 1e-12, 500.25, 999.9999996];
const MIMES: (string | undefined)[] = ["image/png", "image/JPEG", "image/jpg", "image/gif", "", undefined, "constructor", "__proto__", "image/webp"];
const IMAGE_SIZES: (number | undefined)[] = [undefined, 0, 500, -5, Number.NaN, 2000.5, 1000];
const VALUES: unknown[] = [0, 1, -0, 1e21, 1e-7, 0.1 + 0.2, Number.NaN, Number.POSITIVE_INFINITY, true, false, 'q"uote', "multi\nline", "", 42.5, "long " + "é".repeat(40), 'q"'.repeat(20), "line\r\n".repeat(9), "金属・樹脂".repeat(3000), "x".repeat(23), "y".repeat(24)];

function coord(r: R): number {
  return r() < 0.7 ? pick(r, COORDS) : (r() - 0.5) * 4000;
}

/** A made-up drawing: its document (layers, objects, records, textures) and its meshes. */
function drawing(seed: number): { doc: VwxDocument; meshes: Mesh3D[] } {
  const r = rng(seed);
  const layers: LayerInfo[] = [];
  for (let i = 0; i < 1 + int(r, 4); i++) layers.push({ id: `L${i}`, name: pick(r, NAMES), kind: "layer" } as unknown as LayerInfo);
  const objects = new Map<string, ObjectInfo>();
  const records = new Map<string, ObjectRecord[]>();
  for (let i = 0; i < 1 + int(r, 6); i++) {
    const id = `O${i}-${seed}`;
    if (r() < 0.8) {
      objects.set(id, {
        id,
        typeName: pick(r, ["Wall", "Slab", "", "Door"]),
        className: pick(r, ["Class", "", 'C"x']),
        layerId: r() < 0.9 ? pick(r, layers).id : "Lmissing",
        name: pick(r, NAMES),
      } as unknown as ObjectInfo);
    }
    const recs: ObjectRecord[] = [];
    for (let k = 0; k < int(r, 4); k++) {
      const fields = [];
      for (let f = 0; f < int(r, 4); f++) fields.push({ name: pick(r, NAMES), kind: "number", value: pick(r, VALUES) });
      recs.push({ format: k, name: pick(r, NAMES), parametric: false, fields } as unknown as ObjectRecord);
    }
    records.set(id, recs);
  }
  const resources: ResourceInfo[] = [];
  for (let i = 0; i < int(r, 4); i++) {
    const image = r() < 0.7 ? new Uint8Array(Array.from({ length: int(r, 40) }, () => int(r, 256))) : undefined;
    resources.push({
      index: int(r, 3),
      kind: r() < 0.9 ? "texture" : "fill",
      name: pick(r, NAMES),
      folder: "",
      preview: null,
      previewMime: "",
      image,
      imageMime: pick(r, MIMES),
      imageSize: pick(r, IMAGE_SIZES),
    } as unknown as ResourceInfo);
  }
  const doc = {
    layers: () => layers,
    object: (id: string) => objects.get(id) ?? null,
    records: (id: string) => records.get(id) ?? [],
    resources: () => resources,
  } as unknown as VwxDocument;

  const meshes: Mesh3D[] = [];
  for (let i = 0; i < 1 + int(r, 10); i++) {
    const tris = int(r, 7);
    const len = r() < 0.05 ? 8 : tris * 9; // a short one is not a mesh the scene draws
    const t = new Float32Array(len);
    for (let k = 0; k < len; k++) t[k] = k >= 9 && r() < 0.3 ? t[k - 9] : coord(r);
    const uvs = r() < 0.4 ? new Float32Array(tris * 6 + (r() < 0.2 ? 2 : 0)).map(() => r()) : undefined;
    const texture = r() < 0.5 ? -1 : int(r, 4) - 1 + (r() < 0.2 ? 5 : 0);
    meshes.push({
      objectId: r() < 0.9 ? pick(r, [...objects.keys()]) : "Oz",
      layerId: r() < 0.9 ? pick(r, layers).id : "Lmissing",
      classIndex: 0,
      triangles: t,
      edges: new Float32Array(0),
      color: pick(r, COLORS),
      opacity: pick(r, OPACITIES),
      texture,
      uvs,
      textureClamp: r() < 0.4 ? { u: r() < 0.5, v: r() < 0.5 } : undefined,
    } as unknown as Mesh3D);
  }
  return { doc, meshes };
}

const OPTIONS: UsdOptions[] = [];
for (const organization of ["layer", "texture"] as const)
  for (const combine of [false, true])
    for (const records of [false, true])
      for (const textures of [false, true]) OPTIONS.push({ organization, combine, records, textures });

const rounds = Number(process.env.USD_WRITE_ROUNDS ?? 300);
let compared = 0;
let firstDiff = "";
function compare(where: string, a: unknown, b: unknown): void {
  compared++;
  const d = differ(a, b);
  if (d && !firstDiff) {
    // where the texts part: the first character they differ at, with its line
    const ta = (a as { text?: string }).text ?? "";
    const tb = (b as { text?: string }).text ?? "";
    let at = 0;
    while (at < ta.length && at < tb.length && ta[at] === tb[at]) at++;
    const line = (s: string) => s.slice(s.lastIndexOf("\n", at) + 1, s.indexOf("\n", at) < 0 ? undefined : s.indexOf("\n", at)).slice(0, 240);
    firstDiff = `${d}\n     in ${where}${ta !== tb ? `\n     at character ${at}: module ${line(ta)}\n                                 TypeScript ${line(tb)}` : ""}`;
  }
}

for (let seed = 1; seed <= rounds; seed++) {
  const { doc, meshes } = drawing(seed);
  // JSON.stringify writes a lone surrogate as an escape, so the escape finds the drawings that carry one
  const text = JSON.stringify({ layers: doc.layers(), resources: doc.resources(), objects: meshes.map((m) => [doc.object(m.objectId), doc.records(m.objectId)]) });
  if (/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f][0-9a-f]{2}/i.test(text)) lone.count++;
  for (const options of OPTIONS) {
    const [a, b] = await both(() => sceneData(usdScene(doc, meshes, options, `Drawing ${seed}`)));
    compare(`drawing ${seed} ${JSON.stringify(options)}`, a, b);
  }
}
check(compared > 0 && firstDiff === "", `${compared} made-up drawings in ${OPTIONS.length} option combinations: the module's scene is the TypeScript's`);
if (firstDiff) console.log(`     first difference: ${firstDiff}`);

// ---- the .usdz packager, on made-up files of every length, and where the padding falls

{
  const r = rng(99);
  let n = 0;
  for (let round = 0; round < 60; round++) {
    const files: [string, Uint8Array][] = [];
    for (let i = 0; i < int(r, 6); i++) {
      const data = new Uint8Array(int(r, 3) === 0 ? int(r, 300000) : int(r, 70));
      for (let k = 0; k < data.length; k++) data[k] = int(r, 256);
      files.push([pick(r, ["scene.usda", "textures/a.png", "ü.jpg", "x", "a/b/c.png", "n".repeat(int(r, 90))]) + (i > 0 ? `${i}` : ""), data]);
    }
    const [a, b] = await both(() => usdzPackage(files));
    n++;
    compare(`usdz ${round}`, a, b);
  }
  check(firstDiff === "" || !firstDiff.includes("usdz"), `${n} made-up .usdz packages: the module's bytes are the TypeScript's`);
}

// ---- the public samples, read and written

const SAMPLES = process.env.USD_SAMPLES
  ? process.env.USD_SAMPLES.split(":")
  : [join(homedir(), "Desktop/openvwx-scratch/version-samples/usd"), join(homedir(), "Desktop/openvwx-scratch/version-samples/usdz")];

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.usd[acz]?$/i.test(name) ? [p] : [];
  });
}

/** A drawing made of a reader's model: each part an object on a layer, its faces fanned into triangles, its textures as resources. */
function drawingOfModel(model: ReturnType<typeof parseUsd>): { doc: VwxDocument; meshes: Mesh3D[] } {
  const mm = model.frame?.mm ?? 1;
  const resources: ResourceInfo[] = (model.textures ?? []).map((t, index) => ({ index, kind: "texture", name: t.name, folder: "", preview: null, previewMime: "", image: t.image, imageMime: t.mime, imageSize: t.size }) as unknown as ResourceInfo);
  const objects = new Map<string, ObjectInfo>();
  const meshes: Mesh3D[] = [];
  model.parts.forEach((part, i) => {
    const flat: number[] = [];
    for (const face of facesOf(part)) {
      for (let j = 1; j + 1 < face.length / 3; j++) {
        for (const c of [0, j, j + 1]) flat.push(face[3 * c] * mm, face[3 * c + 1] * mm, face[3 * c + 2] * mm);
      }
    }
    if (flat.length < 9) return;
    const id = `P${i}`;
    objects.set(id, { id, typeName: "Part", className: "", layerId: `L${i % 3}`, name: part.name } as unknown as ObjectInfo);
    meshes.push({
      objectId: id,
      layerId: `L${i % 3}`,
      classIndex: 0,
      triangles: new Float32Array(flat),
      edges: new Float32Array(0),
      color: part.color ? `#${[part.color.r, part.color.g, part.color.b].map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("")}` : "#cccccc",
      opacity: part.opacity ?? 1,
      texture: part.texture ?? -1,
    } as unknown as Mesh3D);
  });
  const layers = [0, 1, 2].map((i) => ({ id: `L${i}`, name: `Layer ${i}`, kind: "layer" }) as unknown as LayerInfo);
  const doc = {
    layers: () => layers,
    object: (id: string) => objects.get(id) ?? null,
    records: () => [],
    resources: () => resources,
  } as unknown as VwxDocument;
  return { doc, meshes };
}

let sampleFiles = 0;
let skipped = 0;
for (const dir of SAMPLES) {
  for (const file of files(dir)) {
    let model: ReturnType<typeof parseUsd>;
    try {
      model = parseUsd(readFileSync(file));
    } catch {
      skipped++;
      continue;
    }
    sampleFiles++;
    const { doc, meshes } = drawingOfModel(model);
    for (const options of OPTIONS) {
      const [a, b] = await both(() => sceneData(usdScene(doc, meshes, options, "Sample")));
      compare(`${file} ${JSON.stringify(options)}`, a, b);
    }
  }
}
check(sampleFiles > 0 && !firstDiff.includes("version-samples"), `${sampleFiles} public samples written in every option combination (${skipped} the reader does not read): the same`);

// ---- timing: the biggest drawing, a million triangles in three objects on two layers, two materials and a texture

{
  const r = rng(7);
  const count = 1_000_000;
  const t = new Float32Array(count * 9);
  for (let i = 0; i < t.length; i++) t[i] = (r() - 0.5) * 20000;
  const meshes: Mesh3D[] = [];
  const per = Math.ceil(count / 3);
  for (let k = 0; k < 3; k++) {
    const slice = t.subarray(k * per * 9, Math.min(count, (k + 1) * per) * 9);
    meshes.push({ objectId: `B${k}`, layerId: `L${k % 2}`, classIndex: 0, triangles: slice, edges: new Float32Array(0), color: k === 0 ? "#ff8800" : "#3366cc", opacity: 1, texture: k === 2 ? 0 : -1 } as unknown as Mesh3D);
  }
  const resources = [{ index: 0, kind: "texture", name: "Brick", folder: "", preview: null, previewMime: "", image: new Uint8Array(64), imageMime: "image/png", imageSize: 2000 }] as unknown as ResourceInfo[];
  const doc = {
    layers: () => [{ id: "L0", name: "Ground" }, { id: "L1", name: "Walls" }],
    object: (id: string) => ({ id, typeName: "Wall", className: "C", layerId: id === "B1" ? "L1" : "L0", name: id }) as unknown as ObjectInfo,
    records: () => [],
    resources: () => resources,
  } as unknown as VwxDocument;
  const options: UsdOptions = { organization: "layer", combine: false, records: false, textures: true };
  const time = async (f: () => unknown): Promise<number> => {
    f();
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  await wasm.use(mod);
  const wasmMs = await time(() => usdScene(doc, meshes, options));
  await wasm.use(null);
  const tsMs = await time(() => usdScene(doc, meshes, options));
  await wasm.use(mod);
  console.log(`     a million triangles, by layer, warm: the module ${wasmMs.toFixed(0)} ms, TypeScript ${tsMs.toFixed(0)} ms`);
  // printed, not checked: a busy machine can turn one timing round either way
  console.log(`     ${wasmMs < tsMs ? "faster" : "NOT faster"} in the module on the million-triangle drawing`);
}

check(calls > 1000, `the module ran for ${calls} calls`);
check(handedAway > 0 && handedAway <= lone.count * OPTIONS.length, `the module handed back only drawings with a lone surrogate (${handedAway} calls; ${lone.count} drawings had one, in ${OPTIONS.length} options each)`);
console.log(failures === 0 ? "usd write check passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
