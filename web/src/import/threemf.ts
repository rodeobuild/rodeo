// 3MF, the 3D Manufacturing Format slicers and printers read, the reading side (no DOM). parse3mf
// reads the package (a zip of XML parts): the root model part named by _rels/.rels, its build items
// placed through their transforms, and each object's components resolved recursively, in the model
// parts the production extension names. Each object's triangles are split into parts by colour (the
// base materials and colour groups of the core and materials specs; alpha below full becomes opacity)
// and by texture (a texture2dgroup of the materials extension, its image a JPEG or PNG in the package,
// placed by each corner's tex2coord). Each build item's parts are grouped under the item's name when
// a file has more than one. Parts keep the file's units: the frame gives millimetres per unit and z
// up, which the import scales by. Objects other than model and surface (support and the rest) are
// left out and counted, and so are the beams, balls and slice stacks of the beam lattice and slice
// extensions, which are not drawn. Element and attribute names match by local name, since namespace
// prefixes vary.

import { unzip } from "./zip.ts";
import { parseXml, type XmlNode } from "./xml.ts";
import type { MeshFile, MeshPart, MeshTexture } from "./mesh.ts";

/** How many components deep an object may nest before the rest are left out. */
const MAX_DEPTH = 16;
/** The millimetres in each unit a model's `unit` attribute names (millimeter when it names none). */
const UNIT_MM: Readonly<Record<string, number>> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};
/** Object types that hold printable geometry; the rest are left out. */
const PRINTED = new Set(["model", "surface"]);

/** A colour from a base material or colour group: 0..255 channels and alpha. */
interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * A triangle: its three vertex indices, the resource it names (its pid: a base material or colour
 * group, or a texture group), and the three indices into that resource (p1, p2, p3; p2 and p3 take p1
 * when the file leaves them out).
 */
interface Tri {
  v: [number, number, number];
  pid: string | null;
  p: [number, number, number];
}

/** A component of an object: the object it places, its transform (a 4 × 4 row-vector matrix) and the model part it is in, if not this one. */
interface Component {
  objectId: string;
  matrix: number[];
  path: string | null;
}

/** An object as the model part states it. */
interface ObjectDef {
  type: string;
  name: string | null;
  /** the default colour or texture group: its pid and pindex */
  pid: string | null;
  pindex: number;
  /** vertex positions, x, y, z per vertex (NaN where the file's value is not a number) */
  xyz: Float64Array;
  tris: Tri[];
  components: Component[];
  /** the beam lattice's beams and balls, drawn as six-sided struts and small octahedra (their triangles are in tris) */
  beams: number;
  balls: number;
  /** whether the object is built from slices (a slice stack it names) */
  sliced: boolean;
}

/**
 * A multi-property group: the property resources it mixes (pids) and, for each multi element, the
 * index it takes in each (pindices). Its colours are read from the first property that has one.
 */
interface MultiGroup {
  pids: string[];
  combos: number[][];
}

/**
 * A composite material: the base materials it mixes (matid) and, for each composite element, the base
 * index with the largest share (`dominant`) and whether more than one share is used (`mixed`).
 */
interface Composite {
  matid: string;
  dominant: number[];
  mixed: boolean[];
}

/** A texture group: the texture2d it is on (by id), and each tex2coord's u and v in order. */
interface TexGroup {
  texid: string;
  uvs: [number, number][];
}

/** A model part: its objects and its colour and texture resources by id. */
interface ModelPart {
  objects: Map<string, ObjectDef>;
  colours: Map<string, (Rgba | null)[]>;
  /** texture2d resources by id: the image's path in the package, in normal form */
  images: Map<string, string>;
  texGroups: Map<string, TexGroup>;
  multi: Map<string, MultiGroup>;
  composite: Map<string, Composite>;
}

/** A build item: the object it places (in the model part named by `path`, else this one), its transform and its part number. */
interface BuildItem {
  objectId: string;
  matrix: number[];
  path: string | null;
  label: string | null;
}

/** The local part of a name: "m:colorgroup" is "colorgroup". */
function local(name: string): string {
  const at = name.indexOf(":");
  return at < 0 ? name : name.slice(at + 1);
}

