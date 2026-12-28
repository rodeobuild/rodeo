// Checks the Blender reader under Node. Run from web/:
//   npx tsx packages/blend/src/blend.check.ts
// The hand-built files always run: text that isn't a .blend, a file cut short, one with no struct table,
// a damaged compressed stream, a gzip file and a header this reader can't use each give a short clause,
// and a gzip file reads through. With BLENDER set to the Blender binary
// (BLENDER=/Applications/Blender.app/Contents/MacOS/Blender) Blender builds the fixtures headless and
// prints what each holds, and the reader must match it: the default startup cube, and a scene with a
// parented, rotated and scaled cube, a child whose parent moved, every Euler order, quaternion and
// axis-angle rotations, delta transforms, a Suzanne with two material slots (one linked to the object),
// an n-gon, a modifier, a curve, a collection instance, a second collection and a linked object, saved
// uncompressed, zstd-compressed and gzip-compressed. A features file adds a keyed cube (relative shape keys), a
// textured cube (a packed PNG, a see-through material, a picture not packed) and Bezier, poly, solid and NURBS curves.
// Every public file's mesh UV sums and curve points are compared as well. Blender's own older files are read too: the ones a
// Blender install ships (SHIPPED: app templates saved by 2.80, brush assets saved by 4.3 and 4.4), each
// against what that Blender reads in it. Blender is only ever run headless on its own files.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { decompress } from "fzstd";
import { wasm } from "./index.ts";
import { blendMaterials, blendUvSums, nurbCurvePoints, nurbKnots, nurbSurfacePoints, parseBlend } from "./read.ts";
import type { Property } from "@rodeo.build/vwx/building";
import { type MeshFile, type MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import { type MeshLine, type MeshPart, type MeshView, differ, faceCount, facesOf, uvsOfPart } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

/** The message a read throws, or null when it reads. */
function thrown(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** A file of just a header and an ENDB block: it has no struct table, so it can't be read. */
function headerOnly(header: string): Uint8Array {
  const out = new Uint8Array(header.length + 32);
  out.set(bytes(header));
  out.set(bytes("ENDB"), header.length);
  return out;
}

// ---- hand-built files ------------------------------------------------------------------------

const notBlend = thrown(() => parseBlend(bytes("hello, this is not a blend file at all")));
check(notBlend === "it isn't a Blender file", `text that is not a .blend is refused: ${notBlend}`);

const cut = thrown(() => parseBlend(bytes("BLENDER-v404")));
check(cut === "it ends early", `a header with no blocks is cut short: ${cut}`);

const noDna = thrown(() => parseBlend(headerOnly("BLENDER-v404")));
check(noDna === "it has no struct table", `a file with no struct table is refused: ${noDna}`);

const noDnaGz = thrown(() => parseBlend(gzipSync(headerOnly("BLENDER-v404"))));
check(noDnaGz === "it has no struct table", `a gzip file is unpacked before it is read: ${noDnaGz}`);

const noDna5 = thrown(() => parseBlend(headerOnly("BLENDER17-01v0500")));
check(noDna5 === "it has no struct table", `Blender 5.0's longer header is recognised: ${noDna5}`);

const badZstd = thrown(() => parseBlend(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3, 4, 5, 6])));
check(badZstd === "its compressed data is damaged", `a damaged zstd stream is refused: ${badZstd}`);

const gzText = thrown(() => parseBlend(gzipSync(bytes("not a blend, zipped"))));
check(gzText === "it isn't a Blender file", `a zipped file that is not a .blend is refused: ${gzText}`);

const badHeader = thrown(() => parseBlend(bytes("BLENDER?v404 and then some more bytes to make the length")));
check(badHeader === "its header is damaged", `a header with a bad pointer size is refused: ${badHeader}`);

// ---- NURBS evaluation, from numbers worked out by hand (no Blender needed) ---------------------

const near1 = (a: number[], b: number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-3);
// the knots: nurbKnots gives Blender's count plus one spare slot, so only the first count are compared
const knotsEnd = nurbKnots(4, 4, 2).slice(0, 8).join(",");
check(knotsEnd === "0,0,0,0,1,1,1,1", `an endpoint NURBS of 4 points and order 4 has knots 0 0 0 0 1 1 1 1: ${knotsEnd}`);
const knotsPlain = nurbKnots(5, 3, 0).slice(0, 8).join(",");
check(knotsPlain === "0,1,2,3,4,5,6,7", `a plain NURBS of 5 points and order 3 has knots 0 to 7: ${knotsPlain}`);
const knotsBez = nurbKnots(4, 4, 4).slice(0, 8).join(",");
check(knotsBez === "0,0,1,1,1,2,2,2", `a Bezier-knot NURBS of 4 points and order 4 repeats its inner knots as calcknots does: ${knotsBez}`);

// three points, order 3, end points: a quadratic Bezier, resolution 2 gives 4 points at u = 0, 1/3, 2/3, 1.
// At u = 1/3 the basis is (4/9, 4/9, 1/9), so the point is (4/9) P0 + (4/9) P1 + (1/9) P2, here (0.6667, 0.8889, 0).
const flat = nurbCurvePoints([0, 0, 0, 1, 1, 2, 0, 1, 2, 0, 0, 1], 3, 2, 2) ?? [];
check(flat.length === 12 && near1(flat.slice(0, 3), [0, 0, 0]) && near1(flat.slice(9, 12), [2, 0, 0]) && near1(flat.slice(3, 6), [0.6667, 0.8889, 0]),
  `an endpoint NURBS starts and ends on its end points, and its point at u = 1/3 is the Bezier one: ${flat.slice(3, 6).map((v) => v.toFixed(4)).join(" ")}`);
// with a weight of 2 on the middle point the same u = 1/3 point is pulled to (10/13, 16/13, 0) = (0.7692, 1.2308, 0)
const weighted = nurbCurvePoints([0, 0, 0, 1, 1, 2, 0, 2, 2, 0, 0, 1], 3, 2, 2) ?? [];
check(weighted.length === 12 && near1(weighted.slice(3, 6), [0.7692, 1.2308, 0]),
  `a middle weight of 2 pulls the point at u = 1/3 as the rational Bezier says: ${weighted.slice(3, 6).map((v) => v.toFixed(4)).join(" ")}`);
const tooShort = nurbCurvePoints([0, 0, 0, 1], 4, 2, 4);
check(tooShort === null, "a NURBS spline with fewer points than its order is not evaluated");
// a surface with endpoints in both directions passes through its corner points (here a flat 4 by 4 net, weights 1, so
// the grid is the net's own plane), and every grid point stays on that plane
const net = Array.from({ length: 16 }, (_, k) => [Math.floor(k / 4), k % 4, 0, 1]).flat();
const plane = nurbSurfacePoints(net, 4, 4, 4, 4, 2, 2, 2, 2) ?? [];
const last = plane.length - 3;
check(plane.length === 8 * 8 * 3 && near1(plane.slice(0, 3), [0, 0, 0]) && near1(plane.slice(last), [3, 3, 0])
  && plane.every((_, i) => i % 3 !== 2 || Math.abs(plane[i]) < 1e-9),
  "a surface with endpoints runs from its first corner to its last, flat on its net, as a grid of resolu times pntsu points");
check(nurbSurfacePoints(net.slice(0, 8), 2, 1, 2, 2, 0, 0, 2, 2) === null && nurbSurfacePoints(net, 4, 4, 5, 4, 0, 0, 2, 2) === null,
  "a surface with a row of one point, or an order above its point count, is not evaluated");

// ---- a Blender 5.0 file built here ----------------------------------------------------------------

/**
 * The struct layouts a hand-built Blender 5.0 file uses: each struct's fields, in order, with a leading "*" for a
 * pointer and "[n]" for an array. Its DNA table is written from these, so the reader finds each field by name.
 */
const DNA5: Record<string, [string, string][]> = {
  ListBase: [["*first", "void"], ["*last", "void"]],
  UnitSettings: [["scale_length", "float"]],
  FileGlobal: [["*curscene", "Scene"]],
  Scene: [["*master_collection", "Collection"], ["unit", "UnitSettings"]],
  Collection: [["id", "ID"], ["gobject", "ListBase"], ["children", "ListBase"]],
  CollectionObject: [["*next", "CollectionObject"], ["*prev", "CollectionObject"], ["*ob", "Object"]],
  CollectionChild: [["*next", "CollectionChild"], ["*prev", "CollectionChild"], ["*collection", "Collection"]],
  ID: [["name[66]", "char"], ["*lib", "ID"]],
  Object: [
    ["id", "ID"], ["type", "short"], ["*data", "void"], ["modifiers", "ListBase"], ["constraints", "ListBase"],
    ["totcol", "short"], ["transflag", "int"], ["rotmode", "short"],
    ["loc[3]", "float"], ["dloc[3]", "float"], ["size[3]", "float"], ["dscale[3]", "float"],
    ["rot[3]", "float"], ["drot[3]", "float"], ["quat[4]", "float"], ["dquat[4]", "float"],
    ["rotAxis[3]", "float"], ["drotAxis[3]", "float"], ["rotAngle", "float"], ["drotAngle", "float"],
  ],
  Mesh: [
    ["totvert", "int"], ["totpoly", "int"], ["totloop", "int"], ["*poly_offset_indices", "int"],
    ["attribute_storage", "AttributeStorage"], ["totcol", "short"],
  ],
  AttributeStorage: [["*dna_attributes", "Attribute"], ["dna_attributes_num", "int"]],
  Attribute: [["*name", "char"], ["data_type", "short"], ["domain", "int8_t"], ["storage_type", "int8_t"], ["_pad[4]", "char"], ["*data", "AttributeArray"]],
  AttributeArray: [["*data", "void"], ["*sharing_info", "void"], ["size", "int64_t"], ["is_single", "int8_t"], ["_pad[7]", "char"]],
  ModifierData: [["*next", "ModifierData"], ["*prev", "ModifierData"], ["type", "int"], ["mode", "int"]],
  SubsurfModifierData: [["modifier", "ModifierData"], ["subdivType", "short"], ["levels", "short"], ["boundarySmooth", "short"]],
};
const BASIC_SIZE: Record<string, number> = { char: 1, int8_t: 1, short: 2, int: 4, float: 4, int64_t: 8 };

/** A field's size in bytes: a pointer is 8 (Blender 5.0 on a 64-bit build), an array is its count times its element. */
function fieldSize(decl: string, type: string, ptr = 8): number {
  const n = [...decl.matchAll(/\[(\d+)\]/g)].reduce((p, m) => p * Number(m[1]), 1);
  if (decl.includes("*")) return ptr * n;
  return (BASIC_SIZE[type] ?? structSize(type)) * n;
}

function structSize(name: string): number {
  return DNA5[name].reduce((n, [decl, type]) => n + fieldSize(decl, type), 0);
}

/** Little-endian bytes of a Blender 5.0 file, written field by field from DNA5. */
class Bytes {
  private readonly out: number[] = [];
  get length(): number {
    return this.out.length;
  }
  u8(v: number): void {
    this.out.push(v & 0xff);
  }
  uint(v: bigint, n: number): void {
    for (let i = 0; i < n; i++) this.u8(Number((v >> BigInt(8 * i)) & 0xffn));
  }
  f32(v: number): void {
    const dv = new DataView(new ArrayBuffer(4));
    dv.setFloat32(0, v, true);
    for (let i = 0; i < 4; i++) this.u8(dv.getUint8(i));
  }
  text(s: string, n: number): void {
    for (let i = 0; i < n; i++) this.u8(i < s.length ? s.charCodeAt(i) : 0);
  }
  /** one struct of the named type, its fields taken from values (missing ones are zero) */
  struct(name: string, values: Record<string, unknown> = {}): void {
    for (const [decl, type] of DNA5[name]) {
      const key = decl.replace(/^\*/, "").replace(/\[.*$/, "");
      const v = values[key];
      if (decl.includes("*")) {
        this.uint(typeof v === "bigint" ? v : 0n, 8);
      } else if (decl.includes("[")) {
        const n = [...decl.matchAll(/\[(\d+)\]/g)].reduce((p, m) => p * Number(m[1]), 1);
        if (type === "char") this.text(typeof v === "string" ? v : "", n);
        else if (type === "float") for (let i = 0; i < n; i++) this.f32(Array.isArray(v) ? (v as number[])[i] ?? 0 : 0);
        else for (let i = 0; i < n * fieldSize("", type); i++) this.u8(0);
      } else if (BASIC_SIZE[type] !== undefined) {
        const sz = BASIC_SIZE[type];
        if (type === "float") this.f32(typeof v === "number" ? v : 0);
        else this.uint(typeof v === "number" || typeof v === "bigint" ? BigInt(v) : 0n, sz);
      } else {
        this.struct(type, typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
      }
    }
  }
  /** a name, NUL-terminated */
  struct_text(s: string): void {
    for (const c of s) this.u8(c.charCodeAt(0));
    this.u8(0);
  }
  bytes(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

/**
 * A Blender 5.0 file of one cube in a scene, scaled by scale (the scene's unit scale). Its blocks have Blender 5.0's
 * 32-byte headers and 64-bit old addresses. With overlap set, the cube's attribute array and its position data sit
 * in blocks whose address ranges overlap, as Blender 5.0's writer can leave them: a reader must find each block by
 * its own address, not by a range that the other block also covers.
 */
function blend5Cube(scale: number, overlap: boolean, subsurf?: { type?: number; mode?: number; subdivType?: number; levels: number }): Uint8Array {
  const base = 0xb53c0d3b5cc0000n;
  const at = (k: number): bigint => base + BigInt(k) * 0x10n;
  const A = {
    glob: at(1), scene: at(2), master: at(3), cc: at(4), child: at(5), co: at(6), ob: at(7), me: at(8),
    attrs: at(9), posAa: at(10), corAa: at(11), poly: at(12), namePos: at(13), nameCor: at(14),
    pos: overlap ? at(9) + 0x8n : at(15), cor: at(16),
  };
  const corners = [0, 1, 3, 2, 4, 6, 7, 5, 0, 4, 5, 1, 2, 3, 7, 6, 0, 2, 6, 4, 1, 5, 7, 3];
  const verts = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]];
  const posBytes = new Bytes();
  for (const v of verts) for (const c of v) posBytes.f32(c);
  const corBytes = new Bytes();
  for (const c of corners) corBytes.uint(BigInt(c), 4);
  const polyBytes = new Bytes();
  for (let f = 0; f <= 6; f++) polyBytes.uint(BigInt(4 * f), 4);
  const strBytes = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0)).concat([0]));

  // the struct table: each type and field name once, then each struct's fields as (type, name) indices
  const names: string[] = [];
  const types: string[] = ["char", "int8_t", "short", "int", "float", "int64_t", "void"];
  const idx = (list: string[], s: string): number => {
    if (!list.includes(s)) list.push(s);
    return list.indexOf(s);
  };
  const structNames = Object.keys(DNA5);
  for (const n of structNames) idx(types, n);
  for (const n of structNames) for (const [decl, type] of DNA5[n]) {
    idx(types, type);
    idx(names, decl);
  }
  const tlen = (t: string): number => (BASIC_SIZE[t] ?? (structNames.includes(t) ? structSize(t) : t === "void" ? 1 : 0));
  const dna = new Bytes();
  const strs = (list: string[]): void => {
    for (const s of list) dna.struct_text(s);
  };
  const align = (): void => {
    while (dna.length % 4) dna.u8(0);
  };
  dna.text("SDNA", 4);
  dna.text("NAME", 4);
  dna.uint(BigInt(names.length), 4);
  strs(names);
  align();
  dna.text("TYPE", 4);
  dna.uint(BigInt(types.length), 4);
  strs(types);
  align();
  dna.text("TLEN", 4);
  for (const t of types) dna.uint(BigInt(tlen(t)), 2);
  align();
  dna.text("STRC", 4);
  dna.uint(BigInt(structNames.length), 4);
  for (const n of structNames) {
    dna.uint(BigInt(idx(types, n)), 2);
    dna.uint(BigInt(DNA5[n].length), 2);
    for (const [decl, type] of DNA5[n]) {
      dna.uint(BigInt(idx(types, type)), 2);
      dna.uint(BigInt(idx(names, decl)), 2);
    }
  }

  // the scene: a collection holding a child collection, which holds the cube
  const blocks: { code: string; addr: bigint; data: Uint8Array }[] = [];
  const add = (code: string, addr: bigint, build: (b: Bytes) => void): void => {
    const b = new Bytes();
    build(b);
    blocks.push({ code, addr, data: b.bytes() });
  };
  const raw = (code: string, addr: bigint, data: Uint8Array): void => void blocks.push({ code, addr, data });
  add("GLOB", A.glob, (b) => b.struct("FileGlobal", { curscene: A.scene }));
  add("SC\0\0", A.scene, (b) => b.struct("Scene", { master_collection: A.master, unit: { scale_length: scale } }));
  add("GR\0\0", A.master, (b) => b.struct("Collection", { children: { first: A.cc, last: A.cc } }));
  add("DATA", A.cc, (b) => b.struct("CollectionChild", { collection: A.child }));
  add("GR\0\0", A.child, (b) => b.struct("Collection", { id: { name: "GRChild" }, gobject: { first: A.co, last: A.co } }));
  add("DATA", A.co, (b) => b.struct("CollectionObject", { ob: A.ob }));
  add("OB\0\0", A.ob, (b) =>
    b.struct("Object", {
      id: { name: "OBCube" }, type: 1, data: A.me, size: [1, 1, 1], dscale: [1, 1, 1], quat: [1, 0, 0, 0], dquat: [1, 0, 0, 0],
      modifiers: subsurf ? { first: at(17), last: at(17) } : {},
    }),
  );
  if (subsurf) add("DATA", at(17), (b) => b.struct("SubsurfModifierData", { modifier: { type: subsurf.type ?? 1, mode: subsurf.mode ?? 1 }, subdivType: subsurf.subdivType ?? 0, levels: subsurf.levels }));
  add("ME\0\0", A.me, (b) =>
    b.struct("Mesh", {
      totvert: 8, totpoly: 6, totloop: 24, poly_offset_indices: A.poly,
      attribute_storage: { dna_attributes: A.attrs, dna_attributes_num: 2 },
    }),
  );
  add("DATA", A.attrs, (b) => {
    b.struct("Attribute", { name: A.namePos, data_type: 7, domain: 0, storage_type: 0, data: A.posAa });
    b.struct("Attribute", { name: A.nameCor, data_type: 3, domain: 3, storage_type: 0, data: A.corAa });
  });
  add("DATA", A.posAa, (b) => b.struct("AttributeArray", { data: A.pos, size: 8n }));
  add("DATA", A.corAa, (b) => b.struct("AttributeArray", { data: A.cor, size: 24n }));
  raw("DATA", A.poly, polyBytes.bytes());
  raw("DATA", A.namePos, strBytes("position"));
  raw("DATA", A.nameCor, strBytes(".corner_vert"));
  raw("DATA", A.pos, posBytes.bytes());
  raw("DATA", A.cor, corBytes.bytes());
  raw("DNA1", at(20), dna.bytes());

  // the file: its header, then each block with its 32-byte header, then ENDB
  const file = new Bytes();
  for (const c of "BLENDER17-01v0500") file.u8(c.charCodeAt(0));
  for (const bl of blocks) {
    for (let i = 0; i < 4; i++) file.u8((bl.code + "\0\0\0\0").charCodeAt(i) & 0xff);
    file.uint(0n, 4);
    file.uint(bl.addr, 8);
    file.uint(BigInt(bl.data.length), 8);
    file.uint(1n, 8);
    for (const b of bl.data) file.u8(b);
  }
  for (const c of "ENDB") file.u8(c.charCodeAt(0));
  for (let i = 0; i < 28; i++) file.u8(0);
  return file.bytes();
}

