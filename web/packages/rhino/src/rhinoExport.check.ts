// Checks the Rhino writer's render materials, textures and saved views (write.ts) under Node. Run from web/:
//   npx tsx packages/rhino/src/rhinoExport.check.ts
// A drawing built here is written as Rhino 8, 5 and 4, and once in metres (one far object makes it so): a red box, a
// half see-through blue box, a box and a floor showing a PNG made here, two green boxes of one colour, two flat lines,
// and two saved views (one perspective, one orthogonal). Read back through rhino3dm: the material table holds one
// material per distinct colour, opacity and texture (four, the two greens sharing one); each material's diffuse colour,
// transparency and bitmap texture file name; the embedded picture's bytes; each object's material index and source;
// the textured box's and the floor's render meshes carry the (u, v) each corner was given, and every mesh vertex's
// (u, v) belongs to its position. Read back through Rodeo's own reader (parse3dm) the colours, the opacity, the texture
// and the named views come back as written (views to 1e-6 mm). With RHINO3DM_PY (or EZDXF_PY) naming a Python with
// rhino3dm (openNURBS), the same is read by it (run with -I) and compared; without, that part is skipped and said so.
// RHINO_OUT names a folder to keep the files in.
// Not covered: linetypes (rhino3dm can add a linetype, but gives an object no linetype of its own, so the writer
// writes none), and the sun and render settings (rhino3dm 8.35 gives no access to them).

import rhino3dm from "rhino3dm";
import type { File3dm, Mesh } from "rhino3dm";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { export3dm, type RhinoModel, type RhinoSavedView, type RhinoTexture } from "./write.ts";
import { wasm } from "./wasm.ts";
import { enumValue, parse3dm, type Rhino } from "./read.ts";
import { unfoldTree, facesOf, uvsOfPart } from "@rodeo.build/format";
import type { FlatObject, Model3D, ModelObject, ModelPiece } from "@rodeo.build/vwx/scene3d";
import type { BBox, Pt, Shape, ShapeKind } from "@rodeo.build/vwx/types";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-6): boolean => Math.abs(a - b) <= tol;
const nearVec = (a: readonly number[], b: readonly number[], tol = 1e-6): boolean => a.length === b.length && a.every((v, i) => near(v, b[i], tol));

const rhino: Rhino = await rhino3dm();

/** A Python with the openNURBS rhino3dm package, when RHINO3DM_PY (or EZDXF_PY, a venv that often has both) names one. */
const PYTHON = process.env.RHINO3DM_PY ?? process.env.EZDXF_PY ?? "";

// ---- the drawing ----------------------------------------------------------------------------------------------

/** A CRC-32 of bytes, as PNG chunks take it. */
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** A 4 × 4 PNG made here: a checker of two browns. */
function pngOf(): Uint8Array {
  const w = 4;
  const h = 4;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    for (let x = 0; x < w; x++) raw.set((x + y) % 2 ? [200, 120, 60] : [90, 50, 20], row + 1 + x * 3);
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return new Uint8Array(
    Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]),
  );
}

/** The twelve triangles of an axis-aligned box, outward. */
function boxTriangles(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Float32Array {
  const quads = [
    [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [x1, y0, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0]],
    [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]],
    [[x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]],
  ];
  const out: number[] = [];
  for (const [a, b, c, d] of quads) out.push(...a, ...b, ...c, ...a, ...c, ...d);
  return new Float32Array(out);
}

/** A (u, v) for each triangle corner, 6 per triangle, varied so a corner shared by two faces is two corners. */
function uvsOf(tris: Float32Array): Float32Array {
  const out = new Float32Array((tris.length / 9) * 6);
  for (let i = 0; i < tris.length / 9; i++) {
    for (let j = 0; j < 3; j++) {
      out[6 * i + 2 * j] = ((i * 7 + j * 3) % 10) / 10;
      out[6 * i + 2 * j + 1] = ((i * 3 + j * 7) % 10) / 10 + 0.05;
    }
  }
  return out;
}

