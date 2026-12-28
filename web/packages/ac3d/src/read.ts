// The AC3D reader (.ac, and the .acc variant): the text scene format of Andy Woodhouse's AC3D modeller, version b (AC3Db).
// Read from the AC3D file format page (inivis.com/ac3d, "AC3D file format"); no code is taken from another reader.
//
// A file is a line-based text: "AC3Db", then MATERIAL lines (rgb, amb, emis, spec, shi, trans), then a tree of OBJECT
// sections. Each object has keywords (name, loc, rot, texture, texrep, numvert with its vertex lines, numsurf with its
// SURF sections, each with mat and refs lines of vertex index, u and v) and ends with `kids N`, the N objects under it.
// Object types: world and group hold no faces of their own; poly holds the faces; light is counted in `skipped`.
// Lines (SURF type 1 and 2) are counted in `skipped` too. Keywords this reader does not use (subdiv, crease, data
// blocks) are read past; a data block's text is assumed to be on one line.
//
// Transforms: each object's loc and rot place it in its parent (world = parent * (rot, loc)), down the tree. The rot's nine
// numbers are read row by row (rows = the rotation matrix's rows, so a point p becomes R*p + loc). That reading is the
// one the page's wording implies; no sample has a rot that proves it, so docs/formats/ac.md leaves it open.
//
// Faces: each polygon surface is triangulated (fan when convex, earcut when not). A part is one object's surfaces with the
// same material and texture. Colour comes from the material's rgb; opacity is 1 - trans when trans is above 0. A
// texture is found by its base name in `files`; its uv is the refs u, v times the object's texrep.
//
// AC3D is y up. It has no units, so `frame` is left unset: the program reading it takes its default for a file that does not say.
// The points are not turned or mirrored.

import { baseKey, cloudStride, decodeText, triangulate, type MeshCloud, type MeshLine, type MeshModel, type MeshPart, type MeshPartDraft, type MeshTexture, type Point3 as Pt, flatPart } from "@rodeo.build/format";
import { pictureOf } from "@rodeo.build/codecs";

type Vec = [number, number, number];
type Mat = [number, number, number, number, number, number, number, number, number];
/** a transform from an object's own space to the world: world = m * p + t */
interface Xf {
  m: Mat;
  t: Vec;
}

const IDENT: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** parent * child: (Mp, tp) after (Mc, tc) */
function compose(parent: Xf, child: Xf): Xf {
  const pm = parent.m;
  const cm = child.m;
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0] as unknown as Mat;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) m[r * 3 + c] = pm[r * 3]! * cm[c]! + pm[r * 3 + 1]! * cm[3 + c]! + pm[r * 3 + 2]! * cm[6 + c]!;
  const t: Vec = [0, 0, 0];
  for (let r = 0; r < 3; r++) t[r] = pm[r * 3]! * child.t[0] + pm[r * 3 + 1]! * child.t[1] + pm[r * 3 + 2]! * child.t[2] + parent.t[r]!;
  return { m, t };
}

function apply(x: Xf, p: Pt): Vec {
  const m = x.m;
  return [
    m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + x.t[0],
    m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + x.t[1],
    m[6] * p[0] + m[7] * p[1] + m[8] * p[2] + x.t[2],
  ];
}

interface Material {
  rgb: [number, number, number];
  trans: number;
}

interface Surf {
  flags: number;
  mat: number;
  refs: { v: number; u: number; w: number }[];
}

interface Obj {
  type: string;
  name: string;
  loc: Vec;
  rot: Mat;
  texture?: string;
  texrep: [number, number];
  verts: Vec[];
  surfs: Surf[];
  kids: Obj[];
}

/** a line split into tokens, a quoted string kept whole without its quotes */
function tokens(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) out.push(m[1] !== undefined ? m[1] : (m[2] ?? ""));
  return out;
}

class Lines {
  i = 0;
  constructor(readonly lines: string[]) {}
  next(): string[] | null {
    while (this.i < this.lines.length) {
      const t = tokens(this.lines[this.i++] ?? "");
      if (t.length) return t;
    }
    return null;
  }
}

function nums(t: string[], from: number, count: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const v = Number(t[from + k]);
    if (!Number.isFinite(v)) throw new Error(`"${t.join(" ")}" should have ${count} numbers`);
    out.push(v);
  }
  return out;
}