// a Blender 5.0 file built here: a cube comes in whole, with its faces, bounds and scene scale, whether or not
// its attribute array's address range overlaps another block's
for (const overlap of [false, true]) {
  const label = overlap ? "its blocks' address ranges overlap" : "its blocks are apart";
  let m: MeshFile;
  try {
    m = parseBlend(blend5Cube(1, overlap));
  } catch (e) {
    check(false, `a Blender 5.0 cube (${label}) reads: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of m.parts) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], f[i + k]);
    hi[k] = Math.max(hi[k], f[i + k]);
  }
  const faces = m.parts.reduce((n, p) => n + faceCount(p), 0);
  check(m.parts.length === 1 && m.parts[0].name === "Cube" && faces === 6, `a Blender 5.0 cube (${label}): one part, Cube, 6 faces: ${m.parts.length} parts, ${faces} faces`);
  check(lo.every((v) => Math.abs(v + 1) < 1e-6) && hi.every((v) => Math.abs(v - 1) < 1e-6), `a Blender 5.0 cube (${label}): its positions are the unit cube's corners`);
  check(m.frame?.mm === 1000 && Object.keys(m.skipped).length === 0, `a Blender 5.0 cube (${label}): a unit of 1000 mm, nothing left out`);
}
const scaled = parseBlend(blend5Cube(0.001, false));
check(scaled.frame?.mm === 1, `a Blender 5.0 scene with a unit scale of 0.001 is 1 mm to a unit: ${scaled.frame?.mm}`);

// a Subdivision Surface on in the viewport is applied at its viewport level, and no longer counted as left out
{
  await wasm.use(readFileSync(new URL("../blend.wasm", import.meta.url)));
  for (const [what, modifier, faces, left] of [
    ["at level 2", { levels: 2 }, 96, 0],
    ["switched off in the viewport", { levels: 2, mode: 2 }, 6, 1],
    ["that only splits faces (simple)", { levels: 2, subdivType: 1 }, 6, 1],
    ["that is another modifier", { levels: 2, type: 5 }, 6, 1],
  ] as const) {
    const file = blend5Cube(1, false, modifier);
    const m = parseBlend(file);
    const d = differ(wasm.strict(0, [file]), m);
    const got = m.parts.reduce((n, p) => n + faceCount(p), 0);
    check(!d && got === faces && (m.skipped["unapplied modifier"] ?? 0) === left, `a cube with a Subdivision Surface ${what}: ${faces} faces, ${left} modifier left out, in both readers (got ${got}, ${JSON.stringify(m.skipped)}${d ? `, ${d}` : ""})`);
  }
}

// ---- Blender's own files -----------------------------------------------------------------------

/** One part of an object as Blender has it: a colour, or a picture (its image's bytes' SHA-1 and its UV stats), and a see-through share. */
interface TruthPart {
  colour: number[] | null;
  texture: string | null;
  opacity: number | null;
  /** count, sum of u, sum of v, min and max of u, min and max of v over the textured corners; null when not textured */
  uv: number[] | null;
}

/** Blender's ground truth for one file: its mesh objects by name, what it leaves out, and its curves' evaluated points. */
interface Truth {
  /** a hair object's curves, each as its points in world space, in the order the file gives them (checked to 1e-6) */
  hair_curves?: number[][][];
  /** the drawn NURBS surfaces by object name: their quads, their distinct points (world space, Blender's to_mesh) and bounds */
  surfaces?: Record<string, { faces: number; points: number[][]; bbox: number[][]; area?: number }>;
  objects: Record<
    string,
    {
      faces: number;
      bbox: number[][];
      parts: TruthPart[];
      group: string | null;
      unapplied: boolean;
      /** hidden in Blender (its viewport flag, or no visible base in the view layer): its parts come in on the hidden class */
      hidden: boolean;
      /** the custom properties of the object, and of its mesh data: kind and value, as Blender has them */
      props: Record<string, [string, unknown]>;
      data_props: Record<string, [string, unknown]>;
    }
  >;
  /** the loose edges (edges no face uses) of the file's meshes, in total */
  loose_edges: number;
  /** each camera (not panoramic): whether it is the scene's active one, its place, axes and frame edges */
  cameras: { name: string; active: boolean; projection: "perspective" | "parallel"; location: number[]; direction: number[]; up: number[]; right: number[]; edges: number[]; clip: number; mm: number }[];
  skipped: Record<string, number>;
  mm: number;
  lines: { splines: number; points: number; bbox: number[][] | null; coords: number[][] };
  /** each lamp Blender reads (not area lights), with the values the reader's MeshLight holds */
  lights: { name: string; kind: string; on: boolean; at: number[]; brightness: number; color: number[]; direction?: number[]; spread?: number; beam?: number }[];
  /** each material in the file, as Blender has it: blend mode, cutoff, render method and Principled values */
  materials: { name: string; blend: string; cutoff: number; render: string | null; alpha: number | null; roughness: number | null; metallic: number | null }[];
  /** each mesh's UVMap: its corner count and the sums of u and v */
  uvsums: Record<string, number[]>;
}

/** What Blender's script prints: the truth for each fixture, and for each file it was given to open. */
interface Fixtures {
  default: Truth;
  scene: Truth;
  big: Truth;
  big_faces: number;
  features: Truth;
  /** the surfaces file: NURBS surfaces of several sizes, flags, weights and placings, and a one-row circle */
  surfaces: Truth;
  /** the bevel file: round bevels, extrusions and the solids counted (fills, a bevel with an extrusion, objects) */
  bevel: Truth;
  /** the profile file: curves whose bevel is a profile (Curve.bevel_mode PROFILE), drawn as Blender's solids */
  profile: Truth;
  /** the hair file: a hair object's three curves, as polylines in world space */
  hair: Truth;
  files: Record<string, Truth | { error: string }>;
  /** the batch 14 object scene: loose edges, colour attributes, more than 64 colours, custom properties and object kinds */
  b14: Truth;
  /** Blender's Object.type numbers by name (its own enum), for the reader's constants */
  enum: Record<string, number>;
}

/** Blender's script: builds the fixtures in the folder it is given, and prints their ground truth as one JSON line. */
/** the side of a square grid of just over a million faces, where imports used to refuse a file */
const BIG_SIDE = 1010;

const GEN_PY = String.raw`import bpy, bmesh, gzip, hashlib, json, math, mathutils, os, sys

OUT = sys.argv[sys.argv.index("--") + 1]
os.makedirs(OUT, exist_ok=True)
TRUTH = {}


def applied(ob):
    # the Subdivision Surface the reader applies: the first modifier on in the viewport, when it is a Catmull-Clark one
    m = next((m for m in ob.modifiers if m.show_viewport), None)
    ok = m is not None and m.type == 'SUBSURF' and m.subdivision_type == 'CATMULL_CLARK' and m.levels >= 1
    if ok:
        # the reader places the refined points, not Blender's limit surface (in this run only; nothing is saved)
        m.use_limit_surface = False
    return m if ok else None


def shown_mesh(ob):
    # the mesh as the reader draws it: subdivided where a Subdivision Surface is applied, else the base mesh
    if applied(ob) is None:
        return ob.data
    return ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()


def bbox(ob):
    # the vertices the faces use: a loose vertex is not drawn, so it does not count
    if applied(ob) is not None:
        me = shown_mesh(ob)
        wm = ob.matrix_world if ob.visible_get() else ob.matrix_basis
        pts = [wm @ me.vertices[v].co for p in me.polygons for v in p.vertices]
        return [[min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]]
    used = sorted({v for p in ob.data.polygons for v in p.vertices})
    # an object hidden in Blender is not evaluated, so its matrix_world is not synced in a background run: its basis is its place (no parent here)
    wm = ob.matrix_world if ob.visible_get() else ob.matrix_basis
    if ob.data.shape_keys is not None and len(ob.modifiers) == 0:
        # shape keys at their current values, as Blender evaluates them (no modifier is run here)
        ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
        me = ev.to_mesh()
        pts = [wm @ me.vertices[v].co for v in used]
        ev.to_mesh_clear()
    else:
        pts = [wm @ ob.data.vertices[v].co for v in used]
    return [[min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]]


def curve_shaped(cu):
    # a bevel object or taper object shapes the curve: the curve is drawn as its line, and counted
    return cu.bevel_object is not None or cu.taper_object is not None


def fill_2d(cu):
    # a flat curve's fill (FRONT, BACK or BOTH) with no bevel, extrusion or bevel object, every spline closed: Blender
    # makes its region as faces, and the reader does the same
    return cu.dimensions == '2D' and cu.fill_mode in ('FRONT', 'BACK', 'BOTH') and not (cu.bevel_depth > 0 or cu.extrude > 0) and not curve_shaped(cu) and len(cu.splines) > 0 and all(s.use_cyclic_u for s in cu.splines)


def solid_drawn(cu):
    # a solid the reader makes: a round or profile bevel, an extrusion, or both, with any fill (the whole loop, its HALF,
    # FRONT or BACK part, and on a flat curve the fill's faces at the bevel's top and bottom), on a curve with no bevel
    # object or taper object
    if curve_shaped(cu) or cu.bevel_mode not in ('ROUND', 'PROFILE') or not (cu.bevel_depth > 0 or cu.extrude > 0):
        return False
    # a point's radius or tilt (not its default 1 and 0) scales or turns the profile along the spline, which the reader does not make
    if any(p.radius != 1.0 or p.tilt != 0.0 for s in cu.splines for p in (s.bezier_points if s.type == 'BEZIER' else s.points)):
        return False
    return len(cu.splines) > 0 and all(s.type in ('BEZIER', 'POLY', 'NURBS') for s in cu.splines)


def object_bevel_drawn(cu):
    # a bevel object's solid (bevel_mode OBJECT, no taper object): the bevel object's own points are the profile, so the bevel
    # object is a curve with no bevel or extrusion of its own and no point with a radius or tilt, and the curve is the same
    bo = cu.bevel_object
    if bo is None or cu.taper_object is not None or cu.bevel_mode != 'OBJECT' or bo.type != 'CURVE':
        return False
    bd = bo.data
    if bd.extrude != 0 or bd.bevel_depth != 0 or len(bd.splines) == 0 or len(cu.splines) == 0:
        return False
    for c in (bd, cu):
        if not all(s.type in ('BEZIER', 'POLY', 'NURBS') for s in c.splines):
            return False
        if any(s.type == 'NURBS' and s.point_count_v > 1 for s in c.splines):
            return False
        if any(p.radius != 1.0 or p.tilt != 0.0 for s in c.splines for p in (s.bezier_points if s.type == 'BEZIER' else s.points)):
            return False
    return True


def surface_drawn(cu):
    # a surface object is drawn as the quads of its grid when every spline is a NURBS spline with more than one row of
    # points; a spline with one row is a line in Blender, which the reader counts as "curve or surface" with the object
    return len(cu.splines) > 0 and all(s.type == 'NURBS' and s.point_count_v > 1 for s in cu.splines)


def curve_points(ob):
    # the points Blender evaluates for a curve: a converted copy's vertices, in world space; the copy is removed
    dup = ob.copy()
    dup.data = ob.data.copy()
    # the base curve, as the reader draws it: a modifier (a Solidify, say) is counted with the object, not evaluated
    dup.modifiers.clear()
    dup.data.bevel_depth = 0.0
    dup.data.extrude = 0.0
    dup.data.bevel_object = None
    dup.data.taper_object = None
    bpy.context.scene.collection.objects.link(dup)
    bpy.ops.object.select_all(action='DESELECT')
    dup.select_set(True)
    bpy.context.view_layer.objects.active = dup
    bpy.ops.object.convert(target='MESH')
    pts = [dup.matrix_world @ v.co for v in dup.data.vertices]
    me = dup.data
    bpy.data.objects.remove(dup, do_unlink=True)
    bpy.data.meshes.remove(me)
    return [[p[0], p[1], p[2]] for p in pts]


def surface_of(m):
    # a material's surface as the reader is to find it: its picture (the Image Texture node its Base Color is linked to),
    # its colour (the Principled base colour, else the viewport colour) and its alpha when the Alpha input is not linked
    out = {"image": None, "colour": None, "alpha": None}
    if m is None:
        return out
    if m.node_tree is not None:
        for n in m.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                bc = n.inputs['Base Color']
                c = bc.default_value
                out["colour"] = [srgb(c[0]), srgb(c[1]), srgb(c[2])]
                if bc.is_linked and bc.links[0].from_node.type == 'TEX_IMAGE' and bc.links[0].from_node.image is not None:
                    out["image"] = bc.links[0].from_node.image
                al = n.inputs['Alpha']
                # an opaque material is drawn solid, so its Alpha is not a see-through share
                if not al.is_linked and al.default_value < 1 and m.blend_method != 'OPAQUE':
                    out["alpha"] = round(float(al.default_value), 6)
                break
    if out["colour"] is None:
        d = m.diffuse_color
        out["colour"] = [srgb(d[0]), srgb(d[1]), srgb(d[2])]
    return out


def modifiers_of(ob):
    # the modifiers the file has: a file before 2.92 has none of Blender's geometry nodes modifiers, and a file
    # before 4.1 has no 'Auto Smooth' one, which Blender adds on load when it upgrades the mesh's smooth-by-angle flag
    def added_on_load(m):
        if m.type != 'NODES':
            return False
        return bpy.data.version < (2, 92, 0) or (bpy.data.version < (4, 1, 0) and m.node_group is not None and m.node_group.name == 'Auto Smooth')
    return sum(1 for m in ob.modifiers if not added_on_load(m) and m != applied(ob))


def holders_of(scene):
    # the collection each object is grouped by, walked as the reader walks the scene: depth first from
    # the scene collection, an object held by two collections taking the first one reached
    holder, seen = {}, set()
    def visit(coll, name, depth):
        if coll.name in seen or depth > 64:
            return
        seen.add(coll.name)
        for ob in coll.objects:
            holder.setdefault(ob.name, name)
        for ch in coll.children:
            visit(ch, ch.name, depth + 1)
    visit(scene.collection, "", 0)
    return holder


def srgb(c):
    # Blender's values are linear; the sRGB transfer curve, clamped to 0..1
    c = min(1.0, max(0.0, c))
    v = 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055
    return min(1.0, max(0.0, v))


def q31(v):
    # the reader's colour: a channel quantised to 32 levels (Math.round(v * 31) / 31)
    v = min(1.0, max(0.0, v))
    return math.floor(v * 31 + 0.5) / 31


def face_colours(me):
    # each face's colour from the active colour layer (else the first): the average of its corners' sRGB colours, quantised;
    # None where a face has fewer than three corners or the mesh has no colour layer; "too many" past 64 colours
    ca = me.color_attributes
    if len(ca) == 0:
        return None
    layer = ca.active_color if ca.active_color is not None else ca[0]
    out = []
    for p in me.polygons:
        if len(p.loop_indices) < 3:
            out.append(None)
            continue
        acc = [0.0, 0.0, 0.0]
        for li in p.loop_indices:
            if layer.domain == 'POINT':
                v = layer.data[me.loops[li].vertex_index]
            elif layer.domain == 'CORNER':
                v = layer.data[li]
            else:
                v = layer.data[p.index]
            if layer.data_type == 'BYTE_COLOR':
                c = [float(x) for x in v.color_srgb][:3]
            else:
                c = [srgb(float(x)) for x in v.color][:3]
            for k in range(3):
                acc[k] += c[k]
        n = len(p.loop_indices)
        out.append(tuple(q31(acc[k] / n) for k in range(3)))
    if len(set(out) - {None}) > 64:
        return "too many"
    return out


def loose_count(me):
    # edges no face uses (each edge once)
    used = set()
    for p in me.polygons:
        used.update(tuple(sorted(k)) for k in p.edge_keys)
    # an edge from a vertex to itself draws nothing, so the reader does not take it
    return sum(1 for e in me.edges if e.vertices[0] != e.vertices[1] and tuple(sorted(e.vertices)) not in used)


def none_props(idb):
    # custom properties Blender's Python gives as None: a kind Object Info does not show, so the reader leaves them out
    return sum(1 for k in idb.keys() if not (k.startswith('_') or k.startswith('cycles')) and idb[k] is None)

def props_truth(idb):
    # an ID's custom properties, as Blender has them: kind and value (arrays and groups described)
    out = {}
    for k in idb.keys():
        if k.startswith('_') or k.startswith('cycles'):
            continue
        v = idb[k]
        # a value Blender's Python gives as None is a kind Object Info does not show (the reader leaves it out, as another kind)
        if v is None:
            continue
        if isinstance(v, bool):
            out[k] = ['boolean', v]
        elif isinstance(v, int):
            out[k] = ['integer', v]
        elif isinstance(v, float):
            out[k] = ['number', v]
        elif isinstance(v, str):
            out[k] = ['text', v]
        elif hasattr(v, 'to_list'):
            out[k] = ['array', [float(x) if isinstance(x, float) else x for x in v.to_list()]]
        elif hasattr(v, 'to_dict'):
            out[k] = ['group', sorted(v.to_dict().keys())]
        else:
            out[k] = ['other', str(v)]
    return out


def camera_truth(scene):
    # each camera (not panoramic): where it is, its axes, and its frame's edges, measured by Blender's own
    # world_to_camera_view at depth one (a perspective frame) or as its extent (an orthographic one), in camera units
    from bpy_extras.object_utils import world_to_camera_view
    out = []
    mm = scene.unit_settings.scale_length * 1000
    for ob in scene.objects:
        if ob.type != 'CAMERA' or ob.data.type == 'PANO':
            continue
        m = ob.matrix_world
        m3 = m.to_3x3()
        X = mathutils.Vector(m3.col[0]).normalized()
        Y = mathutils.Vector(m3.col[1]).normalized()
        Z = mathutils.Vector(m3.col[2]).normalized()
        loc = m.to_translation()
        def frame(u, v, d):
            return world_to_camera_view(scene, ob, loc - Z * d + X * u + Y * v)
        d = 1.0
        x0, x1 = frame(0, 0, d).x, frame(1, 0, d).x
        y0, y1 = frame(0, 0, d).y, frame(0, 1, d).y
        bx, by = x1 - x0, y1 - y0
        ul, ur = (0 - x0) / bx, (1 - x0) / bx
        vb, vt = (0 - y0) / by, (1 - y0) / by
        out.append({
            "name": ob.name,
            "active": scene.camera is not None and scene.camera.name == ob.name,
            "projection": "parallel" if ob.data.type == 'ORTHO' else "perspective",
            "location": [float(loc[i]) * mm for i in range(3)],
            "direction": [float(-Z[i]) for i in range(3)],
            "up": [float(Y[i]) for i in range(3)],
            "right": [float(X[i]) for i in range(3)],
            # the edges in camera units at depth one (a perspective frame; an orthographic frame is its extent)
            "edges": [min(ul, ur), max(ul, ur), min(vb, vt), max(vb, vt)],
            "clip": float(ob.data.clip_start),
            "mm": mm,
        })
    return out


def slot_material(ob, idx):
    if not ob.material_slots:
        return None
    return ob.material_slots[min(idx, len(ob.material_slots) - 1)].material


def materials_truth():
    # every material in the file: its blend mode, cutoff and render method, and its Principled Alpha, Roughness and Metallic
    out = []
    # materials with no users (and no fake user) are not saved in a file, so they are not in it
    for m in bpy.data.materials:
        if m.users == 0:
            continue
        # grease pencil styles (Dots Stroke and the like) are not mesh materials: Blender adds them on load to older files
        if m.is_grease_pencil:
            continue
        rec = {"name": m.name, "blend": m.blend_method, "cutoff": float(m.alpha_threshold),
               "render": getattr(m, 'surface_render_method', None), "alpha": None, "roughness": None, "metallic": None}
        if m.node_tree is not None:
            for n in m.node_tree.nodes:
                if n.type == 'BSDF_PRINCIPLED':
                    for key, name in (("alpha", "Alpha"), ("roughness", "Roughness"), ("metallic", "Metallic")):
                        sk = n.inputs[name]
                        if not sk.is_linked:
                            rec[key] = float(sk.default_value)
                    break
        out.append(rec)
    return out


def truth(scene):
    # placed objects, lamps included, at their world matrices as Blender now has them
    bpy.context.view_layer.update()
    objs, skipped = {}, {}
    lines = []
    spline_count = [0]
    def bump(k, n=1):
        skipped[k] = skipped.get(k, 0) + n
    mesh_obs = []
    surfs_drawn = []
    solids_drawn = []
    hair_curves = []
    lights = []
    seen_images = {"unpacked": set(), "notpng": set()}
    for ob in scene.objects:
        if ob.library is not None:
            bump("linked object")
            continue
        if ob.type == 'MESH':
            # geometry nodes came in 2.92, so a file before that can't have one in it: Blender adds one on load
            # when it upgrades the file (the 2.82 demo's station and letterbox), and the file itself has none
            if modifiers_of(ob) > 0:
                bump("unapplied modifier")
            mesh_obs.append(ob)
        elif ob.type == 'CURVE':
            # a Bezier or poly spline set is drawn as its evaluated points; a NURBS spline with one row is a line, counted
            # once with the object. A round bevel or extrusion the reader makes is drawn as Blender's to_mesh; a bevel or
            # taper object keeps the curve's line and is counted; any other solid is counted and not drawn
            cd = ob.data
            spline_ok = all(s.type in ('BEZIER', 'POLY', 'NURBS') for s in cd.splines) and not any(s.type == 'NURBS' and s.point_count_v > 1 for s in cd.splines)
            if not spline_ok:
                bump("curve or surface")
            elif solid_drawn(cd):
                solids_drawn.append(ob)
            elif object_bevel_drawn(cd):
                # a bevel object's solid (Blender's to_mesh) with the curve's own line, as a curve shaped by another object keeps it
                solids_drawn.append(ob)
                lines.append(curve_points(ob))
                spline_count[0] += len(cd.splines)
            elif curve_shaped(cd):
                if cd.bevel_object is not None:
                    bump("bevel object")
                if cd.taper_object is not None:
                    bump("taper object")
                lines.append(curve_points(ob))
                spline_count[0] += len(cd.splines)
            elif cd.bevel_depth > 0 or cd.extrude > 0:
                bump("curve or surface")
            elif fill_2d(cd):
                # the fill's faces (Blender's to_mesh) and the outline line
                solids_drawn.append(ob)
                lines.append(curve_points(ob))
                spline_count[0] += len(cd.splines)
            else:
                lines.append(curve_points(ob))
                spline_count[0] += len(cd.splines)
        elif ob.type == 'CURVES':
            # a hair object's curves: each with two or more points is a polyline through its points in world space;
            # a curve with one point is counted, and no line is drawn for it
            hc = ob.data
            drawn = 0
            for cv in hc.curves:
                if cv.points_length < 2:
                    bump("hair curve with one point")
                    continue
                lines.append([[float(c) for c in (ob.matrix_world @ hc.points[k].position)] for k in range(cv.first_point_index, cv.first_point_index + cv.points_length)])
                drawn += 1
            spline_count[0] += drawn
            if drawn:
                hair_curves.extend(lines[-drawn:])
        elif ob.type in ('SPEAKER', 'LIGHT_PROBE', 'LATTICE', 'ARMATURE'):
            bump({'SPEAKER': 'speaker', 'LIGHT_PROBE': 'light probe', 'LATTICE': 'lattice', 'ARMATURE': 'armature'}[ob.type])
        elif ob.type == 'CAMERA' and ob.data.type == 'PANO':
            bump("panoramic camera")
        elif ob.type == 'EMPTY' and ob.field is not None and ob.field.type != 'NONE':
            bump("force field")
        elif ob.type == 'SURFACE':
            if surface_drawn(ob.data):
                surfs_drawn.append(ob)
            else:
                bump("curve or surface")
        elif ob.type == 'FONT':
            bump("text")
        elif ob.type == 'META':
            # each element of a metaball is counted, as the reader counts them
            n = len(ob.data.elements)
            if n:
                bump("metaball element", n)
            else:
                bump("metaball")
        elif ob.type in ('GPENCIL', 'GREASEPENCIL'):
            bump("grease pencil")
        elif ob.type == 'EMPTY' and ob.instance_type == 'COLLECTION' and ob.instance_collection is not None:
            bump("collection instance")
        elif ob.type == 'LIGHT':
            la = ob.data
            if len(ob.constraints) > 0:
                bump("unapplied constraint")
            elif la.type == 'AREA':
                bump("area light")
            else:
                # the evaluated object's matrix (a hidden lamp is not evaluated, so its basis): the original's is not synced in a background run
                m = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).matrix_world if ob.visible_get() else ob.matrix_basis
                rec = {"name": ob.name, "kind": "point" if la.type == 'POINT' else "spot" if la.type == 'SPOT' else "directional",
                       "at": [float(m.translation[i]) for i in range(3)], "brightness": float(la.energy) if la.energy <= 10 else 1.0,
                       "color": [float(c) for c in la.color]}
                rec["on"] = bool(ob.visible_get())
                if la.type in ('SUN', 'SPOT'):
                    d = m.to_3x3() @ mathutils.Vector((0, 0, -1))
                    rec["direction"] = [float(d[0]), float(d[1]), float(d[2])]
                if la.type == 'SPOT':
                    rec["spread"] = float(la.spot_size)
                    rec["beam"] = float(la.spot_size * (1 - la.spot_blend))
                lights.append(rec)
    # a mesh with no faces has nothing to draw, so it is not an object here
    drawn = [ob for ob in mesh_obs if len(ob.data.polygons) > 0]
    holders = holders_of(scene)
    distinct = set(holders.get(ob.name, "") for ob in drawn)
    for ob in drawn:
        # one part per material, as the reader makes them; a textured material's part has its picture and UVs instead of a colour
        n_none = none_props(ob) + none_props(ob.data)
        if n_none:
            bump("custom property of another kind", n_none)
        qs = face_colours(ob.data)
        if qs == "too many":
            bump("colour attribute with too many colours")
        used = {}
        uv_layer = ob.data.uv_layers[0] if len(ob.data.uv_layers) else None
        uv_per_mat = {}
        for p in ob.data.polygons:
            m = slot_material(ob, p.material_index)
            key = m.name if m else ""
            surf = surface_of(m)
            img = surf["image"]
            tex = None
            if img is not None:
                if img.packed_file is None:
                    seen_images["unpacked"].add(img.name)
                else:
                    data = bytes(img.packed_file.data)
                    if data[:4] != b"\x89PNG" and data[:3] != b"\xff\xd8\xff":
                        seen_images["notpng"].add(img.name)
                    else:
                        tex = hashlib.sha1(data).hexdigest()
            # a face's colour attribute colours it unless its material shows a picture (and a UV map places it)
            textured_face = tex is not None and uv_layer is not None
            q = None if (textured_face or qs is None or qs == "too many") else qs[p.index]
            pk = (key, q)
            if pk not in used:
                colour = list(q) if q is not None else (None if tex else surf["colour"])
                used[pk] = {"colour": colour, "texture": tex, "opacity": surf["alpha"], "uv": []}
            if tex and uv_layer is not None:
                for li in p.loop_indices:
                    uv = uv_layer.data[li].uv
                    used[pk]["uv"].append([float(uv[0]), float(uv[1])])
        parts = []
        for entry in used.values():
            uvs = entry["uv"]
            stats = None
            if entry["texture"] is not None and uvs:
                us = [u[0] for u in uvs]
                vs = [u[1] for u in uvs]
                stats = [len(uvs), sum(us), sum(vs), min(us), max(us), min(vs), max(vs)]
            parts.append({"colour": entry["colour"], "texture": entry["texture"], "opacity": entry["opacity"], "uv": stats})
        group = holders.get(ob.name, "")
        objs[ob.name] = {
            "faces": len(shown_mesh(ob).polygons),
            "bbox": bbox(ob),
            "parts": parts,
            "hidden": not ob.visible_get(),
            "props": props_truth(ob),
            "data_props": props_truth(ob.data),
            "group": group if len(distinct) >= 2 and group and bpy.data.version >= (2, 80, 0) else None,
            "unapplied": modifiers_of(ob) > 0,
        }
    # each drawn surface's evaluated mesh (Blender's to_mesh): its quads, and its vertices in world space
    surfaces = {}
    for ob in surfs_drawn + solids_drawn:
        # the base object, its modifiers cleared on a copy (the reader counts a modifier and draws the base)
        base = ob.copy()
        base.data = ob.data.copy()
        base.modifiers.clear()
        scene.collection.objects.link(base)
        ev = base.evaluated_get(bpy.context.evaluated_depsgraph_get())
        me = ev.to_mesh()
        pts = [[float(c) for c in (ev.matrix_world @ v.co)] for v in me.vertices]
        if pts:
            # a flat fill's area is checked (its faces are planar); a surface's quads may not be, and Blender measures those differently
            # its area in world space (Blender's polygon.area is in the object's own space, so a scaled fill would differ)
            def world_area(polys=me.polygons, mesh=me, m=ev.matrix_world):
                total = 0.0
                for pg in polys:
                    vs = [m @ mesh.vertices[i].co for i in pg.vertices]
                    for k in range(1, len(vs) - 1):
                        total += 0.5 * (vs[k] - vs[0]).cross(vs[k + 1] - vs[0]).length
                return total
            area = {"area": float(world_area())} if ob in solids_drawn and fill_2d(ob.data) else {}
            surfaces[ob.name] = {"faces": len(me.polygons), "points": pts, **area,
                                 "bbox": [[min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]]}
        elif ob in surfs_drawn:
            # Blender evaluates a surface with Bezier knots and no endpoint in some direction to no points at all
            bump("empty surface")
        ev.to_mesh_clear()
        cu_copy = base.data
        bpy.data.objects.remove(base, do_unlink=True)
        bpy.data.curves.remove(cu_copy)
    for name in seen_images["unpacked"]:
        bump("texture image not saved in the file")
    for name in seen_images["notpng"]:
        bump("texture image not in PNG or JPEG")
    pts = [p for line in lines for p in line]
    bb = None if not pts else [[min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]]
    # every curve point, sorted, so the reader's points can be matched one to one whatever order they come in
    coords = sorted([float(c) for c in p] for p in pts)
    # each mesh's UVMap, summed: its corner count and the sums of u and v (the reader's first UV map, by name)
    uvsums = {}
    for ob in mesh_obs:
        uvl = ob.data.uv_layers.get("UVMap")
        if uvl is None:
            continue
        uvsums[ob.name] = [float(len(ob.data.loops)), float(sum(d.uv[0] for d in uvl.data)), float(sum(d.uv[1] for d in uvl.data))]
    return {"lights": lights, "materials": materials_truth(), "objects": objs, "surfaces": surfaces, "uvsums": uvsums, "skipped": skipped, "mm": round(scene.unit_settings.scale_length * 1000, 9),
            "loose_edges": sum(loose_count(o.data) for o in scene.objects if o.type == 'MESH'), "cameras": camera_truth(scene),
            "lines": {"splines": spline_count[0], "points": len(pts), "bbox": bb, "coords": coords}, "hair_curves": hair_curves}


def put(ob, coll):
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    coll.objects.link(ob)
    return ob


def cube_mesh(name, size=1.0):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=size)
    bm.to_mesh(me)
    bm.free()
    return me


def make_mat(name, rgb):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value = (rgb[0], rgb[1], rgb[2], 1.0)
    m.diffuse_color = (0.5, 0.5, 0.5, 1.0)
    return m


# 1. the startup cube, as it is
bpy.ops.wm.read_factory_settings(use_empty=False)
scene = bpy.context.scene
TRUTH["default"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "default.blend"), compress=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "default_z.blend"), compress=True)

# 2. a library file to link an object from
bpy.ops.wm.read_factory_settings(use_empty=True)
lib_ob = bpy.data.objects.new("LinkedCube", cube_mesh("LinkedCubeMesh", 2.0))
bpy.context.scene.collection.objects.link(lib_ob)
lib_ob.location = (10, 10, 0)
LIB = os.path.join(OUT, "lib.blend")
bpy.ops.wm.save_as_mainfile(filepath=LIB, compress=False)

# 3. the scene
bpy.ops.wm.read_factory_settings(use_empty=False)
scene = bpy.context.scene
main = scene.collection.children["Collection"]
bpy.data.objects.remove(bpy.data.objects["Cube"], do_unlink=True)

parent = put(bpy.data.objects.new("Parent", None), main)
parent.empty_display_type = 'PLAIN_AXES'
parent.location = (5, -2, 1)

root = put(bpy.data.objects.new("Root", None), main)
root.empty_display_type = 'PLAIN_AXES'
root.location = (0, 0, 0.5)
root.rotation_euler = (0, 0, 0.2)
parent.parent = root

cube = put(bpy.data.objects.new("Cube", cube_mesh("CubeMesh")), main)
cube.parent = parent
cube.location = (1, 0, 0)
cube.rotation_euler = (math.radians(10), 0, math.radians(30))
cube.scale = (2, 1, 0.5)

# a child whose parent inverse holds the parent's pose from when it was parented, then the parent moves
child = put(bpy.data.objects.new("Child", cube_mesh("ChildMesh", 0.5)), main)
child.parent = parent
bpy.context.view_layer.update()
child.matrix_parent_inverse = parent.matrix_world.inverted()
child.location = (0, 0, 1)
parent.location = (6, 0, 2)
parent.rotation_euler = (0, 0, 0.5)

order = put(bpy.data.objects.new("Order", cube_mesh("OrderMesh")), main)
order.location = (-8, -8, 0)
order.rotation_mode = 'XZY'
order.rotation_euler = (0.4, 0.9, -0.3)

quat = put(bpy.data.objects.new("Quat", cube_mesh("QuatMesh")), main)
quat.location = (-8, 8, 2)
quat.rotation_mode = 'QUATERNION'
quat.rotation_quaternion = (0.9239, 0.3827, 0.0, 0.0)

axis = put(bpy.data.objects.new("Axis", cube_mesh("AxisMesh")), main)
axis.location = (8, 8, 0)
axis.rotation_mode = 'AXIS_ANGLE'
axis.rotation_axis_angle = (0.7, 0.5, 0.5, 0.2)

delta = put(bpy.data.objects.new("Delta", cube_mesh("DeltaMesh")), main)
delta.location = (-2, 2, 0)
delta.delta_location = (0.5, 0.5, 0.0)
delta.delta_rotation_euler = (0.0, 0.3, 0.0)
delta.delta_scale = (1.0, 1.5, 1.0)
delta.rotation_euler = (0.2, 0.0, 0.5)

qdelta = put(bpy.data.objects.new("QuatDelta", cube_mesh("QuatDeltaMesh")), main)
qdelta.location = (-6, -2, 3)
qdelta.rotation_mode = 'QUATERNION'
qdelta.rotation_quaternion = (0.9239, 0.0, 0.3827, 0.0)
qdelta.delta_rotation_quaternion = (0.9239, 0.3827, 0.0, 0.0)

bpy.ops.mesh.primitive_monkey_add(location=(-4, 0, 1))
suz = put(bpy.context.active_object, main)
suz.name = "Suzanne"
red = make_mat("Red", (0.8, 0.1, 0.1))
green = make_mat("Green", (0.1, 0.8, 0.1))
blue = make_mat("Blue", (0.1, 0.2, 0.9))
suz.data.materials.append(red)
suz.data.materials.append(green)
suz.material_slots[1].link = 'OBJECT'
suz.material_slots[1].material = blue
for i, p in enumerate(suz.data.polygons):
    p.material_index = i % 2

me = bpy.data.meshes.new("NGonMesh")
bm = bmesh.new()
hexv = [bm.verts.new((math.cos(a) * 1.5, math.sin(a) * 1.5, 0)) for a in [i * math.tau / 6 for i in range(6)]]
bm.faces.new(hexv)
quad = [bm.verts.new(p) for p in [(3, 0, 0), (4, 0, 0), (4, 1, 0), (3, 1, 0)]]
bm.faces.new(quad)
bm.to_mesh(me)
bm.free()
ngon = put(bpy.data.objects.new("NGon", me), main)
ngon.location = (0, 5, 0)
ngon.data.materials.append(make_mat("Gold", (0.9, 0.7, 0.2)))
plain = bpy.data.materials.new("Plain")
plain.diffuse_color = (0.2, 0.4, 0.6, 1.0)
order.data.materials.append(plain)
TRUTH["plain_has_nodes"] = plain.node_tree is not None

sub = put(bpy.data.objects.new("Subsurf", cube_mesh("SubsurfMesh")), main)
sub.location = (4, 4, 0)
sm = sub.modifiers.new("Subdivision", 'SUBSURF')
sm.levels = 1
sm.render_levels = 1

bpy.ops.curve.primitive_bezier_curve_add(location=(-4, -5, 0))
bez = put(bpy.context.active_object, main)
bez.name = "Bezier"

extras = bpy.data.collections.new("Extras")
scene.collection.children.link(extras)
pm = bpy.data.meshes.new("PlaneMesh")
bm = bmesh.new()
bmesh.ops.create_grid(bm, x_segments=2, y_segments=2, size=1.0)
bm.to_mesh(pm)
bm.free()
plane = put(bpy.data.objects.new("Plane", pm), extras)
plane.location = (0, -6, 0)
plane.data.materials.append(make_mat("Teal", (0.1, 0.6, 0.6)))

inst = put(bpy.data.objects.new("Instance", None), main)
inst.instance_type = 'COLLECTION'
inst.instance_collection = extras
inst.location = (-8, 4, 0)

with bpy.data.libraries.load(LIB, link=True) as (src, dst):
    dst.objects = ["LinkedCube"]
scene.collection.objects.link(dst.objects[0])

scene.unit_settings.scale_length = 0.001
bpy.context.view_layer.update()
TRUTH["scene"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "scene.blend"), compress=False)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "scene_z.blend"), compress=True)
with open(os.path.join(OUT, "scene.blend"), "rb") as f:
    raw = f.read()
with open(os.path.join(OUT, "scene_gzip.blend"), "wb") as f:
    f.write(gzip.compress(raw))

# 4. a mesh over the face limit, which must be refused
bpy.ops.wm.read_factory_settings(use_empty=True)
big = bmesh.new()
bmesh.ops.create_grid(big, x_segments=${BIG_SIDE}, y_segments=${BIG_SIDE}, size=10.0)
bigme = bpy.data.meshes.new("Big")
big.to_mesh(bigme)
big.free()
bpy.context.scene.collection.objects.link(bpy.data.objects.new("Big", bigme))
TRUTH["big_faces"] = len(bigme.polygons)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "big.blend"), compress=False)
# a megabyte or more of uncompressed data, so Blender's zstd writer makes several frames with a seek table
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "big_z.blend"), compress=True)
TRUTH["big"] = truth(bpy.context.scene)

# 6. shape keys, pictures and curves, in one scene: a keyed cube, a textured cube with a see-through material and a
# picture that is not saved in the file, and curves of each kind
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
main = scene.collection

keyed = put(bpy.data.objects.new("Keyed", cube_mesh("KeyedMesh")), main)
keyed.location = (-6, 0, 0)
keyed.shape_key_add(name="Basis")
up = keyed.shape_key_add(name="Up")
up.value = 0.5
for v in up.data:
    v.co.z += 1.0
side = keyed.shape_key_add(name="Side")
side.value = 1.0
for v in side.data:
    v.co.x += 2.0
# a key weighted by a vertex group: the top four vertices at half weight, so the lift is 1 (not 2) there
top = keyed.vertex_groups.new(name="Top")
top.add([v.index for v in keyed.data.vertices if v.co.z > 0], 0.5, 'REPLACE')
lift = keyed.shape_key_add(name="Lift")
lift.value = 1.0
lift.vertex_group = "Top"
for v in lift.data:
    v.co.z += 2.0

def picture(name, rgba):
    img = bpy.data.images.new(name, 4, 4)
    img.pixels = list(rgba) * 16
    img.file_format = 'PNG'
    img.pack()
    return img

def textured_mat(name, img, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    t = m.node_tree.nodes.new('ShaderNodeTexImage')
    t.image = img
    m.node_tree.links.new(t.outputs['Color'], p.inputs['Base Color'])
    p.inputs['Alpha'].default_value = alpha
    return m

def uv_cube(name, mats):
    me = cube_mesh(name)
    uvl = me.uv_layers.new(name="UVMap")
    for loop in me.loops:
        co = me.vertices[loop.vertex_index].co
        uvl.data[loop.index].uv = (co.x * 0.5 + 0.5, co.y * 0.5 + 0.5)
    for m in mats:
        me.materials.append(m)
    for i, poly in enumerate(me.polygons):
        poly.material_index = i % len(mats)
    return me

pic = picture("Pic", (0.2, 0.6, 0.9, 1.0))
pale = make_mat("Pale", (0.9, 0.9, 0.5))
pale.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.4
pale.blend_method = 'BLEND'
# a dithered material (the Blender 4.2 default) with an alpha under 1: see-through, as hashed
solid = make_mat("Dither", (0.3, 0.6, 0.9))
solid.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.4
# a material's alpha cutoff is kept in the file (read, not drawn); from 4.2 Blender sets blend_method from the render method
cut = make_mat("Cut", (0.9, 0.3, 0.3))
cut.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.4
cut.alpha_threshold = 0.3
# Roughness and Metallic set on two materials (read, not drawn)
pale.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.25
solid.node_tree.nodes['Principled BSDF'].inputs['Metallic'].default_value = 0.75
pictured = put(bpy.data.objects.new("Picture", uv_cube("PictureMesh", [textured_mat("PicMat", pic), pale, solid, cut])), main)
pictured.location = (0, 0, 0)

# a picture saved beside the file and not packed: it is not in the file, so it is left out
side_png = os.path.join(OUT, "loose_picture.png")
loose = picture("LoosePic", (0.5, 0.5, 0.5, 1.0))
loose.unpack(method='REMOVE')
loose.filepath_raw = side_png
loose.file_format = 'PNG'
loose.save()
loose_img = bpy.data.images.load(side_png, check_existing=False)
os.remove(side_png)
loosed = put(bpy.data.objects.new("Loose", uv_cube("LooseMesh", [textured_mat("LooseMat", loose_img)])), main)
loosed.location = (6, 0, 0)

def bezier(name, pts, cyclic=False, res=6, solid=False, dims='3D', loc_xy=(-4, 6), handle='AUTO'):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = dims
    cu.resolution_u = res
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(pts) - 1)
    for bp, co in zip(sp.bezier_points, pts):
        bp.co = co
        bp.handle_left_type = handle
        bp.handle_right_type = handle
    sp.use_cyclic_u = cyclic
    if solid:
        cu.bevel_depth = 0.05
    ob = put(bpy.data.objects.new(name, cu), main)
    ob.location = (loc_xy[0], loc_xy[1], 0)
    ob.rotation_euler = (0, 0, 0.3)
    return ob

bezier("OpenBezier", [(0, 0, 0), (2, 0, 0), (2, 2, 0.5)])
bezier("LoopBezier", [(0, 0, 0), (3, 0, 0), (3, 3, 0), (0, 3, 1)], cyclic=True, res=5)
bezier("SolidBezier", [(0, 0, 0), (2, 1, 0)], solid=True)
# a flat curve (2D): its points' z is not used, so the line lies at z 0. Vector handles, since auto handles are worked out
# with z in a 3D curve and without it in a flat one, so the two would not share handles
bezier("FlatBezier", [(0, 0, 0), (2, 0, 3), (4, 1, 5)], dims='2D', loc_xy=(-12, 6), handle='VECTOR')

pl = bpy.data.curves.new("PolyCurve", 'CURVE')
ps = pl.splines.new('POLY')
ps.points.add(3)
for pt, co in zip(ps.points, [(0, 0, 0, 1), (1, 0, 0, 1), (1, 1, 0, 1), (0, 1, 0, 1)]):
    pt.co = co
ps.use_cyclic_u = True
put(bpy.data.objects.new("PolyCurve", pl), main).location = (-8, -6, 0)

nl = bpy.data.curves.new("NurbsCurve", 'CURVE')
ns = nl.splines.new('NURBS')
ns.points.add(3)
for pt, co in zip(ns.points, [(0, 0, 0, 1), (1, 0, 1, 1), (2, 0, 0, 1), (3, 1, 0, 1)]):
    pt.co = co
put(bpy.data.objects.new("NurbsCurve", nl), main).location = (8, -6, 0)

# NURBS splines with each knot mode: weights differ, so the rational weighting is checked too
def nurbs(name, pts, order=4, endpoint=False, bezier=False, cyclic=False, res=6, loc=(0, 0, 0)):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.resolution_u = res
    sp = cu.splines.new('NURBS')
    sp.points.add(len(pts) - 1)
    for pt, co in zip(sp.points, pts):
        pt.co = co
    sp.order_u = order
    sp.use_endpoint_u = endpoint
    sp.use_bezier_u = bezier
    sp.use_cyclic_u = cyclic
    sp.resolution_u = res
    ob = put(bpy.data.objects.new(name, cu), main)
    ob.location = loc
    return ob

NURB_PTS = [(0, 0, 0, 1), (1, 2, 0, 0.5), (2, -1, 1, 2), (3, 1, 0, 1), (4, 0, 2, 0.7)]
nurbs("NurbsEnd", NURB_PTS, order=4, endpoint=True, loc=(-12, -6, 0))
nurbs("NurbsBez", NURB_PTS, order=4, bezier=True, loc=(-6, -10, 0))
nurbs("NurbsOrder3", NURB_PTS, order=3, endpoint=True, loc=(0, -12, 0))
nurbs("NurbsCyc", NURB_PTS, order=3, cyclic=True, loc=(12, -12, 0))
nurbs("NurbsCycEnd", NURB_PTS, order=4, endpoint=True, cyclic=True, loc=(6, -16, 0))
nurbs("NurbsOpen", NURB_PTS, order=5, loc=(-14, -16, 0))
# lamps: a point light (energy 5, so its brightness is 5), a bright one (brightness 1), a sun turned off its axis,
# a spot with a soft edge, and an area light (counted, not read)
def lamp(name, kind, loc, energy, rot=(0, 0, 0), **kw):
    la = bpy.data.lights.new(name, kind)
    la.energy = energy
    la.color = (0.9, 0.5, 0.2)
    for k, v in kw.items():
        setattr(la, k, v)
    ob = bpy.data.objects.new(name, la)
    main.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = rot
    return ob
lamp("PointLamp", 'POINT', (5, 5, 4), 5)
lamp("BrightLamp", 'POINT', (6, -3, 2), 800)
lamp("SunLamp", 'SUN', (0, 0, 9), 3, rot=(0.5, 0.2, 0.0))
lamp("SpotLamp", 'SPOT', (-5, 4, 6), 2, rot=(0.3, 0, 0.1), spot_size=0.6, spot_blend=0.25)
lamp("AreaLamp", 'AREA', (-6, -6, 5), 1)
# a text (counted, not drawn) and a metaball of three elements (each counted)
tc = bpy.data.curves.new("Words", 'FONT')
tc.body = "Hi"
put(bpy.data.objects.new("Words", tc), main).location = (-14, 2, 0)
mb = bpy.data.metaballs.new("Blobs")
for co in [(0, 0, 0), (1, 0, 0), (0, 1, 0)]:
    el = mb.elements.new()
    el.co = co
    el.radius = 1
put(bpy.data.objects.new("Blobs", mb), main).location = (-14, 6, 0)
# batch 14: visibility and cameras in the features scene: a hidden object (the monitor icon), one hidden with the eye,
# objects in an excluded and in a hidden collection (one nested in the hidden one), one in both an excluded and a shown
# collection, a hidden lamp; and cameras: perspective, vertical and horizontal sensor fits, orthographic
def b14_cube(name, loc, coll=None):
    o = put(bpy.data.objects.new(name, cube_mesh(name + "Mesh")), coll or main)
    o.location = loc
    return o
b14_hv = b14_cube("B14HideViewport", (-20, 0, 0))
b14_hv.hide_viewport = True
b14_eye = b14_cube("B14HideEye", (-20, 3, 0))
b14_eye.hide_set(True)
b14_excl = bpy.data.collections.new("B14Excluded")
main.children.link(b14_excl)
b14_cube("B14InExcluded", (-20, 6, 0), b14_excl)
b14_hidc = bpy.data.collections.new("B14Hidden")
main.children.link(b14_hidc)
b14_cube("B14InHidden", (-20, 9, 0), b14_hidc)
b14_nest = bpy.data.collections.new("B14Nested")
b14_hidc.children.link(b14_nest)
b14_cube("B14InNested", (-20, 12, 0), b14_nest)
b14_both = b14_cube("B14InBoth", (-20, 15, 0), b14_excl)
main.objects.link(b14_both)
b14_lamp = lamp("B14LampHidden", 'POINT', (-22, 0, 3), 5)
b14_lamp.hide_viewport = True
vl = bpy.context.view_layer
vl.layer_collection.children["B14Excluded"].exclude = True
vl.layer_collection.children["B14Hidden"].hide_viewport = True
def b14_cam(name, loc, rot):
    cd = bpy.data.cameras.new(name)
    co = bpy.data.objects.new(name, cd)
    main.objects.link(co)
    co.location = loc
    co.rotation_euler = rot
    return co, cd
cam_p, cd_p = b14_cam("B14Persp", (8, -12, 4), (1.2, 0, 0.3))
cd_p.lens = 50
cd_p.sensor_width = 24
cd_p.sensor_height = 18
cd_p.shift_x = 0.1
cd_p.shift_y = -0.05
cd_p.clip_start = 0.2
cam_v, cd_v = b14_cam("B14Vertical", (-8, -12, 4), (1.2, 0, -0.3))
cd_v.lens = 35
cd_v.sensor_fit = 'VERTICAL'
cd_v.sensor_width = 20
cd_v.sensor_height = 16
cam_h, cd_h = b14_cam("B14Horizontal", (8, -16, 4), (1.2, 0, 0.6))
cd_h.lens = 35
cd_h.sensor_fit = 'HORIZONTAL'
cd_h.sensor_width = 30
cam_o, cd_o = b14_cam("B14Ortho", (0, -20, 10), (1.2, 0, 0))
cd_o.type = 'ORTHO'
cd_o.ortho_scale = 10
cd_o.shift_x = 0.2
cd_o.shift_y = 0.1
cd_o.clip_start = 0.5
scene.camera = cam_p
bpy.context.view_layer.update()
TRUTH["features"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "features.blend"), compress=False)
# batch 14: a scene of objects the reader counts by kind or reads new: loose edges, colour attributes (a byte corner
# colour that is not active, and a point colour that is), more than 64 colours, custom properties, and object types
# counted by kind (a speaker, a light probe, a lattice, an armature and a force field)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
main = scene.collection
me_l = bpy.data.meshes.new("B14LooseMesh")
me_l.from_pydata([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (2, 0, 0), (3, 0, 0), (3, 1, 0), (5, 5, 5), (6, 5, 5)],
                 [(0, 1), (1, 2), (2, 3), (3, 0), (4, 5), (5, 6), (7, 8)], [(0, 1, 2, 3)])
me_l.update()
put(bpy.data.objects.new("B14Loose", me_l), main)
me_c = bpy.data.meshes.new("B14ColourMesh")
bm = bmesh.new()
bmesh.ops.create_cube(bm, size=2.0)
bm.to_mesh(me_c)
bm.free()
put(bpy.data.objects.new("B14Colour", me_c), main).location = (4, 0, 0)
byte_c = me_c.color_attributes.new("ByteCorner", 'BYTE_COLOR', 'CORNER')
for i, d in enumerate(byte_c.data):
    d.color = (0.2 * ((i // 4) + 1) % 1.0, 0.5, 0.1 * (i // 4), 1.0)
float_p = me_c.color_attributes.new("FloatPoint", 'FLOAT_COLOR', 'POINT')
for i, d in enumerate(float_p.data):
    d.color = (0.9, 0.1 + 0.05 * i, 0.0, 1.0)
me_c.color_attributes.active_color = float_p
bm = bmesh.new()
for i in range(100):
    bmesh.ops.create_cube(bm, size=0.5, matrix=mathutils.Matrix.Translation((i * 1.0, 0, 0)))
me_m = bpy.data.meshes.new("B14ManyMesh")
bm.to_mesh(me_m)
bm.free()
put(bpy.data.objects.new("B14ManyColours", me_m), main).location = (0, 8, 0)
many = me_m.color_attributes.new("Many", 'FLOAT_COLOR', 'CORNER')
for p in me_m.polygons:
    i = p.index
    col = ((i % 10) / 9.0, ((i // 10) % 10) / 9.0, (i // 100) / 5.0, 1.0)
    for li in p.loop_indices:
        many.data[li].color = col
ob_p = put(bpy.data.objects.new("B14Props", cube_mesh("B14PropsMesh")), main)
ob_p["text"] = "hello"
ob_p["count"] = 7
ob_p["ratio"] = 0.25
ob_p["flag"] = False
ob_p["vec"] = [1.0, 2.5, -3.0]
ob_p["ids"] = [4, 5, 6]
ob_p["group"] = {"inner": 2}
ob_p["_internal"] = 1
ob_p["cycles_thing"] = 2
ob_p.data["mesh_text"] = "m"
spk = bpy.data.speakers.new("B14Speaker")
put(bpy.data.objects.new("B14Speaker", spk), main).location = (-4, 0, 0)
pr = bpy.data.lightprobes.new("B14Probe", 'SPHERE')
put(bpy.data.objects.new("B14Probe", pr), main).location = (-4, 3, 0)
lat = bpy.data.lattices.new("B14Lattice")
put(bpy.data.objects.new("B14Lattice", lat), main).location = (-4, 6, 0)
arm = bpy.data.armatures.new("B14Armature")
put(bpy.data.objects.new("B14Armature", arm), main).location = (-4, 9, 0)
ff = put(bpy.data.objects.new("B14Force", None), main)
ff.location = (-4, 12, 0)
bpy.context.view_layer.objects.active = ff
bpy.ops.object.forcefield_toggle()
ff.field.type = 'FORCE'
bpy.context.view_layer.update()
TRUTH["b14"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "b14_objects.blend"), compress=False)

# surfaces: NURBS surfaces of several sizes and flags, from Blender's own primitives (which set the sizes), each with
# edits to its orders, endpoints, Bezier flags, weights and resolution, placed and turned; a circle is a one-row spline
# (a line), so its object is counted and not drawn
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def surf_prim(op, name, loc, rot=(0, 0, 0), scale=(1, 1, 1), res=None, edit=None):
    op()
    ob = bpy.context.active_object
    ob.name = name
    ob.location = loc
    ob.rotation_euler = rot
    ob.scale = scale
    for s in ob.data.splines:
        if res is not None:
            s.resolution_u, s.resolution_v = res
        if edit is not None:
            edit(s)
    return ob

def weights_edit(s):
    # every point gets its own weight and height, so the rational weighting and the z values are both checked
    for i, p in enumerate(s.points):
        x, y = p.co[0], p.co[1]
        p.co = (x, y, 0.25 * ((i * 7) % 5), 0.5 + 0.25 * i)

def endpoint_edit(s):
    s.use_endpoint_u = True
    s.use_endpoint_v = True
    s.order_u = 3
    s.order_v = 4

def bezier_edit(s):
    s.use_bezier_u = True
    s.use_bezier_v = True

def sphere_edit(s):
    s.use_endpoint_u = False
    s.order_v = 4

surf_prim(bpy.ops.surface.primitive_nurbs_surface_surface_add, "SurfPlane", (0, 0, 0))
surf_prim(bpy.ops.surface.primitive_nurbs_surface_surface_add, "SurfRes", (8, 0, 0), res=(2, 3))
surf_prim(bpy.ops.surface.primitive_nurbs_surface_surface_add, "SurfWeights", (16, 0, 0), edit=weights_edit)
surf_prim(bpy.ops.surface.primitive_nurbs_surface_surface_add, "SurfEnd", (0, 10, 0), edit=endpoint_edit)
surf_prim(bpy.ops.surface.primitive_nurbs_surface_surface_add, "SurfBez", (8, 10, 0), edit=bezier_edit)
surf_prim(bpy.ops.surface.primitive_nurbs_surface_torus_add, "TorusCyc", (0, 20, 0), res=(2, 2))
surf_prim(bpy.ops.surface.primitive_nurbs_surface_cylinder_add, "CylCyc", (12, 20, 0), rot=(0, 0, 0.5))
surf_prim(bpy.ops.surface.primitive_nurbs_surface_sphere_add, "SphereMix", (0, 32, 0), edit=sphere_edit)
surf_prim(bpy.ops.surface.primitive_nurbs_surface_torus_add, "TurnedScaled", (-12, -8, 0), rot=(0.2, 0, 0.3), scale=(2, 1, 0.5))
surf_prim(bpy.ops.surface.primitive_nurbs_surface_circle_add, "CircleLine", (-12, 20, 0))
TRUTH["surfaces"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "surfaces.blend"), compress=False)

# bevel: the solids a curve makes from its own bevel or extrusion, each drawn as Blender's to_mesh. A fill, a bevel and
# extrusion together, a bevel object is drawn (BevelObj), a taper object is counted; a filled 2D curve with no bevel is a line here.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def curve_ob(name, dims, pts=None, bez=None, cyclic=False, loc=(0, 0, 0), **kw):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = dims
    cu.resolution_u = 6
    if bez is not None:
        sp = cu.splines.new('BEZIER')
        sp.bezier_points.add(len(bez) - 1)
        for bp, co in zip(sp.bezier_points, bez):
            bp.co = co
            bp.handle_left_type = 'VECTOR'
            bp.handle_right_type = 'VECTOR'
    else:
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for p, co in zip(sp.points, pts):
            p.co = (co[0], co[1], co[2], 1.0)
    sp.use_cyclic_u = cyclic
    for k, v in kw.items():
        setattr(cu, k, v)
    ob = bpy.data.objects.new(name, cu)
    scene.collection.objects.link(ob)
    ob.location = loc
    return ob

ZIG = [(0, 0, 0), (2, 0, 0), (2, 2, 0.5), (4, 2, 1)]
SQ = [(0, 0, 0), (3, 0, 0), (3, 3, 0), (0, 3, 1)]
FLAT = [(0, 0, 0), (2, 0, 0), (2, 2, 0), (0, 3, 0)]
curve_ob("RoundRes", '3D', pts=ZIG, bevel_depth=0.1, bevel_resolution=2)
curve_ob("RoundRes0", '3D', pts=ZIG, bevel_depth=0.1, bevel_resolution=0, loc=(6, 0, 0))
curve_ob("RoundCapsOn", '3D', pts=ZIG, bevel_depth=0.1, bevel_resolution=1, use_fill_caps=True, loc=(0, 6, 0))
curve_ob("RoundCapsOff", '3D', pts=ZIG, bevel_depth=0.1, bevel_resolution=1, use_fill_caps=False, loc=(6, 6, 0))
curve_ob("RoundClosed", '3D', bez=SQ, cyclic=True, bevel_depth=0.1, bevel_resolution=1, loc=(12, 6, 0))
aligned = curve_ob("RoundAligned", '3D', bez=ZIG, bevel_depth=0.1, bevel_resolution=1, loc=(12, 0, 0))
for bp in aligned.data.splines[0].bezier_points:
    bp.handle_left_type = 'ALIGNED'
    bp.handle_right_type = 'ALIGNED'

curve_ob("ExtrudeOnly", '3D', pts=ZIG, extrude=0.3, loc=(0, 12, 0))
curve_ob("ExtrudeFlat", '2D', pts=FLAT, extrude=0.3, loc=(6, 12, 0))
curve_ob("ExtrudeBevel", '3D', pts=ZIG, extrude=0.3, bevel_depth=0.1, loc=(12, 12, 0))
curve_ob("FillHalf", '3D', pts=ZIG, fill_mode='HALF', bevel_depth=0.1, loc=(0, 18, 0))
curve_ob("FillFront", '3D', pts=ZIG, fill_mode='FRONT', bevel_depth=0.1, loc=(6, 18, 0))
curve_ob("FillBack", '3D', pts=ZIG, fill_mode='BACK', bevel_depth=0.1, loc=(12, 18, 0))
curve_ob("Fill2D", '2D', pts=FLAT, fill_mode='BOTH', bevel_depth=0.1, loc=(18, 0, 0))
curve_ob("Filled2D", '2D', pts=FLAT, cyclic=True, fill_mode='BOTH', loc=(18, 6, 0))
curve_ob("FillFront", '2D', pts=FLAT, cyclic=True, fill_mode='FRONT', loc=(30, 0, 0))
curve_ob("FillNone", '2D', pts=FLAT, cyclic=True, fill_mode='NONE', loc=(30, 6, 0))
# a filled 2D curve with a hole: two closed splines, the inner one inside the outer, filled as a region with a hole
hole = bpy.data.curves.new("FillHole", 'CURVE')
hole.dimensions = '2D'
hole.resolution_u = 6
hole.fill_mode = 'BOTH'
for hpts in ([(0, 0), (4, 0), (4, 3), (0, 3)], [(1, 1), (3, 1), (3, 2), (1, 2)]):
    hsp = hole.splines.new('POLY')
    hsp.points.add(len(hpts) - 1)
    for hp, hco in zip(hsp.points, hpts):
        hp.co = (hco[0], hco[1], 0, 1)
    hsp.use_cyclic_u = True
hob = bpy.data.objects.new("FillHole", hole)
scene.collection.objects.link(hob)
hob.location = (24, 6, 0)
bshape = curve_ob("BevelShape", '3D', pts=[(0, 0, 0), (0.05, 0, 0), (0.05, 0.05, 0)], cyclic=True, loc=(24, 0, 0))
# bevels with an extrusion (the profile split and moved apart by it), two resolutions, open and cyclic, caps on and off,
# 3D and 2D; fills of a 3D bevel (HALF, FRONT, BACK) with caps and on a closed curve; a flat fill with a bevel (BACK, FRONT,
# BOTH, on closed and open curves, with an extrusion and with a hole)
curve_ob("ExtrudeBevelRes2", '3D', pts=ZIG, extrude=0.3, bevel_depth=0.1, bevel_resolution=2, loc=(36, 0, 0))
curve_ob("ExtrudeBevelRes0Caps", '3D', pts=ZIG, extrude=0.3, bevel_depth=0.1, bevel_resolution=0, use_fill_caps=True, loc=(36, 6, 0))
curve_ob("ExtrudeBevelClosed", '3D', bez=SQ, cyclic=True, extrude=0.3, bevel_depth=0.1, bevel_resolution=1, loc=(42, 0, 0))
curve_ob("ExtrudeBevelCaps1", '3D', pts=ZIG, extrude=0.3, bevel_depth=0.1, bevel_resolution=1, use_fill_caps=True, loc=(42, 6, 0))
curve_ob("ExtrudeBevelFlat", '2D', pts=FLAT, extrude=0.3, bevel_depth=0.1, bevel_resolution=1, use_fill_caps=True, loc=(36, 12, 0))
curve_ob("ExtrudeBevelFlatClosed", '2D', pts=FLAT, cyclic=True, extrude=0.3, bevel_depth=0.1, bevel_resolution=2, loc=(42, 12, 0))
curve_ob("FillHalfRes0Caps", '3D', pts=ZIG, fill_mode='HALF', bevel_depth=0.1, bevel_resolution=0, use_fill_caps=True, loc=(48, 0, 0))
curve_ob("FillHalfRes2", '3D', pts=ZIG, fill_mode='HALF', bevel_depth=0.1, bevel_resolution=2, loc=(48, 6, 0))
curve_ob("FillFrontRes2", '3D', pts=ZIG, fill_mode='FRONT', bevel_depth=0.1, bevel_resolution=2, use_fill_caps=True, loc=(54, 0, 0))
curve_ob("FillBackRes0", '3D', pts=ZIG, fill_mode='BACK', bevel_depth=0.1, bevel_resolution=0, loc=(54, 6, 0))
curve_ob("FillBackClosed", '3D', bez=SQ, cyclic=True, fill_mode='BACK', bevel_depth=0.1, bevel_resolution=1, loc=(60, 0, 0))
curve_ob("FillHalfExtrude", '3D', pts=ZIG, fill_mode='HALF', extrude=0.3, bevel_depth=0.1, bevel_resolution=1, loc=(60, 6, 0))
curve_ob("Fill2DFrontBevel", '2D', pts=FLAT, cyclic=True, fill_mode='FRONT', bevel_depth=0.1, bevel_resolution=1, loc=(66, 0, 0))
curve_ob("Fill2DBackBevel", '2D', pts=FLAT, cyclic=True, fill_mode='BACK', bevel_depth=0.1, bevel_resolution=2, loc=(66, 6, 0))
curve_ob("Fill2DBothBevel", '2D', pts=FLAT, cyclic=True, fill_mode='BOTH', bevel_depth=0.1, bevel_resolution=1, loc=(72, 0, 0))
curve_ob("Fill2DBothOpen", '2D', pts=FLAT, fill_mode='BOTH', bevel_depth=0.1, bevel_resolution=1, use_fill_caps=True, loc=(72, 6, 0))
curve_ob("Fill2DExtrudeFront", '2D', pts=FLAT, cyclic=True, fill_mode='FRONT', extrude=0.3, loc=(78, 0, 0))
curve_ob("ExtrudeCapsOn", '3D', pts=ZIG, extrude=0.3, use_fill_caps=True, loc=(84, 0, 0))
hole2 = bpy.data.curves.new("FillHoleBevel", 'CURVE')
hole2.dimensions = '2D'
hole2.resolution_u = 6
hole2.fill_mode = 'BOTH'
hole2.bevel_depth = 0.1
hole2.bevel_resolution = 1
for hpts in ([(0, 0), (4, 0), (4, 3), (0, 3)], [(1, 1), (3, 1), (3, 2), (1, 2)]):
    hsp = hole2.splines.new('POLY')
    hsp.points.add(len(hpts) - 1)
    for hp, hco in zip(hsp.points, hpts):
        hp.co = (hco[0], hco[1], 0, 1)
    hsp.use_cyclic_u = True
hob2 = bpy.data.objects.new("FillHoleBevel", hole2)
scene.collection.objects.link(hob2)
hob2.location = (78, 6, 0)
curve_ob("BevelObj", '3D', pts=ZIG, bevel_object=bshape, loc=(18, 12, 0))
tshape = curve_ob("TaperShape", '3D', pts=[(0, 0, 0), (1, 0, 0)], loc=(24, 6, 0))
curve_ob("TaperObj", '3D', pts=ZIG, taper_object=tshape, loc=(18, 18, 0))
TRUTH["bevel"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "bevel.blend"), compress=False)

# profile bevels (Curve.bevel_mode PROFILE): each curve gets a profile built from points (Python adds them to the default
# line, where Blender inserts them by place), with straight and curved Beziers, poly and flat curves, caps, extrusions,
# fills, straight-edge and even-length sampling, and one resolution 0 (fewer samples than edges); each drawn solid is
# matched with Blender's to_mesh within 1e-5
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def profile_ob(name, pts=None, bez=None, cyclic=False, dims='3D', extra=(), vector_all=False, straight=False, even=False, res=2, loc=(0, 0, 0), **kw):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = dims
    cu.resolution_u = 6
    if bez is not None:
        sp = cu.splines.new('BEZIER')
        sp.bezier_points.add(len(bez) - 1)
        for bp, co in zip(sp.bezier_points, bez):
            bp.co = co
            bp.handle_left_type = 'VECTOR' if vector_all else 'AUTO'
            bp.handle_right_type = 'VECTOR' if vector_all else 'AUTO'
    else:
        sp = cu.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for p, co in zip(sp.points, pts):
            p.co = (co[0], co[1], co[2], 1.0)
    sp.use_cyclic_u = cyclic
    cu.bevel_mode = 'PROFILE'
    cu.bevel_depth = kw.pop('bevel_depth', 0.1)
    cu.bevel_resolution = res
    for k, v in kw.items():
        setattr(cu, k, v)
    prof = cu.bevel_profile
    for x, y in extra:
        prof.points.add(x, y)
    if vector_all:
        for q in prof.points:
            q.handle_type_1 = 'VECTOR'
            q.handle_type_2 = 'VECTOR'
    prof.use_sample_straight_edges = straight
    prof.use_sample_even_lengths = even
    ob = bpy.data.objects.new(name, cu)
    scene.collection.objects.link(ob)
    ob.location = loc
    return ob

CORNICE_EXTRA = [(1, 0.125), (0.92, 0.16), (0.875, 0.25), (0.8, 0.25), (0.733, 0.433), (0.582, 0.522), (0.4, 0.6), (0.289, 0.727), (0.25, 0.925), (0.175, 0.925), (0.175, 1)]
profile_ob("PLineStraight", bez=[(0, 0, 0), (3, 0, 0)], vector_all=True, res=2)
profile_ob("PCurved", bez=ZIG, extra=[(0.6, 0.7), (0.3, 0.9)], res=1, loc=(0, 6, 0))
profile_ob("PCaps", bez=ZIG, extra=[(0.6, 0.8)], res=2, use_fill_caps=True, loc=(6, 6, 0))
profile_ob("PCornice", pts=ZIG, extra=CORNICE_EXTRA, res=9, straight=True, loc=(12, 6, 0))
profile_ob("PEven", pts=ZIG, extra=[(0.5, 0.9), (0.2, 0.6)], even=True, res=2, loc=(18, 6, 0))
profile_ob("PStraightEdges", bez=SQ, cyclic=False, extra=[(0.6, 0.6)], straight=True, vector_all=True, res=3, loc=(24, 6, 0))
profile_ob("PExtrude", pts=ZIG, extra=[(0.6, 0.6)], extrude=0.3, res=2, loc=(30, 6, 0))
profile_ob("PHalf", pts=ZIG, extra=[(0.6, 0.6)], fill_mode='HALF', res=1, loc=(36, 6, 0))
profile_ob("PFront", pts=ZIG, extra=[(0.6, 0.6)], fill_mode='FRONT', res=2, use_fill_caps=True, loc=(42, 6, 0))
profile_ob("PClosed", bez=SQ, cyclic=True, extra=[(0.6, 0.6)], vector_all=True, res=1, loc=(48, 6, 0))
profile_ob("PRes0", pts=ZIG, extra=[(0.5, 0.5)], res=0, loc=(54, 6, 0))
profile_ob("PFlatFill", pts=FLAT, cyclic=True, dims='2D', extra=[(0.6, 0.6)], fill_mode='BOTH', res=1, loc=(60, 6, 0))
profile_ob("PFlatOpen", pts=FLAT, dims='2D', extra=[(0.6, 0.6)], res=2, use_fill_caps=True, loc=(66, 6, 0))
TRUTH["profile"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "profile.blend"), compress=False)

# hair: a hair object (Blender's Curves, type 27): three curves of 4, 3 and 5 points, moved and turned, saved uncompressed
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
hc = bpy.data.hair_curves.new("Hair")
HAIR_SIZES = [4, 3, 5]
hc.add_curves(HAIR_SIZES)
hair_coords = []
k = 0
for n in HAIR_SIZES:
    for i in range(n):
        hair_coords.append((k * 0.1 + i * 0.3, (k % 3) * 0.7 - i * 0.2, 0.1 * i * i + 0.05 * k))
        k += 1
for pt, co in zip(hc.points, hair_coords):
    pt.position = co
hob = bpy.data.objects.new("Hair", hc)
scene.collection.objects.link(hob)
hob.location = (1.0, 2.0, 0.5)
hob.rotation_euler = (0, 0, 0.4)
TRUTH["hair"] = truth(scene)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "hair.blend"), compress=False)

# 5. files to compare: Blender's shipped files and any sample files named after the "--" (what this Blender reads in each);
# a file this Blender can't open is recorded as an error, not as a truth
TRUTH["files"] = {}
for path in sys.argv[sys.argv.index("--") + 2:]:
    try:
        res = bpy.ops.wm.open_mainfile(filepath=path, load_ui=False)
    except RuntimeError as e:
        TRUTH["files"][path] = {"error": str(e)}
        continue
    if 'FINISHED' not in res:
        TRUTH["files"][path] = {"error": "Blender could not open it"}
        continue
    TRUTH["files"][path] = truth(bpy.context.scene)

TRUTH["enum"] = {item.identifier: item.value for item in bpy.types.Object.bl_rna.properties["type"].enum_items}
print("BLEND_TRUTH " + json.dumps(TRUTH))`;

/**
 * Files a Blender install ships that older Blenders saved, under its Resources/<version> folder (macOS)
 * or <version> folder (Linux and Windows), each with a mesh or a left-out kind to compare: the Sculpting
 * and 2D Animation app templates (saved by 2.80, uncompressed) and two brush assets (saved by 4.3 and
 * 4.4, zstd-compressed). Blender 4.4 has all four; a Blender without one skips it.
 */
const SHIPPED = [
  "scripts/startup/bl_app_templates_system/Sculpting/startup.blend",
  "scripts/startup/bl_app_templates_system/2D_Animation/startup.blend",
  "datafiles/assets/brushes/essentials_brushes-mesh_vertex.blend",
  "datafiles/assets/brushes/essentials_brushes-mesh_sculpt.blend",
];

/** The shipped files that this Blender has, as full paths. */
function shippedFiles(binary: string): string[] {
  const roots = [join(dirname(binary), "../Resources"), dirname(binary)];
  const found: string[] = [];
  for (const root of roots) {
    let versions: string[] = [];
    try {
      versions = readdirSync(root).filter((d) => /^\d+\.\d+$/.test(d));
    } catch {
      continue;
    }
    for (const v of versions) for (const rel of SHIPPED) if (existsSync(join(root, v, rel))) found.push(join(root, v, rel));
  }
  return found;
}

/** The version a .blend's header names ("BLENDER-v280", or "BLENDER17-01v0500" from 5.0), looking inside a zstd-compressed one. */
function headerOf(path: string): string {
  const raw = new Uint8Array(readFileSync(path));
  const zstd = raw[0] === 0x28 && raw[1] === 0xb5 && raw[2] === 0x2f && raw[3] === 0xfd;
  const b: Uint8Array = zstd ? decompress(raw) : raw[0] === 0x1f && raw[1] === 0x8b ? new Uint8Array(gunzipSync(raw)) : raw;
  const head = new TextDecoder().decode(b.subarray(0, 17));
  return /^BLENDER\d\d/.test(head) ? head : head.slice(0, 12);
}

/** The version a .blend's header names as a number (2.80, 4.04, 5.00); 0 when it names none. */
function fileVersion(path: string): number {
  const m = /v(\d{3,4})$/.exec(headerOf(path));
  if (!m) return 0;
  const d = m[1];
  return d.length === 4 ? Number(`${Number(d.slice(0, 2))}.${d.slice(2)}`) : Number(`${Number(d[0])}.${d.slice(1)}`);
}

/** Every .blend under a folder, in name order, each as a full path. */
function blendFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...blendFiles(p));
    else if (entry.name.endsWith(".blend")) out.push(p);
  }
  return out;
}

