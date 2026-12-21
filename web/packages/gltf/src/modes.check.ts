// Checks the glTF reader's primitive modes 0 to 6 (points and lines as the file's own, triangle strips and fans),
// its vertex colours (COLOR_0, split per colour as the Blender reader does), the Object Info sets it gives each part
// ("glTF extras", "glTF material"), the samplers' wrap and the skins and animations it counts as left out. Run from web/:
//   npx tsx packages/gltf/src/modes.check.ts
//   GLTF_SAMPLES=/path/to/folder npx tsx packages/gltf/src/modes.check.ts   (also walks the Khronos sample files, one row each)
// Every case is built in code as a .gltf with its buffer as a data: URI, except where a sample folder is named.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MeshModel, MeshPart } from "@rodeo.build/format";
import { parseGltf } from "./read.ts";
import { faceCount } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;

/** Builds a .gltf: `json` with one buffer, its bytes given as a data: URI. Accessors and views are added by the caller. */
function gltfOf(json: Record<string, unknown>, bin: Uint8Array): Uint8Array {
  const uri = `data:application/octet-stream;base64,${Buffer.from(bin).toString("base64")}`;
  const doc = { asset: { version: "2.0" }, buffers: [{ byteLength: bin.byteLength, uri }], ...json };
  return new TextEncoder().encode(JSON.stringify(doc));
}

/** Packs typed arrays one after another, each 4-byte aligned, and returns the bytes with each part's offset. */
function pack(parts: ArrayBufferView[]): { bin: Uint8Array; offsets: number[] } {
  const offsets: number[] = [];
  let len = 0;
  for (const p of parts) {
    len = Math.ceil(len / 4) * 4;
    offsets.push(len);
    len += p.byteLength;
  }
  const bin = new Uint8Array(Math.ceil(len / 4) * 4);
  parts.forEach((p, i) => bin.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), offsets[i]));
  return { bin, offsets };
}

/** One mesh with one node. Its arrays are packed into one buffer: positions, then each index list, each colour set, the uvs. */
function oneMesh(opts: {
  positions: number[];
  /** the primitives, given the accessor numbers of each index list (from 1) and of the uvs and colours (see the accessors built) */
  primitives: (idx: number[]) => Record<string, unknown>[];
  indices?: number[][];
  colours?: { data: number[]; type: "VEC3" | "VEC4"; normalized?: boolean; bytes?: "f" | "u8" }[];
  uvs?: number[];
  materials?: Record<string, unknown>[];
  node?: Record<string, unknown>;
  mesh?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}): Uint8Array {
  const pos = new Float32Array(opts.positions);
  const idxArrays = (opts.indices ?? []).map((a) => new Uint16Array(a));
  const colourArrays = (opts.colours ?? []).map((c) => (c.bytes === "u8" ? new Uint8Array(c.data) : new Float32Array(c.data)));
  const uvArray = opts.uvs ? new Float32Array(opts.uvs) : null;
  const { bin, offsets } = pack([pos, ...idxArrays, ...colourArrays, ...(uvArray ? [uvArray] : [])]);
  const count = pos.length / 3;
  const accessors: Record<string, unknown>[] = [{ bufferView: 0, componentType: 5126, count, type: "VEC3" }];
  const views: Record<string, unknown>[] = [{ buffer: 0, byteOffset: offsets[0], byteLength: pos.byteLength }];
  const indexAccessors: number[] = [];
  idxArrays.forEach((a, i) => {
    views.push({ buffer: 0, byteOffset: offsets[1 + i], byteLength: a.byteLength });
    accessors.push({ bufferView: views.length - 1, componentType: 5123, count: a.length, type: "SCALAR" });
    indexAccessors.push(accessors.length - 1);
  });
  const colourAccessors: number[] = [];
  (opts.colours ?? []).forEach((c, i) => {
    views.push({ buffer: 0, byteOffset: offsets[1 + idxArrays.length + i], byteLength: colourArrays[i].byteLength });
    const acc: Record<string, unknown> = { bufferView: views.length - 1, componentType: c.bytes === "u8" ? 5121 : 5126, count, type: c.type };
    if (c.normalized) acc.normalized = true;
    accessors.push(acc);
    colourAccessors.push(accessors.length - 1);
  });
  let uvAccessor: number | undefined;
  if (uvArray) {
    views.push({ buffer: 0, byteOffset: offsets[offsets.length - 1], byteLength: uvArray.byteLength });
    accessors.push({ bufferView: views.length - 1, componentType: 5126, count: uvArray.length / 2, type: "VEC2" });
    uvAccessor = accessors.length - 1;
  }
  const primitives = opts.primitives(indexAccessors).map((prim) => {
    const attrs = prim.attributes as Record<string, number>;
    // the first colour set and the uvs, given to every primitive of the mesh
    if (colourAccessors.length) attrs.COLOR_0 = colourAccessors[0];
    if (uvAccessor !== undefined) attrs.TEXCOORD_0 = uvAccessor;
    return prim;
  });
  const json = {
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...(opts.node ?? {}) }],
    meshes: [{ primitives, ...(opts.mesh ?? {}) }],
    accessors,
    bufferViews: views,
    ...(opts.materials ? { materials: opts.materials } : {}),
    ...(opts.extra ?? {}),
  };
  return gltfOf(json, bin);
}