/** A flat square at z 0 facing up, its (u, v) running across it from its lower corner. */
const FLOOR = { x0: 0, x1: 2000, y0: 3000, y1: 5000 };
function floorTriangles(): Float32Array {
  const { x0, x1, y0, y1 } = FLOOR;
  return new Float32Array([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0]);
}
function floorUvs(): Float32Array {
  const { x0, x1, y0, y1 } = FLOOR;
  const t = floorTriangles();
  const out = new Float32Array((t.length / 9) * 6);
  for (let c = 0; c < t.length / 3; c++) {
    out[2 * c] = (t[3 * c] - x0) / (x1 - x0);
    out[2 * c + 1] = (t[3 * c + 1] - y0) / (y1 - y0);
  }
  return out;
}

const RED = "#ff0000";
const BLUE = "#0000ff";
const WHITE = "#ffffff";
const GREEN = "#00ff00";
const TEXTURE = 7;
const PNG = pngOf();
const TEXTURES: RhinoTexture[] = [{ index: TEXTURE, name: "Brick", image: PNG }];

function piece(color: string, opacity: number, triangles: Float32Array, uvs?: Float32Array, texture?: number): ModelPiece {
  return { color, opacity, triangles, ...(uvs ? { uvs } : {}), ...(texture !== undefined ? { texture } : {}) };
}
function object(id: string, name: string, pieces: ModelPiece[]): ModelObject {
  return { id, name, className: "Walls", pieces };
}

const BRICK = boxTriangles(3000, 0, 0, 4000, 1000, 1000);
const OBJECTS: ModelObject[] = [
  object("red", "Red box", [piece(RED, 1, boxTriangles(0, 0, 0, 1000, 1000, 1000))]),
  object("glass", "Glass box", [piece(BLUE, 0.5, boxTriangles(1500, 0, 0, 2500, 1000, 1000))]),
  object("brick", "Brick box", [piece(WHITE, 1, BRICK, uvsOf(BRICK), TEXTURE)]),
  object("floor", "Floor", [piece(WHITE, 1, floorTriangles(), floorUvs(), TEXTURE)]),
  object("green-a", "Green A", [piece(GREEN, 1, boxTriangles(5000, 0, 0, 6000, 1000, 1000))]),
  object("green-b", "Green B", [piece(GREEN, 1, boxTriangles(7000, 0, 0, 8000, 1000, 1000))]),
];
/** One box 200 m off: it takes the drawing past 100 m from the origin, so it is written in metres. */
const FAR_OBJECT = object("far", "Far box", [piece(RED, 1, boxTriangles(200000, 0, 0, 201000, 1000, 1000))]);

function shape(s: { kind: ShapeKind } & Partial<Shape>): Shape {
  return { points: [], closed: false, bbox: null as BBox | null, ...s };
}
const FLATS: FlatObject[] = [
  { id: "l1", layerId: "g", className: "Walls", z: 0, color: "#123456", scale: 1, shape: shape({ kind: "polyline", points: [{ x: 0, y: 6000 }, { x: 1000, y: 6000 }] }) },
  { id: "l2", layerId: "g", className: "None", z: 0, color: "#654321", scale: 1, shape: shape({ kind: "polyline", points: [{ x: 0, y: 7000 }, { x: 1000, y: 7000 }, { x: 1000, y: 8000 }] as Pt[] }) },
];

/** The saved views: a perspective from the south-west and an orthogonal plan. */
const VIEWS: RhinoSavedView[] = [
  { name: "Front", camera: { position: [-3000, -8000, 2000], target: [3000, 3000, 500], fov: 50, half: 0, projection: "perspective", aspect: 1.5 } },
  { name: "Plan", camera: { position: [3000, 3000, 9000], target: [3000, 3000, 0], fov: 50, half: 4000, projection: "orthogonal", aspect: 1.25 } },
];