/** Every part a mesh has, its tree's included (a file with curves keeps its parts in its tree). */
function partsOf(mesh: MeshFile): MeshPart[] {
  const fromNode = (n: MeshTreeNode): MeshPart[] => [...n.parts, ...n.groups.flatMap(fromNode)];
  return [...mesh.parts, ...(mesh.tree ? fromNode(mesh.tree.top) : [])];
}

/** Every curve line a mesh has, its tree's included. */
function linesOf(mesh: MeshFile): MeshLine[] {
  const fromNode = (n: MeshTreeNode): MeshLine[] => [...(n.lines ?? []), ...n.groups.flatMap(fromNode)];
  return mesh.tree ? fromNode(mesh.tree.top) : [];
}

/** The stats of a part's UVs, as Blender's truth gives them: count, sums and extremes of u and v. */
function uvStats(uvs: number[][] | undefined): number[] | null {
  if (!uvs) return null;
  const us: number[] = [];
  const vs: number[] = [];
  for (const face of uvs) for (let i = 0; i < face.length; i += 2) {
    us.push(face[i]);
    vs.push(face[i + 1]);
  }
  if (!us.length) return null;
  const sum = (a: number[]): number => a.reduce((x, y) => x + y, 0);
  return [us.length, sum(us), sum(vs), Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
}

/** Two stat lists are the same to a tolerance (absolute, or relative for large sums). */
function sameStats(a: number[] | null, b: number[] | null): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-4 * (1 + Math.abs(b[i])));
}