const TRI = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const SQUARE = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];

// ---- primitive modes ----------------------------------------------------------------------------------

{
  // a node moved 2 m along x: points, a line, a loop, a strip, and a strip and a fan that are triangles
  const bytes = oneMesh({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0],
    indices: [[0, 1, 2, 3], [0, 1, 2], [0, 1, 2, 3]],
    materials: [{ name: "Red", pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }],
    node: { translation: [2, 0, 0] },
    primitives: (i) => [
      { attributes: { POSITION: 0 }, mode: 0, material: 0 },
      { attributes: { POSITION: 0 }, mode: 1, indices: i[0], material: 0 },
      { attributes: { POSITION: 0 }, mode: 2, indices: i[1], material: 0 },
      { attributes: { POSITION: 0 }, mode: 3, indices: i[2], material: 0 },
    ],
  });
  const f = parseGltf(bytes);
  const top = f.tree?.top;
  check(f.parts.length === 0 && !!f.tree && f.skipped["point primitive"] === undefined && f.skipped["line primitive"] === undefined, "modes 0 to 3 are no longer skipped; the file comes in as a tree");
  const cloud = top?.clouds?.[0];
  check(top?.clouds?.length === 1 && cloud?.xyz.length === 12 && cloud.tag === "Red" && !cloud.rgb, `POINTS give one cloud of a point per vertex, the material's class (${cloud ? cloud.xyz.length / 3 : 0} points, 4 expected)`);
  // the node's +2 x and the glTF y up turned to z up, metres (the tree is read in millimetres by the importer)
  const at = cloud ? [...cloud.xyz.subarray(3, 6)] : [];
  check(near(at[0], 3) && near(at[1], 0) && near(at[2], 0), `a point is placed through its node (${at.map((v) => v.toFixed(2)).join(", ")}, z up)`);
  const lines = top?.lines ?? [];
  check(lines.length === 4, `LINES (2 segments), LINE_LOOP (1 closed) and LINE_STRIP (1 open) give 4 lines (${lines.length} lines)`);
  check(lines.some((l) => l.closed === true && l.points.length === 9), "a LINE_LOOP is one closed line of its three points");
  check(lines.filter((l) => l.closed === false).length === 3, "LINES are two-point lines and a LINE_STRIP is open");
  check(lines.every((l) => l.tag === "Red"), "every line takes its material's name as its class");
  check(f.tags?.[0]?.name === "Red" && near(f.tags[0].color?.r ?? -1, 1) && near(f.tags[0].color?.g ?? -1, 0), "the class takes the material's base colour");
  check(f.frame?.mm === 1000 && f.frame.yUp === false, "the tree carries its millimetre frame, z up (the coordinates are turned here)");
}