function modelOf(objects: ModelObject[]): RhinoModel {
  const model: Model3D = { layers: [{ id: "g", name: "Ground", elevation: 0, objects }] };
  return { ...model, textures: TEXTURES, views: VIEWS };
}

const LAYERS = new Map([["g", "Ground"]]);

// ---- expected values ------------------------------------------------------------------------------------------

/** The materials the drawing's pieces use, by name: the colour, the transparency and the picture's file name. */
const EXPECTED_MATERIALS: Record<string, { rgb: number[]; transparency: number; picture: string | null }> = {
  "#ff0000": { rgb: [255, 0, 0], transparency: 0, picture: null },
  "#0000ff": { rgb: [0, 0, 255], transparency: 0.5, picture: null },
  Brick: { rgb: [255, 255, 255], transparency: 0, picture: "Brick.png" },
  "#00ff00": { rgb: [0, 255, 0], transparency: 0, picture: null },
};
/** The material each object takes, by its name. */
const EXPECTED_OBJECT_MATERIAL: Record<string, string> = {
  "Red box": "#ff0000",
  "Glass box": "#0000ff",
  "Brick box": "Brick",
  Floor: "Brick",
  "Green A": "#00ff00",
  "Green B": "#00ff00",
};

/** The up vector for a way of looking: z made square to it, or y where the view looks straight along z (the writer's rule). */
function upFor(dir: number[]): number[] {
  for (const z of [[0, 0, 1], [0, 1, 0]]) {
    const d = z[0] * dir[0] + z[1] * dir[1] + z[2] * dir[2];
    const u = [z[0] - d * dir[0], z[1] - d * dir[1], z[2] - d * dir[2]];
    const len = Math.hypot(...u);
    if (len > 1e-9) return u.map((x) => x / len);
  }
  return [0, 0, 1];
}
const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** What a saved view must read back as, in mm (the reader's MeshView), from the camera written in mm. */
function expectedView(v: RhinoSavedView): { name: string; projection: string; location: number[]; direction: number[]; up: number[]; right: number[]; target: number[]; frustum: number[] } {
  const c = v.camera;
  const p = [...c.position];
  const t = [...c.target];
  const len = Math.hypot(t[0] - p[0], t[1] - p[1], t[2] - p[2]);
  const dir = [t[0] - p[0], t[1] - p[1], t[2] - p[2]].map((x) => x / len);
  const up = upFor(dir);
  const near = 1; // the writer's near plane, 1 mm
  const perspective = c.projection === "perspective";
  const top = perspective ? near * Math.tan((c.fov * Math.PI) / 360) : c.half;
  return {
    name: v.name,
    projection: perspective ? "perspective" : "parallel",
    location: p,
    direction: dir,
    up,
    right: cross(dir, up),
    target: t,
    frustum: [-top * c.aspect, top * c.aspect, -top, top, near],
  };
}

// ---- reading back ---------------------------------------------------------------------------------------------

interface UvPoint {
  at: number[];
  uv: number[];
}

/** The render mesh of an object's geometry: a mesh itself, an extrusion's, or a planar face's (its Brep's first face). */
function renderMeshOf(g: unknown): Mesh | null {
  if (g instanceof rhino.Mesh) return g;
  if (g instanceof rhino.Extrusion) return g.getMesh(rhino.MeshType.Render);
  if (g instanceof rhino.Brep) return g.faces().get(0).getMesh(rhino.MeshType.Render);
  return null;
}

/** A mesh's vertices, each with its (u, v). */
function vertexUvs(mesh: Mesh): UvPoint[] {
  const out: UvPoint[] = [];
  const verts = mesh.vertices();
  const coords = mesh.textureCoordinates();
  for (let i = 0; i < verts.count; i++) {
    const p = verts.get(i) as unknown as number[];
    const uv = coords.count > i ? (coords.get(i) as unknown as number[]) : [NaN, NaN];
    out.push({ at: [p[0], p[1], p[2]], uv: [uv[0], uv[1]] });
  }
  return out;
}

/** Every corner of a piece's triangles (mm) with the (u, v) it was given: 6 numbers per triangle, two per corner. */
function cornersOf(tris: Float32Array, uvs: Float32Array): UvPoint[] {
  const out: UvPoint[] = [];
  for (let c = 0; c < tris.length / 3; c++) out.push({ at: [tris[3 * c], tris[3 * c + 1], tris[3 * c + 2]], uv: [uvs[2 * c], uvs[2 * c + 1]] });
  return out;
}

/** Each written corner is a vertex of the mesh with its (u, v), and each vertex's (u, v) is one written at its place. */
function sameUvs(got: UvPoint[], want: UvPoint[]): boolean {
  const hit = (w: UvPoint): boolean => got.some((g) => nearVec(g.at, w.at, 1e-3) && nearVec(g.uv, w.uv, 1e-6));
  const meant = (g: UvPoint): boolean => want.some((w) => nearVec(g.at, w.at, 1e-3) && nearVec(g.uv, w.uv, 1e-6));
  return got.length > 0 && want.every(hit) && got.every(meant);
}

interface ReadMaterial {
  name: string;
  rgb: number[];
  transparency: number;
  picture: string | null;
}
interface ReadObject {
  name: string;
  materialIndex: number;
  materialSource: number;
  mesh: Mesh | null;
}

/** The file's materials and objects as rhino3dm reads them back. */
function readBack(bytes: Uint8Array): { file: File3dm; materials: ReadMaterial[]; objects: ReadObject[] } {
  const file = rhino.File3dm.fromByteArray(bytes);
  if (!file) throw new Error("the file can't be read back");
  const materials: ReadMaterial[] = [];
  const mt = file.materials();
  for (let i = 0; i < mt.count; i++) {
    const m = mt.get(i);
    const d = m.diffuseColor as unknown as { r: number; g: number; b: number };
    const bitmap = m.getBitmapTexture();
    materials.push({
      name: m.name,
      rgb: [d.r, d.g, d.b],
      transparency: m.transparency,
      picture: bitmap && bitmap.enabled && bitmap.fileName ? bitmap.fileName : null,
    });
  }
  const objects: ReadObject[] = [];
  const ot = file.objects();
  for (let i = 0; i < ot.count; i++) {
    const o = ot.get(i);
    const a = o.attributes();
    objects.push({ name: a.name, materialIndex: a.materialIndex, materialSource: a.materialSource, mesh: renderMeshOf(o.geometry()) });
  }
  return { file, materials, objects };
}

// ---- the checks -----------------------------------------------------------------------------------------------

/** The file's colour of a Rodeo part, as "#rrggbb" (parts carry 0 to 1 channels). */
const hexOf = (c: { r: number; g: number; b: number }): string => `#${[c.r, c.g, c.b].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;

/** Triangle corners scaled by `k` (the file's units to the millimetre, or 0.001 for a file in metres). */
function scaleBy(tris: Float32Array, k: number): Float32Array {
  return tris.map((x) => x * k);
}

// the writer's ids are random (crypto.getRandomValues, Math.random): seeded again before each write, so two writes draw the same bytes
let cryptoSeed = 1;
Object.defineProperty(globalThis.crypto, "getRandomValues", {
  configurable: true,
  writable: true,
  value: <T extends ArrayBufferView | null>(b: T): T => {
    const u = new Uint8Array((b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset, (b as ArrayBufferView).byteLength);
    for (let i = 0; i < u.length; i++) {
      cryptoSeed ^= cryptoSeed << 13;
      cryptoSeed ^= cryptoSeed >>> 17;
      cryptoSeed ^= cryptoSeed << 5;
      u[i] = cryptoSeed & 0xff;
    }
    return b;
  },
});
let mathSeed = 1;
Math.random = (): number => {
  mathSeed = (Math.imul(mathSeed, 1103515245) + 12345) >>> 0;
  return mathSeed / 2 ** 32;
};
const writeSeeded = (model: RhinoModel, version: "8" | "5" | "4"): Uint8Array => {
  cryptoSeed = 1;
  mathSeed = 1;
  return export3dm(model, FLATS, LAYERS, rhino, version);
};

async function checkVersion(label: string, model: RhinoModel, version: "8" | "5" | "4", k: number): Promise<Uint8Array> {
  const bytes = writeSeeded(model, version);
  // the same file with rhino.wasm in use (the app loads it before a 3DM export): the same bytes
  await wasm.use(fs.readFileSync(new URL("../rhino.wasm", import.meta.url)));
  const inUse = wasm.inUse();
  const viaModule = writeSeeded(model, version);
  check(inUse, `${label}: rhino.wasm is in use for the second write`);
  await wasm.use(null);
  // the same values: the file read back by Rodeo's reader, its save times and GUIDs left out (ids, each object's source's GUID, and the
  // four-hex tag a layer name carries, made from a GUID). The writer draws random GUIDs and a running count, so the bytes
  // differ in those alone.
  const valuesOf = (out: Uint8Array): string =>
    JSON.stringify(parse3dm(out, rhino), (k, v) => (/^(id|guid|uuid|serial|source|created|lastEdited)$/i.test(k) ? undefined : typeof v === "string" ? v.replace(/ \([0-9a-f]{4}\)$/, "") : v));
  check(valuesOf(viaModule) === valuesOf(bytes), `${label}: the file written with rhino.wasm in use reads back with the same values (${bytes.length} and ${viaModule.length} bytes)`);
  const { file, materials, objects } = readBack(bytes);

  // the material table: one per distinct colour, opacity and texture
  check(materials.length === Object.keys(EXPECTED_MATERIALS).length, `${label}: ${materials.length} materials (4 expected: the two greens share one)`);
  for (const [name, want] of Object.entries(EXPECTED_MATERIALS)) {
    const got = materials.filter((m) => m.name === name);
    check(got.length === 1, `${label}: material "${name}" once`);
    const m = got[0];
    if (!m) continue;
    check(nearVec(m.rgb, want.rgb, 0), `${label}: "${name}" diffuse colour ${m.rgb.join(",")}`);
    check(near(m.transparency, want.transparency, 1e-9), `${label}: "${name}" transparency ${m.transparency} (${want.transparency})`);
    check(m.picture === want.picture, `${label}: "${name}" bitmap texture ${m.picture} (${want.picture})`);
  }

  // each object's material, from the object's own material source
  for (const o of objects) {
    const want = EXPECTED_OBJECT_MATERIAL[o.name];
    if (!want) continue;
    const named = materials[o.materialIndex]?.name;
    const fromObject = enumValue(o.materialSource) === enumValue(rhino.ObjectMaterialSource.MaterialFromObject);
    check(fromObject && named === want, `${label}: "${o.name}" takes material "${named}" from its object (${want})`);
  }
  const greens = objects.filter((o) => o.name.startsWith("Green")).map((o) => o.materialIndex);
  check(greens.length === 2 && greens[0] === greens[1], `${label}: both green boxes take material ${greens.join(",")}`);

  // the embedded picture: its bytes are the PNG made here
  check(file.embeddedFilePaths().includes("Brick.png"), `${label}: the picture is embedded as "Brick.png"`);
  const b64 = file.getEmbeddedFileAsBase64("Brick.png") as unknown as string;
  check(!!b64 && Buffer.from(b64, "base64").equals(Buffer.from(PNG)), `${label}: the embedded picture's bytes equal the PNG written`);

  // the textured meshes: each corner's (u, v) on the render mesh (the box's as an extrusion's, or a mesh's; the floor's planar face's)
  const brick = objects.find((o) => o.name === "Brick box");
  const floor = objects.find((o) => o.name === "Floor");
  // (the file's own units: mm, or metres for a drawing past 100 m, so the millimetre positions here are scaled by k)
  check(!!brick?.mesh && sameUvs(vertexUvs(brick.mesh), cornersOf(scaleBy(BRICK, k), uvsOf(BRICK))), `${label}: the textured box's render mesh carries each corner's (u, v)`);
  check(!!floor?.mesh && sameUvs(vertexUvs(floor.mesh), cornersOf(scaleBy(floorTriangles(), k), floorUvs())), `${label}: the floor's planar face's render mesh carries each corner's (u, v)`);
  if (floor?.mesh) {
    // the points inside the square take the square's own (u, v), an affine map of their place
    const [x0, x1, y0, y1] = [FLOOR.x0 * k, FLOOR.x1 * k, FLOOR.y0 * k, FLOOR.y1 * k];
    const inner = vertexUvs(floor.mesh).filter((g) => g.at[0] > x0 && g.at[0] < x1 && g.at[1] > y0 && g.at[1] < y1);
    const affine = inner.every((g) => near(g.uv[0], (g.at[0] - x0) / (x1 - x0), 1e-6) && near(g.uv[1], (g.at[1] - y0) / (y1 - y0), 1e-6));
    check(affine, `${label}: the floor's inner points carry the square's (u, v) (${inner.length} inner)`);
  }

  // Rodeo's reader: the colours, the opacity and the texture come back, and the named views read as written
  const out = parse3dm(bytes, rhino);
  const parts = out.tree ? unfoldTree(out.tree) : out.parts;
  const colours = parts.flatMap((p) => (p.color ? [hexOf(p.color)] : []));
  check(colours.includes(RED) && colours.includes(BLUE) && colours.includes(GREEN), `${label}: Rodeo's reader gives the red, blue and green parts their colours`);
  const glass = parts.find((p) => p.color && hexOf(p.color) === BLUE);
  check(!!glass && near(glass.opacity ?? 1, 0.5, 1e-6), `${label}: Rodeo's reader gives the blue part opacity ${glass?.opacity} (0.5)`);
  const textured = parts.filter((p) => p.texture !== undefined && p.uvs && p.uvs.length > 0);
  check(textured.length >= 2, `${label}: Rodeo's reader gives the textured box and floor a texture and (u, v) (${textured.length} parts)`);
  // the reader's parts are in the file's units (metres for a drawing past 100 m, with frame.mm the scale), so the
  // written millimetre corners are scaled by k; each corner's place and (u, v) must be the written ones
  const readCorners = (p: (typeof parts)[number]): UvPoint[] =>
    facesOf(p).flatMap((f, fi) => Array.from({ length: f.length / 3 }, (_, c) => ({ at: f.slice(3 * c, 3 * c + 3), uv: (uvsOfPart(p)?.[fi] ?? []).slice(2 * c, 2 * c + 2) })));
  const within = (f: number[], x0: number, x1: number, y0: number, y1: number): boolean =>
    f[0] >= x0 * k - 1e-6 && f[0] <= x1 * k + 1e-6 && f[1] >= y0 * k - 1e-6 && f[1] <= y1 * k + 1e-6;
  const brickPart = textured.find((p) => facesOf(p).some((f) => within(f, 3000, 4000, 0, 1000)));
  const floorPart = textured.find((p) => facesOf(p).some((f) => within(f, FLOOR.x0, FLOOR.x1, FLOOR.y0, FLOOR.y1)));
  check(!!brickPart && sameUvs(readCorners(brickPart), cornersOf(scaleBy(BRICK, k), uvsOf(BRICK))), `${label}: Rodeo's reader gives the textured box each corner's written (u, v) and place`);
  check(!!floorPart && sameUvs(readCorners(floorPart), cornersOf(scaleBy(floorTriangles(), k), floorUvs())), `${label}: Rodeo's reader gives the floor each corner's written (u, v) and place`);
  check((out.textures ?? []).some((t) => t.name === "Brick"), `${label}: Rodeo's reader names the picture "Brick"`);
  const named = out.views?.named ?? [];
  check(named.length === VIEWS.length, `${label}: Rodeo's reader lists ${named.length} named views (${VIEWS.length} written)`);
  for (const v of VIEWS) {
    const want = expectedView(v);
    const got = named.find((x) => x.name === v.name);
    check(!!got, `${label}: view "${v.name}" read back`);
    if (!got) continue;
    const ok =
      got.projection === want.projection &&
      nearVec(got.location, want.location) &&
      nearVec(got.direction, want.direction) &&
      nearVec(got.up, want.up) &&
      nearVec(got.right, want.right) &&
      nearVec(got.target ?? [NaN, NaN, NaN], want.target) &&
      nearVec([got.frustum.left, got.frustum.right, got.frustum.bottom, got.frustum.top, got.frustum.near], want.frustum);
    if (!ok) console.log(`     read ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`);
    check(ok, `${label}: view "${v.name}" equal to its camera (${want.projection}; location, direction, up, right, target and frustum to 1e-6 mm)`);
  }
  return bytes;
}