/** An attribute by its local name ("p:path" is found as "path"), or null. */
function attr(node: XmlNode, name: string): string | null {
  if (name in node.attrs) return node.attrs[name];
  for (const key of Object.keys(node.attrs)) if (local(key) === name) return node.attrs[key];
  return null;
}

/** The child elements with a local name. */
function kids(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => local(c.name) === name);
}

/** A hex colour, #RRGGBB or #RRGGBBAA, or null. */
function hexColour(s: string | null): Rgba | null {
  const m = s ? /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.trim()) : null;
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
}

/** A 4 × 4 matrix, row-major, from a transform attribute's 12 numbers (identity when absent or not 12 numbers). */
function matrixOf(s: string | null): number[] {
  const id = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  if (!s) return id;
  const n = s.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some((v) => !Number.isFinite(v))) return id;
  // the file's twelve numbers are the x, y and z images (rows 0 to 2) and the origin (row 3)
  return [n[0], n[1], n[2], 0, n[3], n[4], n[5], 0, n[6], n[7], n[8], 0, n[9], n[10], n[11], 1];
}

/** a × b for 4 × 4 row-major matrices: a row vector times a, then b, is a row vector times a × b. */
function mul(a: number[], b: number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = s;
    }
  return out;
}

/** The determinant of a matrix's 3 × 3 part: negative when it mirrors. */
function det3(m: number[]): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

/** A point through a matrix, as a row vector times it. */
function apply(m: number[], x: number, y: number, z: number): [number, number, number] {
  return [x * m[0] + y * m[4] + z * m[8] + m[12], x * m[1] + y * m[5] + z * m[9] + m[13], x * m[2] + y * m[6] + z * m[10] + m[14]];
}

/** The colour a (pid, index) pair names in a model part, or null. */
function colourOf(part: ModelPart, pid: string | null, index: number): Rgba | null {
  if (pid === null) return null;
  return part.colours.get(pid)?.[index] ?? null;
}

/**
 * The colour a triangle's (pid, p1) names: a base material or colour group directly, the first
 * property with a colour of a multi-property group, or the largest share of a composite material.
 * `mixed` says the triangle mixes colours, which a part can't show (it takes the first).
 */
function resolveColour(part: ModelPart, pid: string | null, index: number): { colour: Rgba | null; mixed: boolean } {
  if (pid === null) return { colour: null, mixed: false };
  const multi = part.multi.get(pid);
  if (multi) {
    const combo = multi.combos[index] ?? [];
    let first: Rgba | null = null;
    let coloured = 0;
    multi.pids.forEach((p, k) => {
      const c = colourOf(part, p, combo[k]);
      if (c) {
        coloured++;
        first ??= c;
      }
    });
    return { colour: first, mixed: coloured > 1 };
  }
  const comp = part.composite.get(pid);
  if (comp) return { colour: colourOf(part, comp.matid, comp.dominant[index]), mixed: comp.mixed[index] ?? false };
  return { colour: colourOf(part, pid, index), mixed: false };
}

/** Whether vertex `v` of an object exists and has finite coordinates. */
function usable(obj: ObjectDef, v: number): boolean {
  const nv = obj.xyz.length / 3;
  return Number.isInteger(v) && v >= 0 && v < nv && Number.isFinite(obj.xyz[3 * v]) && Number.isFinite(obj.xyz[3 * v + 1]) && Number.isFinite(obj.xyz[3 * v + 2]);
}