/** Whether a reader part is the part Blender's truth describes: its picture, colour, see-through share and UVs. */
function samePart(t: TruthPart, g: MeshPart, mesh: MeshFile): boolean {
  const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
  const seeThrough = t.opacity === null ? g.opacity === undefined : g.opacity !== undefined && Math.abs(g.opacity - t.opacity) < 1e-4;
  if (!seeThrough) return false;
  if (t.texture !== null) {
    const image = g.texture !== undefined ? mesh.textures?.[g.texture]?.image : undefined;
    const sha = image ? createHash("sha1").update(image).digest("hex") : null;
    return sha === t.texture && sameStats(uvStats(uvsOfPart(g)), t.uv);
  }
  if (g.texture !== undefined) return false;
  if (t.colour === null) return g.color === undefined;
  return g.color !== undefined && near([g.color.r, g.color.g, g.color.b], t.colour);
}

/**
 * Files whose Blender 4.4 truth is not the file's own links: Blender adds a node to the material on load (its
 * versioning), so Base Color comes from a Mix node the file does not hold, and the picture the file links is not
 * the one Blender draws. The reader reads the file, so the left-out count for that picture is not compared here.
 */
const VERSIONED_NODES = new Set(["carrot_cake_1k.blend"]);

/** The class objects hidden in Blender come in on (the reader's HIDDEN_TAG). */
const HIDDEN_TAG = "Hidden in Blender";