/** Python's openNURBS reads the file back: its materials, objects (the box's mesh coordinates) and named views. */
const PY_READ = `
import json, sys, rhino3dm
f = rhino3dm.File3dm.Read(sys.argv[1])
out = {"materials": [], "objects": [], "views": [], "units": int(f.Settings.ModelUnitSystem)}
for m in f.Materials:
    t = m.GetBitmapTexture()
    d = m.DiffuseColor
    rgb = [d.R, d.G, d.B] if hasattr(d, "R") else list(d)[:3]
    out["materials"].append({"name": m.Name, "rgb": rgb, "transparency": m.Transparency, "picture": (t.FileName if t is not None else None)})
for o in f.Objects:
    a = o.Attributes
    entry = {"name": a.Name, "materialIndex": a.MaterialIndex, "materialSource": int(a.MaterialSource)}
    if a.Name == "Brick box":
        g = o.Geometry
        mesh = g if isinstance(g, rhino3dm.Mesh) else g.GetMesh(rhino3dm.MeshType.Render)
        entry["vertices"] = [[p.X, p.Y, p.Z] for p in mesh.Vertices]
        entry["uvs"] = [[mesh.TextureCoordinates[i].X, mesh.TextureCoordinates[i].Y] for i in range(len(entry["vertices"]))]
    out["objects"].append(entry)
def p3(p):
    return [p.X, p.Y, p.Z] if hasattr(p, "X") else list(p)[:3]
for v in f.NamedViews:
    vp = v.Viewport
    fr = vp.GetFrustum()
    fr = [fr[k] for k in ("left", "right", "bottom", "top", "near")] if isinstance(fr, dict) else list(fr)[:5]
    out["views"].append({"name": v.Name, "perspective": bool(vp.IsPerspectiveProjection), "location": p3(vp.CameraLocation), "direction": p3(vp.CameraDirection), "up": p3(vp.CameraUp), "right": p3(vp.CameraX), "target": p3(vp.TargetPoint), "frustum": fr})
print(json.dumps(out))
`;