/** An object element's mesh and components, with its type, name and default colour. */
function readObject(el: XmlNode): ObjectDef {
  const obj: ObjectDef = {
    type: attr(el, "type") ?? "model",
    name: attr(el, "name"),
    pid: attr(el, "pid"),
    pindex: Number(attr(el, "pindex") ?? 0),
    xyz: new Float64Array(0),
    tris: [],
    components: [],
    beams: 0,
    balls: 0,
    sliced: attr(el, "slicestackid") !== null,
  };
  for (const mesh of kids(el, "mesh")) {
    const verts = kids(mesh, "vertices").flatMap((v) => kids(v, "vertex"));
    obj.xyz = new Float64Array(3 * verts.length);
    verts.forEach((v, i) => {
      obj.xyz[3 * i] = Number(attr(v, "x"));
      obj.xyz[3 * i + 1] = Number(attr(v, "y"));
      obj.xyz[3 * i + 2] = Number(attr(v, "z"));
    });
    for (const list of kids(mesh, "triangles"))
      for (const t of kids(list, "triangle")) {
        const p1 = Number(attr(t, "p1") ?? obj.pindex);
        const p2 = attr(t, "p2") === null ? p1 : Number(attr(t, "p2"));
        const p3 = attr(t, "p3") === null ? p1 : Number(attr(t, "p3"));
        obj.tris.push({
          v: [Number(attr(t, "v1")), Number(attr(t, "v2")), Number(attr(t, "v3"))],
          pid: attr(t, "pid") ?? obj.pid,
          p: [p1, p2, p3],
        });
      }
    // a beam lattice's beams and balls, drawn as six-sided struts and small octahedra in the object's own
    // colour, added to its triangles
    for (const lattice of kids(mesh, "beamlattice")) latticeTriangles(lattice, obj);
  }
  for (const comps of kids(el, "components"))
    for (const c of kids(comps, "component")) {
      const objectId = attr(c, "objectid");
      if (objectId !== null) obj.components.push({ objectId, matrix: matrixOf(attr(c, "transform")), path: attr(c, "path") });
    }
  return obj;
}

/** The sides a beam is drawn with: a hexagonal strut is the fewest that still reads as round. */
const STRUT_SIDES = 6;

/**
 * A beam lattice (the 3MF beam lattice extension) as triangles of `obj`: each beam a six-sided strut from
 * its v1 to its v2, r1 to r2 across (the lattice's radius when not given), closed flat at both ends (its
 * sphere and hemisphere caps are drawn flat; where struts meet, the joint is filled by its neighbours);
 * each ball an octahedron of its radius at its vertex. The new vertices are added after the mesh's own.
 */