/** One custom property as Blender has it (kind, value) is the one the reader's Object Info row shows. */
function sameProp([kind, value]: [string, unknown], g: Property): boolean {
  switch (kind) {
    case "boolean":
      return g.kind === "boolean" && g.value === value;
    case "integer":
      return g.kind === "integer" && g.value === value;
    case "number":
      return g.kind === "number" && typeof value === "number" && Math.abs((g.value as number) - value) <= 1e-9 * Math.max(1, Math.abs(value));
    case "text":
      return g.kind === "text" && g.value === value;
    case "array": {
      if (g.kind !== "text" || !Array.isArray(value)) return false;
      const text = String(g.value);
      const got = text === "" ? [] : text.split(", ").map(Number);
      return got.length === value.length && value.every((v, i) => Math.abs(got[i] - (v as number)) <= 1e-6 * Math.max(1, Math.abs(v as number)));
    }
    case "group":
      return g.kind === "text" && Array.isArray(value) && value.every((k) => String(g.value).includes(`${String(k)}: `));
    default:
      return true;
  }
}

/** An object's Object Info set "Custom properties" as Blender has them: its own by name, its mesh data's named "Mesh: ...". */
function propsMatch(objProps: Record<string, [string, unknown]>, dataProps: Record<string, [string, unknown]>, got: Property[]): boolean {
  const want = new Map<string, [string, unknown]>();
  for (const [k, v] of Object.entries(objProps)) want.set(k, v);
  for (const [k, v] of Object.entries(dataProps)) want.set(`Mesh: ${k}`, v);
  if (want.size !== got.length) return false;
  return got.every((g) => {
    const w = want.get(g.name);
    return w !== undefined && sameProp(w, g);
  });
}