function parseObject(L: Lines, typeTokens: string[], skipped: Record<string, number>): Obj {
  const obj: Obj = { type: typeTokens[1] ?? "", name: "", loc: [0, 0, 0], rot: [...IDENT] as Mat, texrep: [1, 1], verts: [], surfs: [], kids: [] };
  for (;;) {
    const t = L.next();
    if (!t) throw new Error(`the ${obj.type} object is cut short before its kids line`);
    const k = t[0];
    if (k === "OBJECT") {
      // a kid began without a kids line: the object ended early; hand the line back
      L.i--;
      throw new Error(`an object has no kids line before the next OBJECT`);
    }
    switch (k) {
      case "name":
        obj.name = t[1] ?? "";
        break;
      case "loc":
        obj.loc = nums(t, 1, 3) as Vec;
        break;
      case "rot":
        obj.rot = nums(t, 1, 9) as Mat;
        break;
      case "texture":
        obj.texture = t[1] ?? "";
        break;
      case "texrep":
        obj.texrep = nums(t, 1, 2) as [number, number];
        break;
      case "data": {
        L.next(); // the data block, one line
        break;
      }
      case "numvert": {
        const n = nums(t, 1, 1)[0]!;
        for (let v = 0; v < n; v++) {
          const row = L.next();
          if (!row) throw new Error("a numvert list is cut short");
          obj.verts.push(nums(row, 0, 3) as Vec);
        }
        break;
      }
      case "numsurf": {
        const n = nums(t, 1, 1)[0]!;
        for (let s = 0; s < n; s++) {
          const st = L.next();
          if (!st || st[0] !== "SURF") throw new Error("a numsurf count does not match its SURF sections");
          const surf: Surf = { flags: Number(st[1]), mat: 0, refs: [] };
          if (!Number.isFinite(surf.flags)) throw new Error(`SURF flags "${st[1]}" are not a number`);
          for (;;) {
            const r = L.next();
            if (!r) throw new Error("a SURF section is cut short");
            if (r[0] === "mat") {
              surf.mat = nums(r, 1, 1)[0]!;
            } else if (r[0] === "refs") {
              const rn = nums(r, 1, 1)[0]!;
              for (let q = 0; q < rn; q++) {
                const rr = L.next();
                if (!rr) throw new Error("a refs list is cut short");
                const [v, u, w] = nums(rr, 0, 3);
                surf.refs.push({ v: v!, u: u!, w: w! });
              }
              break;
            } else {
              L.i--;
              break;
            }
          }
          obj.surfs.push(surf);
        }
        break;
      }
      case "kids": {
        const n = nums(t, 1, 1)[0]!;
        for (let c = 0; c < n; c++) {
          const ct = L.next();
          if (!ct || ct[0] !== "OBJECT") throw new Error("a kids count does not match its OBJECT sections");
          obj.kids.push(parseObject(L, ct, skipped));
        }
        return obj;
      }
      default:
        // url, subdiv, crease and other keywords this reader does not use
        break;
    }
  }
}

/** SURF type 1 (closed line) and 2 (line) are lines; the rest are polygons. The .acc sample writes 0x14 for polygons, so
 *  the bits above 0x3 in the type nibble are not part of the type and are read as polygon. */
function surfaceKind(flags: number): "polygon" | "line" {
  const t = flags & 0x3;
  return t === 1 || t === 2 ? "line" : "polygon";
}