{
  // a reader that takes only the flat parts (Revit's bodies, a GDTF model) keeps its faces and counts the lines and points
  const bytes = oneMesh({
    positions: TRI,
    indices: [[0, 1, 2], [0, 1]],
    primitives: (i) => [
      { attributes: { POSITION: 0 }, mode: 4, indices: i[0] },
      { attributes: { POSITION: 0 }, mode: 1, indices: i[1] },
      { attributes: { POSITION: 0 }, mode: 0 },
    ],
  });
  const tree = parseGltf(bytes);
  const flat = parseGltf(bytes, undefined, true);
  check(!!tree.tree && tree.parts.length === 0, "with lines, the file is a tree");
  check(!flat.tree && flat.parts.length === 1 && faceCount(flat.parts[0]) === 1, `facesOnly keeps the flat part (${flat.parts.length} parts)`);
  check(flat.skipped["line primitive"] === 1 && flat.skipped["point primitive"] === 1, `facesOnly counts the line and the points as left out (${JSON.stringify(flat.skipped)})`);
}
{
  // triangle strip and fan of a square: two triangles each, as the parts
  const bytes = oneMesh({
    positions: SQUARE,
    indices: [[0, 1, 2, 3], [0, 1, 2, 3]],
    primitives: (i) => [
      { attributes: { POSITION: 0 }, mode: 5, indices: i[0] },
      { attributes: { POSITION: 0 }, mode: 6, indices: i[1] },
    ],
  });
  const f = parseGltf(bytes);
  const faces = f.parts.reduce((n, p) => n + faceCount(p), 0);
  check(faces === 4 && Object.keys(f.skipped).length === 0, `a strip and a fan of four vertices are four triangles (${faces})`);
}
{
  // a primitive of no known mode is counted, and does not stop the file
  const bytes = oneMesh({ positions: TRI, primitives: () => [{ attributes: { POSITION: 0 }, mode: 9 }, { attributes: { POSITION: 0 } }] });
  const f = parseGltf(bytes);
  check(f.skipped["primitive of an unknown mode"] === 1 && f.parts.reduce((n, p) => n + faceCount(p), 0) === 1, "an unknown mode is counted and the rest read");
}

// ---- vertex colours -----------------------------------------------------------------------------------

/** the sRGB value of a linear one, quantised to 32 levels (what the reader keeps) */
const srgbQ = (linear: number): number => {
  const c = Math.min(1, Math.max(0, linear));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 31) / 31;
};

{
  // triangle 1: corners red, red, blue (its mean is linear (2/3, 0, 1/3)); triangle 2: green on all three corners
  const cols = [1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  const bytes = oneMesh({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 0, 3, 0, 0],
    indices: [[0, 1, 2, 3, 4, 5]],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0] }],
    colours: [{ data: cols, type: "VEC3" }],
  });
  const f = parseGltf(bytes);
  check(f.parts.length === 2, `two faces of different colours make two parts (${f.parts.length})`);
  const mix = f.parts.find((p) => p.color && p.color.r > 0.5 && p.color.b > 0.1);
  const want = [srgbQ(2 / 3), 0, srgbQ(1 / 3)];
  check(!!mix && near(mix.color!.r, want[0], 1e-6) && near(mix.color!.g, 0, 1e-6) && near(mix.color!.b, want[2], 1e-6), `a face takes its corners' average in linear light, quantised (${want.map((v) => v.toFixed(3)).join(", ")})`);
  const green = f.parts.find((p) => p.color && p.color.g > 0.9 && p.color.r < 0.01);
  check(!!green && faceCount(green) === 1, "a face of one colour is a part of its own");
}
{
  // more than 64 colours: each colour a distinct pair of sRGB levels (the linear values are their inverses), so none is shared
  const inv = (s: number): number => (s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4);
  const n = 70;
  const cols: number[] = [];
  const idx: number[] = [];
  const pos: number[] = [];
  for (let k = 0; k < n; k++) {
    const base = k * 3;
    pos.push(k, 0, 0, k + 1, 0, 0, k, 1, 0);
    idx.push(base, base + 1, base + 2);
    const r = inv((k % 32) / 31);
    const g = inv(Math.floor(k / 32) / 31);
    for (let c = 0; c < 3; c++) cols.push(r, g, inv(0.5));
  }
  const bytes = oneMesh({
    positions: pos,
    indices: [idx],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0], material: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } }],
    colours: [{ data: cols, type: "VEC3" }],
  });
  const f = parseGltf(bytes);
  check(f.skipped["colour attribute with too many colours"] === 1, "more than 64 vertex colours are counted, not split");
  const kept = f.parts[0]?.color;
  check(f.parts.length === 1 && !!kept && near(kept.r, 1) && near(kept.g, 1) && near(kept.b, 1), "and the part keeps the material colour (white here, not a vertex colour)");
}
{
  // a textured primitive keeps its picture: the vertex colours are not split over it
  const bytes = oneMesh({
    positions: TRI,
    indices: [[0, 1, 2]],
    uvs: [0, 0, 1, 0, 0, 1],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0], material: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], baseColorTexture: { index: 0 } } }],
    colours: [{ data: [1, 0, 0, 0, 1, 0, 0, 0, 1], type: "VEC3" }],
    extra: {
      textures: [{ source: 0 }],
      images: [{ mimeType: "image/png", uri: "data:image/png;base64,iVBORw0KGgo=" }],
    },
  });
  const f = parseGltf(bytes);
  check(f.parts.length === 1 && f.parts[0].texture === 0, "a textured primitive is one part with its picture, colours not split");
}