function latticeTriangles(lattice: XmlNode, obj: ObjectDef): void {
  const radius = Number(attr(lattice, "radius") ?? 0);
  const ballRadius = Number(attr(lattice, "ballradius") ?? radius);
  const beams = kids(lattice, "beams").flatMap((b) => kids(b, "beam"));
  const balls = kids(lattice, "balls").flatMap((b) => kids(b, "ball"));
  const base = obj.xyz;
  const nBase = base.length / 3;
  const extra: number[] = [];
  const at = (i: number): [number, number, number] => [base[3 * i], base[3 * i + 1], base[3 * i + 2]];
  const add = (x: number, y: number, z: number): number => {
    extra.push(x, y, z);
    return nBase + extra.length / 3 - 1;
  };
  const tri = (a: number, b: number, c: number, pid: string | null, p: number): void => {
    obj.tris.push({ v: [a, b, c], pid, p: [p, p, p] });
  };
  for (const beam of beams) {
    const v1 = Number(attr(beam, "v1"));
    const v2 = Number(attr(beam, "v2"));
    if (!(v1 >= 0 && v1 < nBase && v2 >= 0 && v2 < nBase)) continue;
    const r1 = Number(attr(beam, "r1") ?? radius);
    const r2 = Number(attr(beam, "r2") ?? r1);
    const a = at(v1);
    const b = at(v2);
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    if (!(len > 0) || !(r1 > 0 || r2 > 0)) continue;
    const z = d.map((c) => c / len);
    // two directions across the beam: u away from the axis's smallest component, w = z × u
    const seed = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const dot = seed[0] * z[0] + seed[1] * z[1] + seed[2] * z[2];
    const u0 = [seed[0] - dot * z[0], seed[1] - dot * z[1], seed[2] - dot * z[2]];
    const ul = Math.hypot(u0[0], u0[1], u0[2]);
    const u = u0.map((c) => c / ul);
    const w = [z[1] * u[2] - z[2] * u[1], z[2] * u[0] - z[0] * u[2], z[0] * u[1] - z[1] * u[0]];
    const ring = (p: [number, number, number], r: number): number[] => {
      const out: number[] = [];
      for (let k = 0; k < STRUT_SIDES; k++) {
        const t = (2 * Math.PI * k) / STRUT_SIDES;
        const c = Math.cos(t) * r;
        const s = Math.sin(t) * r;
        out.push(add(p[0] + c * u[0] + s * w[0], p[1] + c * u[1] + s * w[1], p[2] + c * u[2] + s * w[2]));
      }
      return out;
    };
    const lo = ring(a, r1);
    const hi = ring(b, r2);
    const pid = attr(beam, "pid") ?? obj.pid;
    const p = Number(attr(beam, "p1") ?? obj.pindex);
    for (let k = 0; k < STRUT_SIDES; k++) {
      const k1 = (k + 1) % STRUT_SIDES;
      // the sides, wound so their faces look outward (the ring turns anticlockwise about the axis)
      tri(lo[k], lo[k1], hi[k1], pid, p);
      tri(lo[k], hi[k1], hi[k], pid, p);
      // the flat ends: v2's facing along the axis, v1's against it
      if (k > 0 && k1 > 0) {
        tri(hi[0], hi[k], hi[k1], pid, p);
        tri(lo[0], lo[k1], lo[k], pid, p);
      }
    }
    obj.beams++;
  }
  for (const ball of balls) {
    const v = Number(attr(ball, "vindex"));
    const r = Number(attr(ball, "r") ?? ballRadius);
    if (!(v >= 0 && v < nBase) || !(r > 0)) continue;
    const c = at(v);
    const px = add(c[0] + r, c[1], c[2]);
    const nx = add(c[0] - r, c[1], c[2]);
    const py = add(c[0], c[1] + r, c[2]);
    const ny = add(c[0], c[1] - r, c[2]);
    const pz = add(c[0], c[1], c[2] + r);
    const nz = add(c[0], c[1], c[2] - r);
    const pid = attr(ball, "pid") ?? obj.pid;
    const p = Number(attr(ball, "p") ?? obj.pindex);
    for (const [x, y] of [[px, py], [py, nx], [nx, ny], [ny, px]] as const) {
      tri(x, y, pz, pid, p);
      tri(y, x, nz, pid, p);
    }
    obj.balls++;
  }
  if (extra.length) {
    const xyz = new Float64Array(base.length + extra.length);
    xyz.set(base);
    xyz.set(extra, base.length);
    obj.xyz = xyz;
  }
}

/** One model part: its objects and colour and texture resources, and (for the root model) its build items. */
function readModel(root: XmlNode): { part: ModelPart; build: BuildItem[] } {
  const part: ModelPart = { objects: new Map(), colours: new Map(), images: new Map(), texGroups: new Map(), multi: new Map(), composite: new Map() };
  for (const res of kids(root, "resources"))
    for (const el of res.children) {
      const id = attr(el, "id");
      if (id === null) continue;
      const name = local(el.name);
      if (name === "basematerials") part.colours.set(id, kids(el, "base").map((b) => hexColour(attr(b, "displaycolor"))));
      else if (name === "colorgroup") part.colours.set(id, kids(el, "color").map((c) => hexColour(attr(c, "color"))));
      else if (name === "texture2d") {
        const path = attr(el, "path");
        if (path !== null) part.images.set(id, normal(path));
      } else if (name === "multiproperties") {
        const pids = (attr(el, "pids") ?? "").split(/\s+/).filter((x) => x !== "");
        part.multi.set(id, { pids, combos: kids(el, "multi").map((m) => (attr(m, "pindices") ?? "").split(/\s+/).map(Number)) });
      } else if (name === "compositematerials") {
        const matid = attr(el, "matid");
        const indices = (attr(el, "matindices") ?? "").split(/\s+/).map(Number);
        if (matid !== null)
          part.composite.set(id, {
            matid,
            dominant: kids(el, "composite").map((c) => {
              const shares = (attr(c, "values") ?? "").split(/\s+/).map(Number);
              let best = 0;
              shares.forEach((v, k) => {
                if (v > (shares[best] ?? -Infinity)) best = k;
              });
              return indices[best] ?? NaN;
            }),
            mixed: kids(el, "composite").map((c) => (attr(c, "values") ?? "").split(/\s+/).filter((v) => Number(v) > 0).length > 1),
          });
      } else if (name === "texture2dgroup") {
        const texid = attr(el, "texid");
        if (texid !== null) part.texGroups.set(id, { texid, uvs: kids(el, "tex2coord").map((c) => [Number(attr(c, "u")), Number(attr(c, "v"))]) });
      } else if (name === "object") part.objects.set(id, readObject(el));
    }
  const build: BuildItem[] = [];
  for (const b of kids(root, "build"))
    for (const item of kids(b, "item")) {
      const objectId = attr(item, "objectid");
      if (objectId !== null) build.push({ objectId, matrix: matrixOf(attr(item, "transform")), path: attr(item, "path"), label: attr(item, "partnumber") });
    }
  return { part, build };
}