/** The cameras as saved views: one each, the active one first, each with its place, axes and frame as Blender frames it. */
function viewProblems(cams: Truth["cameras"], views: readonly MeshView[]): string[] {
  if (views.length !== cams.length) return [`${views.length} views, not ${cams.length}`];
  const problems: string[] = [];
  const active = cams.find((c) => c.active);
  if (active && views[0]?.name !== active.name) problems.push(`active camera ${active.name} is not first`);
  const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  for (const c of cams) {
    const v = views.find((x) => x.name === c.name);
    if (!v) {
      problems.push(`no view ${c.name}`);
      continue;
    }
    if (v.projection !== c.projection) problems.push(`${c.name} is ${v.projection}, not ${c.projection}`);
    if (!c.location.every((x, i) => near(v.location[i], x, 1e-5))) problems.push(`${c.name} placed at ${v.location.map((x) => x.toFixed(2)).join(", ")}`);
    const axes = [["direction", c.direction], ["up", c.up], ["right", c.right]] as const;
    for (const [key, axis] of axes) if (!axis.every((x, i) => Math.abs(v[key][i] - x) < 1e-4)) problems.push(`${c.name} ${key} differs`);
    // a perspective frame is Blender's edges at depth one, taken at the clip start; an orthographic frame is its extent
    const perspective = c.projection === "perspective";
    const scale = perspective ? c.clip * c.mm : c.mm;
    const want = c.edges.map((e) => e * scale);
    const got = [v.frustum.left, v.frustum.right, v.frustum.bottom, v.frustum.top];
    if (!got.every((g, i) => near(g, want[i], 1e-4))) problems.push(`${c.name} frame ${got.map((g) => g.toFixed(1)).join(", ")}, not ${want.map((g) => g.toFixed(1)).join(", ")}`);
    if (perspective && !near(v.frustum.near, c.clip * c.mm, 1e-5)) problems.push(`${c.name} near plane`);
  }
  return problems;
}