{
  // KHR_materials_pbrSpecularGlossiness with no metallic-roughness block: its diffuse colour is the base colour (linear light, shown as sRGB)
  const bytes = oneMesh({
    positions: TRI,
    indices: [[0, 1, 2]],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0], material: 0 }],
    materials: [{ name: "Glossy", extensions: { KHR_materials_pbrSpecularGlossiness: { diffuseFactor: [0.2, 0.4, 0.6, 1], glossinessFactor: 0.5 } } }],
  });
  const f = parseGltf(bytes);
  const c = f.parts[0]?.color;
  check(!!c && c.r < c.g && c.g < c.b, "a specular-glossiness material's diffuse colour is the part's colour");
  check(!!c && near(c.r, Math.round((1.055 * 0.2 ** (1 / 2.4) - 0.055) * 1e6) / 1e6, 1e-5), `the diffuse colour is converted from linear light (${c?.r.toFixed(4)})`);
}

// ---- names, extras and material ---------------------------------------------------------------------

{
  const bytes = oneMesh({
    positions: TRI,
    indices: [[0, 1, 2]],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0], material: 0 }],
    materials: [
      {
        name: "Gold",
        pbrMetallicRoughness: { baseColorFactor: [1, 0.8, 0.2, 1], metallicFactor: 0.3, roughnessFactor: 0.4 },
        extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } },
        doubleSided: true,
      },
    ],
    node: { name: "Ring", extras: { entityIndex: 7, rev: { tag: "x", list: [1, 2] }, ok: true } },
    mesh: { name: "RingMesh", extras: { m: 3 } },
  });
  const f = parseGltf(bytes);
  const part = f.parts[0] as MeshPart;
  const extras = part.extras as { entityIndex?: number; ifc?: { psets: Record<string, { name: string; kind: string; value: unknown }[]> } };
  check(extras.entityIndex === 7, "the node's own extras stay on the part (the Revit reader's element index)");
  const glTFExtras = extras.ifc?.psets["glTF extras"] ?? [];
  const get = (n: string) => glTFExtras.find((p) => p.name === n)?.value;
  check(get("entityIndex") === 7 && get("ok") === true && get("rev.tag") === "x" && get("rev.list") === "1, 2", "node extras: numbers, booleans, dotted names and arrays as text");
  check(get("Mesh: m") === 3, "mesh extras come in with a 'Mesh: ' name");
  const material = extras.ifc?.psets["glTF material"] ?? [];
  const mget = (n: string) => material.find((p) => p.name === n)?.value;
  check(mget("name") === "Gold" && mget("pbrMetallicRoughness.metallicFactor") === 0.3 && mget("pbrMetallicRoughness.roughnessFactor") === 0.4, "material: name, metallic and roughness factors");
  check(mget("extensions.KHR_materials_emissive_strength.emissiveStrength") === 2, "material: KHR_materials_emissive_strength read as a property");
  check(mget("doubleSided") === true, "material: doubleSided");
  check(part.name === "Ring", "a part takes its node's name");
  check(part.color !== undefined && near(part.color.r, 1), "the base colour is still the part's colour");
}
{
  // a node with no extras and no material: no Object Info, and the part has no extras at all
  const f = parseGltf(oneMesh({ positions: TRI, indices: [[0, 1, 2]], primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0] }] }));
  check(f.parts[0].extras === undefined, "a part with no extras and no material has none");
}