/** The same file read by openNURBS itself (the venv's rhino3dm, python -I), when the venv is there; `k` the file's units to the millimetre. */
function checkWithOpenNurbs(label: string, bytes: Uint8Array, k: number): void {
  if (!PYTHON || !fs.existsSync(PYTHON)) {
    console.log(`skip ${label}: the openNURBS read (python -I) is not run: set RHINO3DM_PY to a Python with rhino3dm`);
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rodeo-rhino-export-"));
  try {
    const file = path.join(dir, "drawing.3dm");
    const script = path.join(dir, "read.py");
    fs.writeFileSync(file, bytes);
    fs.writeFileSync(script, PY_READ);
    const got = JSON.parse(execFileSync(PYTHON, ["-I", script, file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as {
      materials: ReadMaterial[];
      objects: { name: string; materialIndex: number; materialSource: number; vertices?: number[][]; uvs?: number[][] }[];
      views: { name: string; perspective: boolean; location: number[]; direction: number[]; up: number[]; right: number[]; target: number[]; frustum: number[] }[];
      units: number;
    };
    check(got.materials.length === Object.keys(EXPECTED_MATERIALS).length, `${label} openNURBS: ${got.materials.length} materials`);
    for (const [name, want] of Object.entries(EXPECTED_MATERIALS)) {
      const m = got.materials.find((x) => x.name === name);
      check(!!m && nearVec(m.rgb, want.rgb, 0) && near(m.transparency, want.transparency, 1e-9) && m.picture === want.picture, `${label} openNURBS: "${name}" colour, transparency and picture`);
    }
    for (const o of got.objects) {
      const want = EXPECTED_OBJECT_MATERIAL[o.name];
      if (want) check(o.materialSource === 1 && got.materials[o.materialIndex]?.name === want, `${label} openNURBS: "${o.name}" takes "${want}"`);
    }
    const brick = got.objects.find((o) => o.name === "Brick box");
    const pairs: UvPoint[] = (brick?.vertices ?? []).map((at, i) => ({ at, uv: brick?.uvs?.[i] ?? [NaN, NaN] }));
    check(sameUvs(pairs, cornersOf(scaleBy(BRICK, k), uvsOf(BRICK))), `${label} openNURBS: the textured box's mesh coordinates equal the written (u, v)`);
    check(got.views.length === VIEWS.length, `${label} openNURBS: ${got.views.length} named views (${VIEWS.length} written)`);
    for (const v of VIEWS) {
      const want = expectedView(v);
      const g = got.views.find((x) => x.name === v.name);
      // positions and the frustum in the file's units; directions are unit vectors in any units
      const ok =
        !!g &&
        g.perspective === (want.projection === "perspective") &&
        nearVec(g.location, want.location.map((x) => x * k), 1e-9) &&
        nearVec(g.direction, want.direction, 1e-9) &&
        nearVec(g.up, want.up, 1e-9) &&
        nearVec(g.right, want.right, 1e-9) &&
        nearVec(g.target, want.target.map((x) => x * k), 1e-9) &&
        nearVec(g.frustum, want.frustum.map((x) => x * k), 1e-9);
      check(ok, `${label} openNURBS: view "${v.name}" equal to its camera`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- run ------------------------------------------------------------------------------------------------------

/** RHINO_OUT names a folder to keep the written files in, to open them in Rhino; left out, nothing is kept. */
const OUT_DIR = process.env.RHINO_OUT;
if (OUT_DIR) fs.mkdirSync(OUT_DIR, { recursive: true });
const MM_MODEL = modelOf(OBJECTS);

for (const version of ["8", "5", "4"] as const) {
  const label = `Rhino ${version}`;
  const bytes = await checkVersion(label, MM_MODEL, version, 1);
  if (OUT_DIR) fs.writeFileSync(path.join(OUT_DIR, `rhinoExport-rhino${version}.3dm`), bytes);
  checkWithOpenNurbs(label, bytes, 1);
}

// in metres: the far box takes the drawing past 100 m from the origin, so the file is written in metres, and the
// Rodeo reader still gives its views in millimetres
const METRE_MODEL = modelOf([...OBJECTS, FAR_OBJECT]);
const metres = await checkVersion("metres (Rhino 8)", METRE_MODEL, "8", 0.001);
check(rhino.File3dm.fromByteArray(metres)?.settings().modelUnitSystem === rhino.UnitSystem.Meters, "metres: the file's unit system is metres");
checkWithOpenNurbs("metres (Rhino 8)", metres, 0.001);

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