/** A part name as the package's keys hold it: lower case, no leading slash, forward slashes. */
function normal(name: string): string {
  return name.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
}

/** The package's files by normal name, and the name of its root model part. */
function packageOf(bytes: Uint8Array): { files: Map<string, () => Uint8Array>; rootName: string } {
  let entries: Map<string, () => Uint8Array>;
  try {
    entries = unzip(bytes);
  } catch {
    throw new Error("not a 3MF file (it isn't a zip package)");
  }
  const files = new Map<string, () => Uint8Array>();
  for (const [name, get] of entries) files.set(normal(name), get);
  let rootName: string | null = null;
  const rels = files.get("_rels/.rels");
  if (rels) {
    for (const r of kids(parseXml(new TextDecoder().decode(rels())), "Relationship")) {
      const target = attr(r, "Target");
      if (target && /\/3dmodel$/i.test(attr(r, "Type") ?? "")) {
        rootName = normal(target);
        break;
      }
    }
  }
  if (rootName === null || !files.has(rootName)) rootName = files.has("3d/3dmodel.model") ? "3d/3dmodel.model" : null;
  if (rootName === null) rootName = [...files.keys()].find((n) => n.endsWith(".model")) ?? null;
  if (rootName === null) throw new Error("not a 3MF file (no 3D model part in the package)");
  return { files, rootName };
}

/** A PNG or JPEG's type from its first bytes, or null (3MF textures are one of the two). */
function imageMime(b: Uint8Array): "image/png" | "image/jpeg" | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** The last part of a package name: the file's own name. */
function baseName(path: string): string {
  return path.split("/").pop() ?? path;
}

/**
 * A 3MF file's triangles as parts. Each object's triangles are placed by its build items and their
 * components, split by colour and texture; parts keep the file's units, with the frame giving
 * millimetres per unit. Throws when the file is not a 3MF package or holds no meshes.
 */