// ---- samplers, skins and animations ----------------------------------------------------------------

{
  const bytes = oneMesh({
    positions: TRI,
    indices: [[0, 1, 2]],
    uvs: [0, 0, 1, 0, 0, 1],
    primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0], material: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    extra: {
      textures: [{ source: 0, sampler: 0 }],
      samplers: [{ wrapS: 33071, wrapT: 10497 }],
      images: [{ mimeType: "image/png", uri: "data:image/png;base64,iVBORw0KGgo=" }],
    },
  });
  const f = parseGltf(bytes);
  check(f.warnings?.some((w) => w.includes("wraps S as CLAMP_TO_EDGE")) === true && !f.warnings?.some((w) => w.includes("wraps T")), "a CLAMP_TO_EDGE wrapS is read and said; the repeating wrapT is not");
  check(f.parts.length === 1 && f.parts[0].texture === 0, "the textured part still comes in with its picture");
}
{
  const f = parseGltf(oneMesh({ positions: TRI, indices: [[0, 1, 2]], primitives: (i) => [{ attributes: { POSITION: 0 }, mode: 4, indices: i[0] }], extra: { skins: [{ joints: [0] }], animations: [{ channels: [], samplers: [] }, { channels: [], samplers: [] }] } }));
  check(f.skipped.skin === 1 && f.skipped.animation === 2, "a skin and two animations are counted as left out; the mesh is still drawn");
  check(f.parts.length === 1, "and the skinned mesh comes in at its POSITION values");
}

// ---- the Khronos sample walk (GLTF_SAMPLES) -------------------------------------------------------------

function summary(f: MeshModel): string {
  const top = f.tree?.top;
  const faces = (top ? [...f.parts, ...top.parts] : f.parts).reduce((n, p) => n + faceCount(p), 0);
  const lines = top?.lines?.length ?? 0;
  const points = top?.points?.length ?? 0;
  const skipped = Object.entries(f.skipped).map(([k, v]) => `${k} ${v}`).join("; ");
  const colours = new Set((top ? [...f.parts, ...top.parts] : f.parts).map((p) => p.color && `${p.color.r.toFixed(2)},${p.color.g.toFixed(2)},${p.color.b.toFixed(2)}`)).size;
  const extrasSets = (top ? [...f.parts, ...top.parts] : f.parts).filter((p) => (p.extras as { ifc?: unknown } | undefined)?.ifc).length;
  return `parts ${f.parts.length + (top?.parts.length ?? 0)}, faces ${faces}, lines ${lines}, points ${points}, colours ${colours}, parts with Object Info ${extrasSets}${skipped ? `, left out: ${skipped}` : ""}${f.warnings?.length ? `, warnings: ${f.warnings.join(" | ")}` : ""}`;
}

const dir = process.env.GLTF_SAMPLES;
if (dir) {
  for (const name of readdirSync(dir).filter((n) => /\.(glb|gltf)$/i.test(n)).sort()) {
    try {
      const bytes = new Uint8Array(readFileSync(join(dir, name)));
      // a .gltf's external .bin (named by its buffer) is given beside it, as the importer's picker does
      const files = new Map<string, Uint8Array>();
      for (const other of readdirSync(dir)) if (/\.(bin|png|jpe?g|webp)$/i.test(other)) files.set(other.toLowerCase(), new Uint8Array(readFileSync(join(dir, other))));
      console.log(`row ${name}: ${summary(parseGltf(bytes, files))}`);
    } catch (e) {
      console.log(`row ${name}: refused: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures ? `${failures} failed` : "all passed");
if (failures) process.exit(1);