export function readAc3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  const text = decodeText(bytes);
  const L = new Lines(text.split(/\r\n|\r|\n/));
  const head = L.next();
  if (!head || !/^AC3D/.test(head[0] ?? "")) throw new Error(`not an AC3D file: it starts "${head?.[0] ?? ""}"`);
  const version = (head[0] ?? "").slice(4, 5);
  if (version !== "b") throw new Error(`AC3D version "${version}" is not read: only AC3Db`);

  const materials: Material[] = [];
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const roots: Obj[] = [];
  // read the MATERIAL lines, then the OBJECT trees
  for (;;) {
    const save = L.i;
    const t = L.next();
    if (!t) break;
    if (t[0] === "MATERIAL") {
      const i = t.indexOf("rgb");
      const j = t.indexOf("trans");
      const r = i >= 0 ? nums(t, i + 1, 3) : [1, 1, 1];
      materials.push({ rgb: [r[0]!, r[1]!, r[2]!], trans: j >= 0 ? Number(t[j + 1]) || 0 : 0 });
    } else if (t[0] === "OBJECT") {
      roots.push(parseObject(L, t, skipped));
    } else {
      L.i = save + 1;
    }
  }

  // walk the tree, collecting one part per object, material and texture
  const parts: MeshPart[] = [];
  const textures: MeshTexture[] = [];
  const textureIndex = new Map<string, number>();
  const loadTexture = (path: string): number | undefined => {
    // AC3D's own "no texture" name is not a file
    if (path === "empty_texture_no_mapping") return undefined;
    const hit = textureIndex.get(path);
    if (hit !== undefined) return hit < 0 ? undefined : hit;
    const base = baseKey(path);
    let found: Uint8Array | undefined;
    for (const [k, v] of files ?? []) if (baseKey(k) === base) found = v;
    if (!found) {
      warnings.push(`texture "${path}" is not among the picked files`);
      textureIndex.set(path, -1);
      return undefined;
    }
    const pic = pictureOf(found, path);
    if (!pic) {
      warnings.push(`texture "${path}" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA`);
      textureIndex.set(path, -1);
      return undefined;
    }
    const leaf = path.split(/[\\/]/).pop() ?? path;
    const dot = leaf.lastIndexOf(".");
    textures.push({ name: dot > 0 ? leaf.slice(0, dot) : leaf, image: pic.image, mime: pic.mime, size: 1 });
    textureIndex.set(path, textures.length - 1);
    return textures.length - 1;
  };

  // the lines (AC3D's closed and open line surfaces) and, for a file of vertices alone, its points
  const lines: MeshLine[] = [];
  const points: number[] = [];
  let anySurface = false;
  const walk = (o: Obj, parent: Xf) => {
    const xf = compose(parent, { m: o.rot, t: o.loc });
    if (o.type === "light") skipped.light = (skipped.light ?? 0) + 1;
    if (o.type === "poly") {
      const buckets = new Map<string, { part: MeshPartDraft; mat: number; texture?: number }>();
      if (o.surfs.length === 0) for (const v of o.verts) points.push(...apply(xf, v as Pt));
      for (const s of o.surfs) {
        anySurface = true;
        if (surfaceKind(s.flags) === "line") {
          if (s.refs.length < 2) {
            skipped.line = (skipped.line ?? 0) + 1;
            continue;
          }
          const pts = s.refs.map((r) => {
            const v = o.verts[r.v];
            if (!v) throw new Error(`object "${o.name}" refers to vertex ${r.v}, but has ${o.verts.length}`);
            return apply(xf, v as Pt);
          });
          // flags & 3: 1 a closed line, 2 an open one
          lines.push({ points: pts.flatMap((p) => [p[0], p[1], p[2]]), closed: (s.flags & 3) === 1 });
          continue;
        }
        if (s.refs.length < 3) {
          skipped.face = (skipped.face ?? 0) + 1;
          continue;
        }
        const texture = o.texture ? loadTexture(o.texture) : undefined;
        const key = `${s.mat}|${texture ?? ""}`;
        let b = buckets.get(key);
        if (!b) {
          const mat = materials[s.mat];
          const part: MeshPartDraft = { name: o.name || name, faces: [] };
          if (mat) part.color = { r: mat.rgb[0], g: mat.rgb[1], b: mat.rgb[2] };
          if (mat && mat.trans > 0) part.opacity = 1 - mat.trans;
          if (texture !== undefined) {
            part.texture = texture;
            part.uvs = [];
          }
          b = { part, mat: s.mat, ...(texture !== undefined ? { texture } : {}) };
          buckets.set(key, b);
        }
        const pts = s.refs.map((r) => {
          const v = o.verts[r.v];
          if (!v) throw new Error(`object "${o.name}" refers to vertex ${r.v}, but has ${o.verts.length}`);
          return apply(xf, v as Pt);
        });
        const tris = triangulate(pts);
        for (const [a, c, d] of tris) {
          b.part.faces.push([...pts[a]!, ...pts[c]!, ...pts[d]!]);
          if (b.part.uvs) {
            const uv = (i: number): number[] => {
              const r = s.refs[i]!;
              return [r.u * o.texrep[0], r.w * o.texrep[1]];
            };
            b.part.uvs.push([...uv(a), ...uv(c), ...uv(d)]);
          }
        }
      }
      for (const b of buckets.values()) if (b.part.faces.length) parts.push(flatPart(b.part));
    }
    for (const k of o.kids) walk(k, xf);
  };
  const identity: Xf = { m: [...IDENT] as Mat, t: [0, 0, 0] };
  for (const r of roots) walk(r, identity);

  // a file of vertices alone (no surfaces at all): a point cloud, as an OBJ or PLY of vertices alone is
  const clouds: MeshCloud[] = [];
  if (!anySurface && points.length) {
    const nv = points.length / 3;
    const stride = cloudStride(nv);
    if (stride > 1) warnings.push(`kept 1 in ${stride} of the ${nv.toLocaleString("en")} points`);
    const kept = Math.ceil(nv / stride);
    const xyz = new Float64Array(kept * 3);
    for (let k = 0; k < kept; k++) for (let a = 0; a < 3; a++) xyz[3 * k + a] = points[3 * k * stride + a]!;
    clouds.push({ tag: "Points", xyz });
  }
  if (parts.length === 0 && lines.length === 0 && clouds.length === 0) throw new Error("the AC3D file has no polygon faces to draw");
  if (lines.length || clouds.length) {
    // lines and clouds have no place in the flat parts: the file's model is a tree, its faces on its top
    const top = { parts: [], groups: [], instances: [], ...(lines.length ? { lines } : {}), ...(clouds.length ? { clouds } : {}) };
    return {
      parts: [],
      skipped,
      tree: { symbols: [], top: { ...top, parts } },
      ...(textures.length ? { textures } : {}),
      ...(warnings.length ? { warnings } : {}),
    } as MeshModel;
  }
  return {
    parts,
    skipped,
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