/** Matches one file's mesh against Blender's ground truth for it, one line for each object, and its curves. */
function checkFile(dir: string, file: string, t: Truth, label = file.replace(".blend", "")): void {
  const bytes = new Uint8Array(readFileSync(join(dir, file)));
  const mesh: MeshFile = parseBlend(bytes);
  const parts = partsOf(mesh);
  const uvs = blendUvSums(bytes);
  const uvOk = Object.keys(uvs).sort().join("|") === Object.keys(t.uvsums).sort().join("|") && Object.entries(t.uvsums).every(([n, w]) => {
    const g = uvs[n];
    return g !== undefined && g[0] === w[0] && g.slice(1).every((v, i) => Math.abs(v - w[i + 1]) < 1e-3 * (1 + Math.abs(w[i + 1])));
  });
  check(uvOk, `${label}: the UVMap of ${Object.keys(t.uvsums).length} mesh objects sums as Blender has it`);
  if (VERSIONED_NODES.has(file)) console.log(`skip  ${label}: left out is not compared, Blender adds a node on load (see VERSIONED_NODES)`);
  else check(JSON.stringify(sorted(mesh.skipped)) === JSON.stringify(sorted(t.skipped)), `${label}: left out ${JSON.stringify(t.skipped)}`);
  check(Math.abs((mesh.frame?.mm ?? NaN) - t.mm) < 1e-6 && mesh.frame?.yUp === false, `${label}: ${mesh.frame?.mm} mm to a unit, z up`);
  // a drawn surface is a part too, checked below against its own evaluated points, so it is not a mesh object here
  const surfaceNames = new Set(Object.keys(t.surfaces ?? {}));
  const names = new Set(parts.filter((p) => !surfaceNames.has(p.name)).map((p) => p.name));
  const want = Object.keys(t.objects);
  check(names.size === want.length && want.every((n) => names.has(n)), `${label}: parts are the ${want.length} mesh objects`);
  // each drawn surface: its quads and its distinct corner points, matched one to one with Blender's to_mesh vertices within 1e-5
  for (const [name, s] of Object.entries(t.surfaces ?? {})) {
    const mine = parts.filter((p) => p.name === name);
    const faces = mine.reduce((n, p) => n + faceCount(p), 0);
    const distinct = new Map<string, number[]>();
    for (const p of mine) for (const f of facesOf(p)) for (let i = 0; i < f.length; i += 3) distinct.set(`${f[i]},${f[i + 1]},${f[i + 2]}`, [f[i], f[i + 1], f[i + 2]]);
    // the reader's corners merge within 1e-5 as Blender's do (a sweep's seam can give one vertex two float-noise copies)
    const got = distinctPoints([...distinct.values()], 1e-5);
    // Blender's vertices can repeat a position (a round bevel's cap rings are its own copies), so both sides are compared
    // as distinct positions, one to one within 1e-5
    const want = distinctPoints(s.points, 1e-5);
    const same = got.length === want.length && samePoints(got, want, 1e-5);
    // the area of the faces (fan-split quads, flat faces give Blender's polygon areas), when Blender's truth has one
    let area = 0;
    for (const p of mine) for (const f of facesOf(p)) for (let i = 1; i + 1 < f.length / 3; i++) {
      const a = [f[3 * i] - f[0], f[3 * i + 1] - f[1], f[3 * i + 2] - f[2]];
      const b = [f[3 * i + 3] - f[0], f[3 * i + 4] - f[1], f[3 * i + 5] - f[2]];
      area += 0.5 * Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
    }
    const areaOk = s.area === undefined || Math.abs(area - s.area) <= 1e-5 * (1 + s.area);
    // the worst difference: the furthest point of either side from its nearest point on the other (a case that differs is logged with it)
    // the largest difference is worked out for the profile bevels too, where the rows say it (a small case)
    const worst = same && !/profile/.test(label) ? 0 : Math.max(...got.map((g) => Math.min(...want.map((w) => Math.max(Math.abs(g[0] - w[0]), Math.abs(g[1] - w[1]), Math.abs(g[2] - w[2]))))), ...want.map((w) => Math.min(...got.map((g) => Math.max(Math.abs(g[0] - w[0]), Math.abs(g[1] - w[1]), Math.abs(g[2] - w[2]))))));
    check(faces === s.faces && same && areaOk, `${label}: surface ${name} is ${faces} faces of ${got.length} points, Blender's to_mesh ${s.faces} and ${want.length}${same ? `, every point within 1e-5${/profile/.test(label) ? ` (largest difference ${worst.toExponential(1)})` : ""}` : `, points differ (worst ${worst.toFixed(6)})`}${areaOk ? "" : `, area ${area} against ${s.area}`}${s.area === undefined ? "" : `, area ${area.toFixed(6)}`}`);
  }
  for (const [name, o] of Object.entries(t.objects)) {
    const mine = parts.filter((p) => p.name === name);
    const problems: string[] = [];
    const faces = mine.reduce((n, p) => n + faceCount(p), 0);
    if (faces !== o.faces) problems.push(`${faces} faces, not ${o.faces}`);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of mine) {
      for (const f of facesOf(p)) {
        for (let i = 0; i < f.length; i += 3) {
          for (let k = 0; k < 3; k++) {
            lo[k] = Math.min(lo[k], f[i + k]);
            hi[k] = Math.max(hi[k], f[i + k]);
          }
        }
      }
    }
    // a file's stored world matrices can differ from the ones Blender works out on load by about a thousandth of a unit (the 2.82 demo)
    const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
    if (!(near(lo, o.bbox[0]) && near(hi, o.bbox[1]))) problems.push(`bounds ${lo.map((v) => v.toFixed(3))} to ${hi.map((v) => v.toFixed(3))}`);
    // an object hidden in Blender comes in on the hidden class, and a shown one does not
    if (mine.some((p) => (p.tag === HIDDEN_TAG) !== o.hidden)) problems.push(o.hidden ? "not on the hidden class" : "on the hidden class though shown");
    const got = (mine[0]?.extras as { ifc?: { psets?: Record<string, Property[]> } } | undefined)?.ifc?.psets?.["Custom properties"] ?? [];
    if (mine.length && !propsMatch(o.props, o.data_props, got)) problems.push(`custom properties ${got.map((g) => g.name).join(", ") || "none"}`);
    const free = [...mine];
    // a file before 2.8 keeps its colour as the legacy r, g, b, which Blender 4.4 does not give back as its diffuse colour, so a plain part's colour is not compared there
    const legacyColour = fileVersion(join(dir, file)) < 2.8;
    const missing = o.parts.filter((tp) => {
      const at = free.findIndex((g) => samePart(tp, g, mesh) || (legacyColour && tp.texture === null && tp.opacity === null && g.texture === undefined && g.opacity === undefined));
      if (at < 0) return true;
      free.splice(at, 1);
      return false;
    });
    if (missing.length || free.length) problems.push(`parts ${mine.length}, Blender has ${o.parts.length}; not matched: ${missing.length}${missing.length ? ` (Blender ${JSON.stringify(missing[0])}; reader ${JSON.stringify(free.map((g) => ({ color: g.color, texture: g.texture, opacity: g.opacity })))})` : ""}`);
    if (!parts.filter((p) => p.name === name).every((p) => (p.group ?? null) === o.group)) problems.push(`groups ${mine.map((p) => p.group ?? "none").join(", ")}`);
    const detail = problems.length ? ` (${problems.join("; ")})` : "";
    check(problems.length === 0, `${label}: ${name}, ${o.faces} faces, bounds, colours, pictures and groups as Blender has them${detail}`);
  }
  // the lamps: each lamp by name, its kind, place, brightness, colour, and a spot's or sun's direction and cone
  const tl = t.lights;
  const legacyLamps = fileVersion(join(dir, file)) < 4.0;
  const oldLamps = fileVersion(join(dir, file)) < 2.8;
  // a lamp with a constraint is counted as unapplied, as a mesh with a modifier is
  const ml = mesh.lights ?? [];
  const lightOk = ml.length === tl.length && tl.every((l) => {
    const r = ml.find((x) => x.name === l.name);
    // a lamp's energy before Blender 4.0 is rescaled on load (2.80's 10 W point lamp is 1000 in 4.4), so its brightness is compared from 4.0 on
    // before 2.8 Blender 4.4 leaves a lamp's matrix at the origin on load (2.79's lamp sits at 4.1, 1.0, 5.9 in the file), so its place is not compared there
    if (!r || r.kind !== l.kind || r.on !== l.on || (!oldLamps && !nearPoint(r.at, l.at)) || (!legacyLamps && Math.abs(r.brightness - l.brightness) > 1e-5)) return false;
    // Blender's colour is scene-linear; the reader gives it as sRGB, as a light's colour is kept
    const srgb = (v: number): number => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    if (!r.color || !nearPoint([r.color.r, r.color.g, r.color.b], l.color.map((v: number) => srgb(Math.min(1, Math.max(0, v)))))) return false;
    if (l.direction && (!r.direction || !nearPoint(r.direction, l.direction))) return false;
    if (l.spread !== undefined && (Math.abs((r.spread ?? -1) - l.spread) > 1e-5 || Math.abs((r.beam ?? -1) - (l.beam ?? 0)) > 1e-5)) return false;
    return true;
  });
  check(lightOk, `${label}: ${tl.length} lamps read as Blender has them (point, sun, spot: place, brightness, colour, direction, cone)`);

  // the materials: each one Blender keeps in the file has the blend mode, cutoff, render method and Principled values it has
  const blendNames: Record<string, string> = { OPAQUE: "opaque", CLIP: "clip", HASHED: "hashed", BLEND: "blend" };
  const renderNames: Record<string, string> = { DITHERED: "dithered", BLENDED: "blended" };
  const near1 = (a: number | null, b: number | null): boolean => (a === null || b === null ? a === b : Math.abs(a - b) < 1e-5);
  const mats = new Map(blendMaterials(bytes).map((m) => [m.name, m]));
  const matProblems = t.materials.filter((m) => {
    const r = mats.get(m.name);
    // a file before 2.8 can keep its materials elsewhere than the reader finds them (2.56's are not in its block list), so a missing one is not compared there
    if (!r) return fileVersion(join(dir, file)) >= 2.8;
    const render = r.render;
    // a file before 4.2 has its blend mode only as it was stored: Blender 4.4 has already changed it on load, so it is not compared there
    const blendOk = render === null || blendNames[m.blend] === r.blend;
    // the Principled values only where the file has a node tree: Blender adds one on load to an older material without it
    const principled = r.roughness !== null || r.alpha !== null || r.metallic !== null;
    // an Alpha socket the file lacks (an old node tree) reads as none; Blender may give it its default on load
    const valuesOk = !principled || ((r.alpha === null || near1(m.alpha, r.alpha)) && near1(m.roughness, r.roughness) && near1(m.metallic, r.metallic));
    // a cutoff the file does not hold (before 2.5x) is not compared: Blender sets its own default on load
    const cutoffOk = r.cutoff === null || near1(m.cutoff, r.cutoff);
    return !blendOk || !cutoffOk || (render !== null && m.render !== null && renderNames[m.render] !== render) || !valuesOk;
  });
  check(matProblems.length === 0, `${label}: ${t.materials.length} materials with their blend modes, cutoffs and Principled values as Blender has them${matProblems.length ? `: ${matProblems.map((m) => m.name).join(", ")} differ` : ""}`);

  // the curves: how many splines are drawn, how many points, and where they lie
  const lines = linesOf(mesh);
  const pts = lines.flatMap((l) => l.points);
  const axis = (k: number): number[] => pts.filter((_, i) => i % 3 === k);
  const lineBox = pts.length === 0 ? null : [[0, 1, 2].map((k) => Math.min(...axis(k))), [0, 1, 2].map((k) => Math.max(...axis(k)))];
  const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 2e-3);
  const boxOk = t.lines.bbox === null ? lineBox === null : lineBox !== null && near(lineBox[0], t.lines.bbox[0]) && near(lineBox[1], t.lines.bbox[1]);
  // the points, matched one to one, each coordinate within 2e-3 (Blender's float32 against the reader's)
  const mine = Array.from({ length: pts.length / 3 }, (_, i) => [pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]]);
  const pointsOk = samePoints(mine, t.lines.coords);
  // a file's loose edges come in as lines too: alone, their chains hold one edge fewer than their points, each
  if (t.loose_edges > 0 && t.lines.splines > 0) {
    console.log(`skip  ${label}: ${t.loose_edges} loose edges with ${t.lines.splines} curve splines: the curve points are not separated from the loose edges`);
  } else if (t.loose_edges === 0) {
    const linesOk = lines.length === t.lines.splines && pts.length / 3 === t.lines.points && boxOk && pointsOk;
    check(linesOk, `${label}: ${t.lines.splines} curve splines drawn, ${t.lines.points} points, as Blender evaluates them (${lines.length} splines, ${pts.length / 3} points${pointsOk ? "" : ", points differ"})`);
  }
  if (t.lines.splines === 0) {
    const edges = lines.reduce((n, l) => n + l.points.length / 3 - 1, 0);
    check(edges === t.loose_edges, `${label}: ${t.loose_edges} loose edges come in as lines, chained where they share vertices (${edges} edges in ${lines.length} lines)`);
  }
  // the cameras: each camera Blender has is a saved view, the active one first, with its place, axes and frame
  const cameraProblems = viewProblems(t.cameras, mesh.views?.named ?? []);
  check(cameraProblems.length === 0, `${label}: ${t.cameras.length} cameras as saved views, the active one first, with their frames as Blender frames them${cameraProblems.length ? ` (${cameraProblems.join("; ")})` : ""}`);
}

