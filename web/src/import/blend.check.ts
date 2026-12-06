// Checks the Blender reader under Node. Run from web/:
//   npx tsx src/import/blend.check.ts
// The hand-built files always run: text that isn't a .blend, a file cut short, one with no struct table,
// a damaged compressed stream, a gzip file and a header this reader can't use each give a short clause,
// and a gzip file reads through. With BLENDER set to the Blender binary
// (BLENDER=/Applications/Blender.app/Contents/MacOS/Blender) Blender builds the fixtures headless and
// prints what each holds, and the reader must match it: the default startup cube, and a scene with a
// parented, rotated and scaled cube, a child whose parent moved, every Euler order, quaternion and
// axis-angle rotations, delta transforms, a Suzanne with two material slots (one linked to the object),
// an n-gon, a modifier, a curve, a collection instance, a second collection and a linked object, saved
// uncompressed, zstd-compressed and gzip-compressed. Blender's own older files are read too: the ones a
// Blender install ships (SHIPPED: app templates saved by 2.80, brush assets saved by 4.3 and 4.4), each
// against what that Blender reads in it. Blender is only ever run headless on its own files.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { decompress } from "fzstd";
import { parseBlend } from "./blend.ts";
import { type MeshFile } from "./mesh.ts";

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
function blend5Cube(scale: number, overlap: boolean): Uint8Array {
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
    }),
  );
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
  for (const p of m.parts) for (const f of p.faces) for (let i = 0; i < f.length; i += 3) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], f[i + k]);
    hi[k] = Math.max(hi[k], f[i + k]);
  }
  const faces = m.parts.reduce((n, p) => n + p.faces.length, 0);
  check(m.parts.length === 1 && m.parts[0].name === "Cube" && faces === 6, `a Blender 5.0 cube (${label}): one part, Cube, 6 faces: ${m.parts.length} parts, ${faces} faces`);
  check(lo.every((v) => Math.abs(v + 1) < 1e-6) && hi.every((v) => Math.abs(v - 1) < 1e-6), `a Blender 5.0 cube (${label}): its positions are the unit cube's corners`);
  check(m.frame?.mm === 1000 && Object.keys(m.skipped).length === 0, `a Blender 5.0 cube (${label}): a unit of 1000 mm, nothing left out`);
}
const scaled = parseBlend(blend5Cube(0.001, false));
check(scaled.frame?.mm === 1, `a Blender 5.0 scene with a unit scale of 0.001 is 1 mm to a unit: ${scaled.frame?.mm}`);

// ---- Blender's own files -----------------------------------------------------------------------

/** Blender's ground truth for one file: its mesh objects by name, and what it leaves out. */
interface Truth {
  objects: Record<string, { faces: number; bbox: number[][]; colours: (number[] | null)[]; group: string | null; unapplied: boolean }>;
  skipped: Record<string, number>;
  mm: number;
}

/** What Blender's script prints: the truth for each fixture, and for each file it was given to open. */
interface Fixtures {
  default: Truth;
  scene: Truth;
  big: Truth;
  big_faces: number;
  files: Record<string, Truth | { error: string }>;
}

/** Blender's script: builds the fixtures in the folder it is given, and prints their ground truth as one JSON line. */
/** the side of a square grid of just over a million faces, where imports used to refuse a file */
const BIG_SIDE = 1010;