export function parse3mf(bytes: Uint8Array): MeshFile {
  const { files, rootName } = packageOf(bytes);
  const cache = new Map<string, { part: ModelPart; build: BuildItem[]; unit: string | null; required: string | null }>();
  const load = (key: string): { part: ModelPart; build: BuildItem[]; unit: string | null; required: string | null } => {
    let m = cache.get(key);
    if (!m) {
      const get = files.get(key);
      if (!get) throw new Error(`not a 3MF file (no model part named ${key})`);
      const root = parseXml(new TextDecoder().decode(get()));
      const read = readModel(root);
      m = { part: read.part, build: read.build, unit: attr(root, "unit"), required: attr(root, "requiredextensions") };
      cache.set(key, m);
    }
    return m;
  };
  const rootModel = load(rootName);
  // the extensions the file needs, by their prefixes: secure content can't be read, and the others are read in part
  const required = (rootModel.required ?? "").split(/\s+/).filter((x) => x !== "");
  if (required.includes("sc")) throw new Error("this 3MF file is secure content (encrypted parts), which isn't read");
  const unitName = (rootModel.unit ?? "millimeter").toLowerCase();
  const mm = UNIT_MM[unitName] ?? 1;
  const warnings: string[] = [];
  if (!(unitName in UNIT_MM)) warnings.push(`the file's unit ${rootModel.unit} is not one 3MF names, so its sizes are taken as millimetres`);

  const skipped: Record<string, number> = {};
  const count = (kind: string, n = 1): void => {
    if (n > 0) skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  // the textures the file's images make, one per image, and the faces it could not texture
  const textures: MeshTexture[] = [];
  const textureIndex = new Map<string, number>();
  const textureOf = (path: string): number => {
    const made = textureIndex.get(path);
    if (made !== undefined) return made;
    let index = -1;
    const bytes = files.get(path)?.();
    const mime = bytes ? imageMime(bytes) : null;
    if (!bytes) warnings.push(`texture image ${baseName(path)} is not in the package, so its faces are drawn plain`);
    else if (!mime) warnings.push(`texture image ${baseName(path)} is not a PNG or JPEG, so its faces are drawn plain`);
    else {
      textures.push({ name: baseName(path), image: bytes, mime, size: 1 });
      index = textures.length - 1;
    }
    textureIndex.set(path, index);
    return index;
  };
  let plainCorners = 0;
  let slicedDrawn = 0;
  let latticeBeams = 0;
  let latticeBalls = 0;
  let tiled = 0;
  let mixed = 0;
  const acc = new Map<string, { group: string | undefined; name: string; color: Rgba | null; texture: number | undefined; faces: number[][]; uvs: number[][] }>();

  // the build's items; without any, the objects that no other object places
  let items = rootModel.build;
  if (items.length === 0) {
    const placed = new Set<string>();
    for (const o of rootModel.part.objects.values()) for (const c of o.components) if (c.path === null) placed.add(c.objectId);
    items = [...rootModel.part.objects.keys()]
      .filter((id) => !placed.has(id))
      .map((id) => ({ objectId: id, matrix: matrixOf(null), path: null, label: null }));
  }
  const grouped = items.length > 1;

  /** Adds an object's triangles, placed by `m`, to the accumulated parts; its components recurse. */
  const emit = (partKey: string, part: ModelPart, id: string, m: number[], inherited: Rgba | null, group: string, depth: number, stack: string[]): void => {
    const key = `${partKey}#${id}`;
    const obj = part.objects.get(id);
    if (!obj || depth > MAX_DEPTH || stack.includes(key)) {
      count("component");
      return;
    }
    if (!PRINTED.has(obj.type)) {
      count(obj.type);
      return;
    }
    latticeBeams += obj.beams;
    latticeBalls += obj.balls;
    if (obj.sliced) {
      // a slice stack's own mesh is its low-resolution shape; the slices themselves are not read
      if (obj.tris.length === 0) count("slice stack");
      else slicedDrawn++;
    }
    const flip = det3(m) < 0;
    const own = colourOf(part, obj.pid, obj.pindex) ?? inherited;
    for (const t of obj.tris) {
      const [a, b, c] = t.v;
      if (!([a, b, c].every((v) => usable(obj, v)) && a !== b && b !== c && a !== c)) {
        count("bad face");
        continue;
      }
      const corners = [a, b, c].map((v) => apply(m, obj.xyz[3 * v], obj.xyz[3 * v + 1], obj.xyz[3 * v + 2]));
      // a texture group names an image and a tex2coord for each corner; a texture group is not a colour
      const tg = t.pid === null ? undefined : part.texGroups.get(t.pid);
      let texture: number | undefined;
      let uv: number[][] | undefined;
      if (tg) {
        const at = t.p.map((i) => tg.uvs[i]);
        const image = part.images.get(tg.texid);
        if (at.some((x) => x === undefined || !Number.isFinite(x[0]) || !Number.isFinite(x[1])) || image === undefined) {
          plainCorners++;
        } else {
          const index = textureOf(image);
          if (index >= 0) {
            texture = index;
            uv = at as number[][];
            // a coordinate past the image's edge is tiled, or clamped, by the file's tile style, which is not read
            if (uv.some((c) => c[0] < 0 || c[0] > 1 || c[1] < 0 || c[1] > 1)) tiled++;
          } else plainCorners++;
        }
      }
      const picked = resolveColour(part, t.pid, t.p[0]);
      if (picked.mixed) mixed++;
      const colour = texture !== undefined ? null : (picked.colour ?? own);
      // a mirrored placement turns the triangle inside out: its winding is put back, and its corners' coordinates with it
      const order = flip ? [0, 2, 1] : [0, 1, 2];
      const placed = order.map((i) => corners[i]);
      const name = obj.name ?? group;
      const colourKey = colour ? `${colour.r},${colour.g},${colour.b},${colour.a}` : "-";
      const k = `${group}\u0001${name}\u0001${texture ?? "-"}\u0001${colourKey}`;
      let entry = acc.get(k);
      if (!entry) acc.set(k, (entry = { group: grouped ? group : undefined, name, color: colour, texture, faces: [], uvs: [] }));
      entry.faces.push(placed.flat());
      if (texture !== undefined && uv) entry.uvs.push(order.flatMap((i) => uv[i]));
    }
    for (const comp of obj.components) {
      const next = comp.path === null ? partKey : normal(comp.path);
      emit(next, comp.path === null ? part : load(next).part, comp.objectId, mul(comp.matrix, m), own, group, depth + 1, [...stack, key]);
    }
  };

  for (const item of items) {
    const next = item.path === null ? rootName : normal(item.path);
    const part = load(next).part;
    const obj = part.objects.get(item.objectId);
    const group = item.label ?? obj?.name ?? `Object ${item.objectId}`;
    emit(next, part, item.objectId, item.matrix, null, group, 0, []);
  }
  if (latticeBeams || latticeBalls) warnings.push(`${latticeBeams.toLocaleString("en")} lattice ${latticeBeams === 1 ? "beam is" : "beams are"} drawn as six-sided struts with flat ends${latticeBalls ? `, and ${latticeBalls.toLocaleString("en")} ${latticeBalls === 1 ? "ball" : "balls"} as octahedra` : ""}`);
  if (acc.size === 0) throw new Error("no meshes in this 3MF file");
  if (mixed) warnings.push(`${mixed.toLocaleString("en")} ${mixed === 1 ? "triangle mixes" : "triangles mix"} colours, which a part can't show, so ${mixed === 1 ? "it is" : "they are"} drawn in the first`);
  if (tiled) warnings.push(`${tiled.toLocaleString("en")} ${tiled === 1 ? "triangle has" : "triangles have"} texture coordinates past the image's edge; the file's tile style is not read, so their tiling is not drawn`);
  if (slicedDrawn) warnings.push(`${slicedDrawn.toLocaleString("en")} ${slicedDrawn === 1 ? "object is" : "objects are"} built from slices: drawn from ${slicedDrawn === 1 ? "its" : "their"} own mesh, the slices are not read`);
  const partial: Record<string, string> = { b: "the beam lattice extension (its beams are drawn as struts; clipping and representation meshes are not read)", s: "the slice extension (a slice stack is drawn from its own mesh)", d: "the displacement extension (its maps are not applied)" };
  for (const prefix of required) if (partial[prefix]) warnings.push(`the file needs ${partial[prefix]}`);
  if (plainCorners) warnings.push(`${plainCorners.toLocaleString("en")} ${plainCorners === 1 ? "triangle's texture is" : "triangles' textures are"} not read, so drawn plain`);

  // an object split into several colours names its parts "name 1", "name 2"…
  const keyOf = (e: { group: string | undefined; name: string }): string => `${e.group ?? ""}\u0001${e.name}`;
  const perName = new Map<string, number>();
  for (const e of acc.values()) perName.set(keyOf(e), (perName.get(keyOf(e)) ?? 0) + 1);
  const numbered = new Map<string, number>();
  const parts: MeshPart[] = [...acc.values()].map((e) => {
    const k = keyOf(e);
    let name = e.name;
    if ((perName.get(k) ?? 0) > 1) {
      const n = (numbered.get(k) ?? 0) + 1;
      numbered.set(k, n);
      name = `${e.name} ${n}`;
    }
    const out: MeshPart = { name, faces: e.faces };
    if (e.group !== undefined) out.group = e.group;
    if (e.texture !== undefined) {
      out.texture = e.texture;
      out.uvs = e.uvs;
    } else if (e.color) {
      out.color = { r: e.color.r / 255, g: e.color.g / 255, b: e.color.b / 255 };
      if (e.color.a < 255) out.opacity = e.color.a / 255;
    }
    return out;
  });
  return {
    parts,
    skipped,
    frame: { mm, yUp: false },
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