/**
 * Whether two point lists are the same set, each point of one matched by a point of the other within 2e-3 on every
 * axis. Both are sorted by x and matched in a sliding window, so points that differ only in z still pair up.
 */
/** The points with each position once: a point within tol of one already kept is dropped. */
function distinctPoints(pts: number[][], tol: number): number[][] {
  const kept: number[][] = [];
  for (const p of pts) if (!kept.some((q) => nearPoint(p, q, tol))) kept.push(p);
  return kept;
}

function samePoints(a: number[][], b: number[][], tol = 2e-3): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort((p, q) => p[0] - q[0]);
  const sb = [...b].sort((p, q) => p[0] - q[0]);
  const used = new Uint8Array(sb.length);
  let lo = 0;
  for (const p of sa) {
    while (lo < sb.length && sb[lo][0] < p[0] - tol) lo++;
    let found = false;
    for (let k = lo; k < sb.length && sb[k][0] <= p[0] + tol; k++) {
      if (!used[k] && nearPoint(p, sb[k], tol)) {
        used[k] = 1;
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

function nearPoint(a: number[], b: number[], tol = 2e-3): boolean {
  return a.every((v, i) => Math.abs(v - b[i]) < tol);
}

function sorted(o: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

/** One row per sample file: what the reader reads in it, or why it refuses it. Printed, not a pass or a fail. */
function row(path: string, rel: string): void {
  const head = headerOf(path);
  try {
    const m = parseBlend(new Uint8Array(readFileSync(path)));
    const objects = new Set(m.parts.map((p) => p.name)).size;
    const faces = m.parts.reduce((n, p) => n + faceCount(p), 0);
    console.log(`row   ${rel}  ${head}  ${m.parts.length} parts, ${objects} objects, ${faces} faces, skipped ${JSON.stringify(sorted(m.skipped))}`);
  } catch (e) {
    console.log(`row   ${rel}  ${head}  refused: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const samples = process.env.BLEND_SAMPLES;
const blender = process.env.BLENDER;
const sampleFiles = samples ? blendFiles(samples) : [];
if (samples) {
  console.log(`rows  ${sampleFiles.length} .blend files under BLEND_SAMPLES`);
  for (const path of sampleFiles) row(path, path.slice(samples.length + 1));
} else {
  console.log("skip  sample files: set BLEND_SAMPLES to a folder of .blend files to walk them");
}

if (!blender) {
  console.log("skip  Blender fixtures: set BLENDER to the Blender binary to run them");
} else {
  const dir = mkdtempSync(join(tmpdir(), "blend-check-"));
  const script = join(dir, "gen.py");
  const out = join(dir, "fixtures");
  writeFileSync(script, GEN_PY);
  const shipped = shippedFiles(blender);
  let truth: Fixtures | null = null;
  try {
    const log = execFileSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", out, ...shipped, ...sampleFiles], {
      encoding: "utf8",
      maxBuffer: 256 << 20,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const line = log.split("\n").find((l) => l.startsWith("BLEND_TRUTH "));
    truth = line ? (JSON.parse(line.slice("BLEND_TRUTH ".length)) as Fixtures) : null;
  } catch (e) {
    check(false, `Blender builds the fixtures: ${(e as Error).message.split("\n")[0]}`);
  }
  if (truth) {
    check(true, "Blender builds the fixtures and prints their ground truth");
    checkFile(out, "default.blend", truth.default as Truth);
    checkFile(out, "default_z.blend", truth.default as Truth);
    checkFile(out, "scene.blend", truth.scene as Truth);
    checkFile(out, "scene_z.blend", truth.scene as Truth);
    checkFile(out, "scene_gzip.blend", truth.scene as Truth);
    checkFile(out, "features.blend", truth.features as Truth);
    checkFile(out, "b14_objects.blend", truth.b14 as Truth, "batch 14 objects");
    checkFile(out, "surfaces.blend", truth.surfaces as Truth, "NURBS surfaces");
    checkFile(out, "bevel.blend", truth.bevel as Truth, "curve solids");
    checkFile(out, "profile.blend", truth.profile as Truth, "profile bevels");
    checkFile(out, "hair.blend", truth.hair as Truth, "hair curves");
    // the hair curves one by one, in order: the same count of points in each, every point within 1e-6 of Blender's
    {
      const hairMesh = parseBlend(new Uint8Array(readFileSync(join(out, "hair.blend"))));
      const got = linesOf(hairMesh).map((l) => { const q: number[][] = []; for (let i = 0; i < l.points.length; i += 3) q.push([l.points[i], l.points[i + 1], l.points[i + 2]]); return q; });
      const want = truth.hair.hair_curves ?? [];
      const within = got.length === want.length && got.every((g, i) => g.length === want[i].length && g.every((p, j) => p.every((v, k) => Math.abs(v - want[i][j][k]) <= 1e-6)));
      const counts = got.map((g) => g.length).join("+");
      check(within, `hair curves: ${got.length} curves of ${counts} points, every point within 1e-6 of Blender's, curve by curve`);
    }
    // the reader's object type constants: a camera (11), a speaker (12), a light probe (13), a lattice (22) and an armature (25)
    const types: Record<string, number> = { EMPTY: 0, MESH: 1, CURVE: 2, SURFACE: 3, FONT: 4, META: 5, LIGHT: 10, CAMERA: 11, SPEAKER: 12, LIGHT_PROBE: 13, LATTICE: 22, ARMATURE: 25 };
    check(Object.entries(types).every(([k, v]) => truth.enum[k] === v), `Blender's object type numbers are the ones the reader reads (${Object.keys(types).join(", ")})`);

    const whole = new Uint8Array(readFileSync(join(out, "scene.blend")));
    const half = thrown(() => parseBlend(whole.subarray(0, whole.length >> 1)));
    check(half !== null && /^its? /.test(half), `half of scene.blend is refused: ${half}`);
    checkFile(out, "big.blend", truth.big as Truth, `a mesh of ${truth.big_faces ?? "?"} faces`);
    checkFile(out, "big_z.blend", truth.big as Truth, `a mesh of ${truth.big_faces ?? "?"} faces, zstd in several frames`);
    const zWhole = new Uint8Array(readFileSync(join(out, "scene_z.blend")));
    const zHalf = thrown(() => parseBlend(zWhole.subarray(0, zWhole.length >> 1)));
    check(zHalf !== null && /^its? /.test(zHalf), `half of scene_z.blend is refused: ${zHalf}`);

    if (shipped.length === 0) console.log("skip  Blender's shipped files: none of SHIPPED is in this Blender's folders");
    for (const path of shipped) {
      const t = truth.files?.[path] as Truth | { error: string } | undefined;
      const label = `${headerOf(path)} ${path.split("/").slice(-2).join("/")}`;
      if (t && !("error" in t)) checkFile(dirname(path), path.split("/").pop() ?? path, t, label);
      else check(false, `${label}: Blender read it`);
    }
    for (const path of sampleFiles) {
      const rel = path.slice((samples ?? "").length + 1);
      const t = truth.files?.[path] as Truth | { error: string } | undefined;
      if (t && !("error" in t)) checkFile(dirname(path), path.split("/").pop() ?? path, t, `${headerOf(path)} ${rel}`);
      else console.log(`skip  ${rel}: ${headerOf(path)}, ${t && "error" in t ? "this Blender can't open it, so its read is not compared" : "no Blender truth"}`);
    }
  }
  // BLEND_KEEP names a folder to keep the fixtures in, for reading one by hand
  if (process.env.BLEND_KEEP) console.log(`keep  fixtures in ${dir}`);
  else rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