const GEN_PY = String.raw`import bpy, bmesh, gzip, json, math, os, sys

OUT = sys.argv[sys.argv.index("--") + 1]
os.makedirs(OUT, exist_ok=True)
TRUTH = {}


def bbox(ob):
    # the vertices the faces use: a loose vertex is not drawn, so it does not count
    used = sorted({v for p in ob.data.polygons for v in p.vertices})
    pts = [ob.matrix_world @ ob.data.vertices[v].co for v in used]
    return [[min(p[i] for p in pts) for i in range(3)], [max(p[i] for p in pts) for i in range(3)]]


def modifiers_of(ob):
    # the modifiers the file has: a file before 2.92 has none of Blender's geometry nodes modifiers, and a file
    # before 4.1 has no 'Auto Smooth' one, which Blender adds on load when it upgrades the mesh's smooth-by-angle flag
    def added_on_load(m):
        if m.type != 'NODES':
            return False
        return bpy.data.version < (2, 92, 0) or (bpy.data.version < (4, 1, 0) and m.node_group is not None and m.node_group.name == 'Auto Smooth')
    return sum(1 for m in ob.modifiers if not added_on_load(m))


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


def colour_of(mat):
    # the Principled base colour when the material has one, else its viewport colour; both as sRGB
    if mat is None:
        return None
    if mat.node_tree is not None:
        for n in mat.node_tree.nodes:
            if n.type == 'BSDF_PRINCIPLED':
                c = n.inputs['Base Color'].default_value
                return [srgb(c[0]), srgb(c[1]), srgb(c[2])]
    d = mat.diffuse_color
    return [srgb(d[0]), srgb(d[1]), srgb(d[2])]


def slot_material(ob, idx):
    if not ob.material_slots:
        return None
    return ob.material_slots[min(idx, len(ob.material_slots) - 1)].material


def truth(scene):
    objs, skipped = {}, {}
    def bump(k):
        skipped[k] = skipped.get(k, 0) + 1
    mesh_obs = []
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
        elif ob.type in ('CURVE', 'SURFACE', 'FONT', 'META'):
            bump("curve or surface")
        elif ob.type in ('GPENCIL', 'GREASEPENCIL'):
            bump("grease pencil")
        elif ob.type == 'EMPTY' and ob.instance_type == 'COLLECTION' and ob.instance_collection is not None:
            bump("collection instance")
    # a mesh with no faces has nothing to draw, so it is not an object here
    drawn = [ob for ob in mesh_obs if len(ob.data.polygons) > 0]
    holders = holders_of(scene)
    distinct = set(holders.get(ob.name, "") for ob in drawn)
    for ob in drawn:
        used = {}
        for p in ob.data.polygons:
            m = slot_material(ob, p.material_index)
            used[m.name if m else ""] = colour_of(m)
        group = holders.get(ob.name, "")
        objs[ob.name] = {
            "faces": len(ob.data.polygons),
            "bbox": bbox(ob),
            "colours": list(used.values()),
            "group": group if len(distinct) >= 2 and group and bpy.data.version >= (2, 80, 0) else None,
            "unapplied": modifiers_of(ob) > 0,
        }
    return {"objects": objs, "skipped": skipped, "mm": round(scene.unit_settings.scale_length * 1000, 9)}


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

/** Matches one file's mesh against Blender's ground truth for it, one line for each object. */
function checkFile(dir: string, file: string, t: Truth, label = file.replace(".blend", "")): void {
  const mesh: MeshFile = parseBlend(new Uint8Array(readFileSync(join(dir, file))));
  check(JSON.stringify(sorted(mesh.skipped)) === JSON.stringify(sorted(t.skipped)), `${label}: left out ${JSON.stringify(t.skipped)}`);
  check(Math.abs((mesh.frame?.mm ?? NaN) - t.mm) < 1e-6 && mesh.frame?.yUp === false, `${label}: ${mesh.frame?.mm} mm to a unit, z up`);
  const names = new Set(mesh.parts.map((p) => p.name));
  const want = Object.keys(t.objects);
  check(names.size === want.length && want.every((n) => names.has(n)), `${label}: parts are the ${want.length} mesh objects`);
  for (const [name, o] of Object.entries(t.objects)) {
    const parts = mesh.parts.filter((p) => p.name === name);
    const problems: string[] = [];
    const faces = parts.reduce((n, p) => n + p.faces.length, 0);
    if (faces !== o.faces) problems.push(`${faces} faces, not ${o.faces}`);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of parts) {
      for (const f of p.faces) {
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
    const got = parts.map((p) => (p.color ? [p.color.r, p.color.g, p.color.b] : null));
    const same = (a: number[] | null, b: number[] | null): boolean => (a === null || b === null ? a === b : near(a, b));
    if (!(got.length === o.colours.length && o.colours.every((w) => got.some((g) => same(g, w))))) problems.push(`colours ${JSON.stringify(got)}`);
    if (!parts.every((p) => (p.group ?? null) === o.group)) problems.push(`groups ${parts.map((p) => p.group ?? "none").join(", ")}`);
    const detail = problems.length ? ` (${problems.join("; ")})` : "";
    check(problems.length === 0, `${label}: ${name}, ${o.faces} faces, bounds, colours and group as Blender has them${detail}`);
  }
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
    const faces = m.parts.reduce((n, p) => n + p.faces.length, 0);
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
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
