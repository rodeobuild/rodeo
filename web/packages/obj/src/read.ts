// Wavefront OBJ, the reading side (no DOM): faces, lines and points with their materials (.mtl), colours (per
// vertex too), textures and texture coordinates, free-form curves and surfaces (curves.ts, surfaces.ts), from the
// text or from a zip of the .obj, its .mtl and pictures. OBJ keeps no units; its points come in as the file gives them.

import { pictureOf, unzip } from "@rodeo.build/codecs";
import { baseKey, cloudStride, decodeText as objText, type MeshCloud, type MeshModel, type MeshPart, type MeshTexture, type MeshTreeNode, flatPart } from "@rodeo.build/format";
import { evalObjCurve, type ObjCurve } from "./curves.ts";
import { evalObjSurface, evalObjSurfaceCut, surfaceTriangles, type ObjSurface, type ObjTrimCurve, type ObjTrimGroup, type ObjTrimPiece } from "./surfaces.ts";


/** One material a `.mtl` file names: its colour, its opacity and the image it maps, where it gives them. */
interface ObjMaterial {
  color?: { r: number; g: number; b: number };
  /** 0..1; the `d` line's value, else 1 minus the `Tr` line's (`d` wins when a material has both) */
  opacity?: number;
  /** the `map_Kd` image: the file's name as written (its base name is what it is found by), with its `-s` and `-o` */
  map?: { file: string; scale: number[]; offset: number[] };
}

/** One group's faces of one material and one texture (-1 for none): the part they make. */
interface ObjBucket {
  group: string;
  material: string;
  texture: number;
  /** the first corner's vertex colour, as the file wrote it (0..1, or 0..255 when the file is) */
  rawColor?: { r: number; g: number; b: number };
  faces: number[][];
  uvs?: number[][];
}

/** The parts and what was read of an OBJ file: how many materials its library gave. */
export interface ObjRead {
  file: MeshModel;
  materials: number;
}

/** Whether a word is a plain number (what a statement's numbers are, not a name or an option). */
function isNumber(w: string): boolean {
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(w);
}

/** The index a statement's number names among `count` items read so far: 1-based, or back from the latest when negative; -1 when it names none. */
function indexOf(text: string, count: number): number {
  if (!/^[+-]?\d+$/.test(text)) return -1;
  const i = Number(text);
  const at = i > 0 ? i - 1 : i < 0 ? count + i : -1;
  return at >= 0 && at < count ? at : -1;
}

/** The options a `map_Kd` line takes that this reader knows, each with how many words it takes after it. */
const MAP_OPTIONS: Readonly<Record<string, number>> = { "-blendu": 1, "-blendv": 1, "-cc": 1, "-clamp": 1, "-bm": 1, "-imfchan": 1, "-type": 1, "-texres": 1, "-boost": 1, "-mm": 2 };

/** A `map_Kd` line after its keyword: its options read past (`-s`, `-o` and `-t` keep up to three numbers each) and the rest, the file's name, which may have spaces. */
function readMap(raw: string): ObjMaterial["map"] {
  let s = raw.trim();
  const peek = (): string => /^\S+/.exec(s)?.[0] ?? "";
  const take = (): string => {
    const w = peek();
    s = s.slice(w.length).trimStart();
    return w;
  };
  let scale: number[] = [];
  let offset: number[] = [];
  while (s.startsWith("-")) {
    const opt = take();
    if (opt === "-s" || opt === "-o" || opt === "-t") {
      const nums: number[] = [];
      while (nums.length < 3 && isNumber(peek())) nums.push(Number(take()));
      if (opt === "-s") scale = nums;
      else if (opt === "-o") offset = nums;
    } else if (opt in MAP_OPTIONS) {
      for (let n = MAP_OPTIONS[opt]; n > 0; n--) take();
    } else if (peek() !== "" && !peek().startsWith("-") && !peek().includes(".")) {
      // an option this reader does not know (some tools write -colorspace sRGB) takes one word, which a file name (with its extension) does not
      take();
    }
  }
  return s ? { file: s, scale, offset } : undefined;
}

/**
 * A face's texture coordinates moved by its map's `-s` (scale) and `-o` (offset): u' = s * u + o, the placement
 * Blender's importer makes (it puts -s in the mapping node's Scale and -o in its Location).
 */
function placeUvs(uv: number[], map: ObjMaterial["map"]): void {
  if (!map) return;
  const sx = map.scale[0] ?? 1;
  const sy = map.scale[1] ?? 1;
  const ox = map.offset[0] ?? 0;
  const oy = map.offset[1] ?? 0;
  if (sx === 1 && sy === 1 && ox === 0 && oy === 0) return;
  for (let i = 0; i + 1 < uv.length; i += 2) {
    uv[i] = sx * uv[i] + ox;
    uv[i + 1] = sy * uv[i + 1] + oy;
  }
}

/**
 * The kind a material line's keyword is counted as in `skipped` when it changes how the material looks and
 * Rodeo's parts have no field for it: a map other than map_Kd (any `map_` line, and the bump, displacement,
 * decal and reflection maps), an emissive colour that isn't black, and the PBR keys. The classic shading
 * constants every exporter writes (Ka, Ks, Ns, Ni, illum, Tf) are not read and not counted.
 */
const UNREAD_MTL: Readonly<Record<string, string>> = {
  Pr: "physically based setting",
  Pm: "physically based setting",
  Ps: "physically based setting",
  Pc: "physically based setting",
  Pcr: "physically based setting",
  aniso: "physically based setting",
  anisor: "physically based setting",
  norm: "other material map",
  bump: "other material map",
  Bump: "other material map",
  disp: "other material map",
  decal: "other material map",
  refl: "other material map",
};

/** The kind of a material line Rodeo counts (see UNREAD_MTL), or null for one it reads, ignores or does not know. */
function unreadKind(head: string, words: readonly string[]): string | null {
  if (head.startsWith("map_") && head !== "map_Kd") return "other material map";
  if (head === "Ke") return words.slice(0, 3).some((w) => Number(w) > 0) ? "emissive colour" : null;
  // an own key only: a line headed `constructor` or `__proto__` is not one of the table's (Object.prototype has them)
  return Object.hasOwn(UNREAD_MTL, head) ? UNREAD_MTL[head] : null;
}

/**
 * A `.mtl` file's materials into `into`: `Kd` colour, `d` or `Tr` opacity, `map_Kd` image. What a material
 * sets that changes its look and a part has no field for (other maps, emission, the PBR keys) is counted
 * with `skip`, once per material for each kind, and not read.
 */
function readMtl(text: string, into: Map<string, ObjMaterial>, skip: (kind: string) => void): void {
  let mat: ObjMaterial | undefined;
  let hasD = false;
  // the kinds this material has had counted
  const counted = new Set<string>();
  for (const raw of text.split(/\r?\n|\r/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const space = line.search(/\s/);
    const head = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space).trim();
    const words = rest.split(/\s+/).filter((w) => w !== "");
    if (head === "newmtl") {
      mat = {};
      hasD = false;
      counted.clear();
      into.set(rest, mat);
      continue;
    }
    if (!mat) continue;
    const kind = unreadKind(head, words);
    if (kind && !counted.has(kind)) {
      counted.add(kind);
      skip(kind);
    }
    if (head === "Kd") {
      const c = words.slice(0, 3).map(Number);
      if (c.length === 3 && c.every(Number.isFinite)) mat.color = { r: clamp01(c[0]), g: clamp01(c[1]), b: clamp01(c[2]) };
    } else if (head === "d" || head === "Tr") {
      // the value is the last number on the line: `d -halo 0.5` gives 0.5
      const nums = words.filter(isNumber);
      if (nums.length === 0) continue;
      const v = Number(nums[nums.length - 1]);
      if (head === "d") {
        mat.opacity = clamp01(v);
        hasD = true;
      } else if (!hasD) mat.opacity = clamp01(1 - v);
    } else if (head === "map_Kd") mat.map = readMap(rest);
  }
}

/** The names an `mtllib` line gives: separated by spaces, a space inside a name written as `\ `. */
function libraryNames(rest: string): string[] {
  return rest
    .replace(/\\ /g, "\u0000")
    .split(/\s+/)
    .filter((n) => n !== "")
    .map((n) => n.replace(/\u0000/g, " "));
}

/**
 * OBJ text read into parts: a part for each group (`o` or `g`) and material (`usemtl`) of faces, and a
 * tree when the file has lines or points. `files` are the other files the file came with (its `.mtl`
 * libraries and the images they name), found by base name without case; `objName` is the .obj's own
 * name, whose `.mtl` is read when the file names no library.
 */
export function parseObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): MeshModel {
  return readObj(text, files, objName).file;
}

/** parseObj, also giving how many materials the `.mtl` libraries held. */
export function readObj(text: string, files?: ReadonlyMap<string, Uint8Array>, objName?: string): ObjRead {
  const warnings: string[] = [];
  const skipped: Record<string, number> = {};
  const skip = (kind: string): void => {
    skipped[kind] = (skipped[kind] ?? 0) + 1;
  };
  const byBase = new Map<string, Uint8Array>();
  for (const [path, bytes] of files ?? []) byBase.set(baseKey(path), bytes);

  // a backslash at a line's end joins it to the next; a `#` takes the rest of its line as a comment
  const statements = text
    .replace(/\\\r?\n/g, " ")
    .split(/\r?\n|\r/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter((l) => l !== "");
  const split = (s: string): { head: string; rest: string; words: string[] } => {
    const space = s.search(/\s/);
    const head = space < 0 ? s : s.slice(0, space);
    const rest = space < 0 ? "" : s.slice(space).trim();
    return { head, rest, words: rest === "" ? [] : rest.split(/\s+/) };
  };

  // the material libraries first, so every usemtl finds its materials whichever line comes first
  const materials = new Map<string, ObjMaterial>();
  const libraries: string[] = [];
  for (const s of statements) {
    const { head, rest } = split(s);
    // a push per name, not a spread: a spread of more names than the engine takes arguments would throw
    if (head === "mtllib") for (const n of libraryNames(rest)) libraries.push(n);
  }
  const readLibrary = (name: string): boolean => {
    const bytes = byBase.get(baseKey(name));
    if (!bytes) return false;
    readMtl(objText(bytes), materials, skip);
    return true;
  };
  for (const lib of libraries) {
    if (!readLibrary(lib)) warnings.push(`material library ${lib} is not with the OBJ, so its materials are not read`);
  }
  // with no mtllib line, the .mtl with the .obj's own name is its library
  if (libraries.length === 0 && objName) readLibrary(`${objName}.mtl`);

  const verts: number[] = [];
  const rawColors: ({ r: number; g: number; b: number } | undefined)[] = [];
  const uvs: number[] = [];
  // the parameter-space vertices (vp u v) of the free-form statements, and the curv2 curves by their number (1 from the first)
  const vps: [number, number][] = [];
  const curv2s: (ObjTrimCurve | undefined)[] = [];
  let curv2Count = 0;
  let normals = 0;
  let group = "";
  let material = "";
  const buckets = new Map<string, ObjBucket>();
  const lines: { points: number[]; closed: boolean }[] = [];
  const points: { at: number[] }[] = [];
  const textures: MeshTexture[] = [];
  // each material's texture index, -1 for none, made the first time a face of it asks
  const textureOf = new Map<string, number>();
  const warned = new Set<string>();
  const warnOnce = (key: string, text: string): void => {
    if (!warned.has(key)) {
      warned.add(key);
      warnings.push(text);
    }
  };
  const textureFor = (name: string): number => {
    const made = textureOf.get(name);
    if (made !== undefined) return made;
    let index = -1;
    const mat = materials.get(name);
    if (!mat) warnOnce(`no-mat:${name}`, `material ${name} is not in a material library, so it is drawn in the default colour`);
    else if (mat.map) {
      const bytes = byBase.get(baseKey(mat.map.file));
      const pic = bytes ? pictureOf(bytes, mat.map.file) : null;
      if (!bytes) warnOnce(`no-img:${name}`, `texture image ${mat.map.file} is not with the OBJ, so ${name} is drawn plain`);
      else if (!pic) warnOnce(`bad-img:${name}`, `texture image ${mat.map.file} is not a PNG, JPEG, GIF, WebP, BMP or TGA, so ${name} is drawn plain`);
      else {
        textures.push({ name, image: pic.image, mime: pic.mime, size: 1 });
        index = textures.length - 1;
      }
    }
    textureOf.set(name, index);
    return index;
  };

  let plainNoUv = 0;
  let badNormalRefs = 0;
  let badNormalLines = 0;
  let badUvRefs = 0;
  // the free-form block being read: its cstype, deg and parm u and v, the curv, curv2 and surf statements waiting for
  // its end, and its trim and hole loops (each a list of curv2 pieces, by curve number, resolved at end). A body's
  // statements are read until its end; the curves and surfaces in it take its trims
  type RawPiece = { u0: number; u1: number; num: number };
  type RawGroup = { outer: RawPiece[] | null; holes: RawPiece[][] };
  let basis = "";
  let degree = 0;
  let degreeV = 0;
  let knots: number[] = [];
  let knotsV: number[] = [];
  let curves: ObjCurve[] = [];
  let curv2Pending: { num: number; refs: number[] }[] = [];
  let surfaces: { surf: ObjSurface; group: string; material: string; rawColor?: { r: number; g: number; b: number } }[] = [];
  let groups: RawGroup[] = [];
  let untrimmedDrawn = 0;
  // a curv2 number in a trim or hole statement: positive from 1, negative counting back from the last curv2 read so far;
  // NaN when it names none of the curves read so far
  const curv2Ref = (text: string): number => {
    if (!/^[+-]?\d+$/.test(text)) return NaN;
    const d = Number(text);
    const at = d > 0 ? d : d < 0 ? curv2Count + d + 1 : NaN;
    return at >= 1 && at <= curv2Count ? at : NaN;
  };
  const endBlock = (): void => {
    for (const c of curves) {
      const pts = evalObjCurve(basis, degree, knots, c, verts);
      if (pts) lines.push({ points: pts, closed: false });
      else skip("curve or surface");
    }
    // the curv2 curves of this body: their control vertices are vp points, and their knots are this body's parm u
    for (const c of curv2Pending) {
      curv2s[c.num - 1] = { basis, deg: degree, knots: [...knots], ctrl: c.refs.every((i) => i >= 0) ? c.refs.map((i): [number, number] => [vps[i][0], vps[i][1]]) : null };
    }
    const pieceOf = (r: RawPiece): ObjTrimPiece => ({ u0: r.u0, u1: r.u1, curve: Number.isFinite(r.num) ? curv2s[r.num - 1] : undefined });
    const trims: ObjTrimGroup[] = groups.map((g) => ({ outer: g.outer ? g.outer.map(pieceOf) : null, holes: g.holes.map((h) => h.map(pieceOf)) }));
    // a surface is drawn as its grid of triangles, in the group and material it was named under; with trims it is cut
    // to them, and drawn whole (counted) when a loop cannot be read
    for (const s of surfaces) {
      const grid = evalObjSurface(basis, degree, degreeV, knots, knotsV, s.surf, verts);
      if (!grid) {
        skip("curve or surface");
        continue;
      }
      const cut = trims.length ? evalObjSurfaceCut(basis, degree, degreeV, knots, knotsV, s.surf, verts, trims) : null;
      if (trims.length && !cut) untrimmedDrawn++;
      const key = `${s.group}\u0001${s.material}\u0001-1`;
      let b = buckets.get(key);
      if (!b) {
        b = { group: s.group, material: s.material, texture: -1, rawColor: s.rawColor, faces: [] };
        buckets.set(key, b);
      }
      for (const t of cut ?? surfaceTriangles(grid)) b.faces.push(t);
    }
    curves = [];
    curv2Pending = [];
    surfaces = [];
    groups = [];
    // cstype and deg are state-setting statements: they stay in effect for the next curve or surface (the Wavefront
    // description says so), while parm and trim belong to the body that gave them
    knots = [];
    knotsV = [];
  };
  for (const s of statements) {
    const { head, rest, words } = split(s);
    if (head === "v") {
      // Number(undefined) is NaN: a v line with fewer numbers gives NaN in its missing places, never undefined
      const [x, y, z, r, g, b] = [0, 1, 2, 3, 4, 5].map((i) => Number(words[i]));
      verts.push(x, y, z);
      rawColors.push(words.length >= 6 && [r, g, b].every(Number.isFinite) ? { r, g, b } : undefined);
    } else if (head === "vt") {
      const [u, v] = [Number(words[0]), Number(words[1])];
      uvs.push(u, words.length >= 2 ? v : 0);
    } else if (head === "vn") {
      normals++;
      if (words.length < 3 || !words.slice(0, 3).map(Number).every(Number.isFinite)) badNormalLines++;
    } else if (head === "o" || head === "g") {
      group = rest;
    } else if (head === "usemtl") {
      material = rest;
      if (!materials.has(rest)) warnOnce(`no-mat:${rest}`, `material ${rest} is not in a material library, so it is drawn in the default colour`);
    } else if (head === "f") {
      const nv = verts.length / 3;
      const nt = uvs.length / 2;
      const nn = normals;
      const corners: number[] = [];
      const uv: number[] = [];
      let first = -1;
      let ok = true;
      let hasUv = true;
      let badUv = 0;
      let badNormal = 0;
      for (const w of words) {
        const [v, t, n] = w.split("/");
        const at = indexOf(v, nv);
        if (at < 0) {
          ok = false;
          break;
        }
        if (first < 0) first = at;
        corners.push(verts[3 * at], verts[3 * at + 1], verts[3 * at + 2]);
        // a texture or normal reference that names nothing is said, and its face drawn without it
        const ti = t ? indexOf(t, nt) : -1;
        if (ti >= 0 && Number.isFinite(uvs[2 * ti]) && Number.isFinite(uvs[2 * ti + 1])) uv.push(uvs[2 * ti], uvs[2 * ti + 1]);
        else {
          hasUv = false;
          if (t) badUv++;
        }
        if (n && indexOf(n, nn) < 0) badNormal++;
      }
      if (!ok || corners.length < 9 || !corners.every(Number.isFinite)) {
        skip("bad face");
        continue;
      }
      badUvRefs += badUv;
      badNormalRefs += badNormal;
      const texAvail = material ? textureFor(material) : -1;
      const tex = hasUv ? texAvail : -1;
      if (tex >= 0) placeUvs(uv, materials.get(material)?.map);
      if (texAvail >= 0 && !hasUv) plainNoUv++;
      const key = `${group}\u0001${material}\u0001${tex}`;
      let b = buckets.get(key);
      if (!b) {
        b = { group, material, texture: tex, rawColor: rawColors[first], faces: [], ...(tex >= 0 ? { uvs: [] } : {}) };
        buckets.set(key, b);
      }
      b.faces.push(corners);
      if (b.uvs) b.uvs.push(uv);
    } else if (head === "l") {
      const nv = verts.length / 3;
      const at = words.map((w) => indexOf(w.split("/")[0], nv));
      if (at.length < 2 || at.some((i) => i < 0)) skip("bad line");
      else lines.push({ points: at.flatMap((i) => [verts[3 * i], verts[3 * i + 1], verts[3 * i + 2]]), closed: false });
    } else if (head === "p") {
      const nv = verts.length / 3;
      for (const w of words) {
        const at = indexOf(w.split("/")[0], nv);
        if (at < 0) skip("bad point");
        else points.push({ at: [verts[3 * at], verts[3 * at + 1], verts[3 * at + 2]] });
      }
    } else if (head === "cstype") {
      endBlock();
      basis = rest;
    } else if (head === "deg") {
      degree = Number(words[0]);
      degreeV = Number(words[1]);
    } else if (head === "parm") {
      if (words[0] === "u") knots = words.slice(1).map(Number);
      else if (words[0] === "v") knotsV = words.slice(1).map(Number);
    } else if (head === "vp") {
      // u, then v (0 for a curve's one-dimensional vp); a third value (a weight) is read past, as the curves here are not rational
      const [u, v] = [Number(words[0]), Number(words[1])];
      vps.push([u, words.length >= 2 ? v : 0]);
    } else if (head === "curv2") {
      // the next number, from 1 in file order; its vp references are read against the vp count so far
      const nvp = vps.length;
      curv2Count++;
      curv2Pending.push({ num: curv2Count, refs: words.map((w) => indexOf(w.split("/")[0], nvp)) });
    } else if (head === "curv") {
      const nv = verts.length / 3;
      curves.push({ u0: Number(words[0]), u1: Number(words[1]), refs: words.slice(2).map((w) => indexOf(w.split("/")[0], nv)) });
    } else if (head === "surf") {
      // s0 s1 t0 t1, then the control vertices (u varies fastest); a surface's colour is its first vertex's
      const nv = verts.length / 3;
      const refs = words.slice(4).map((w) => indexOf(w.split("/")[0], nv));
      const [s0, s1, t0, t1] = words.slice(0, 4).map(Number);
      surfaces.push({ surf: { s0, s1, t0, t1, refs }, group, material, rawColor: refs.length ? rawColors[refs[0]] : undefined });
    } else if (head === "trim" || head === "hole") {
      // u0 u1 curv2d, repeated: the pieces of one loop, in order; a count that is not a multiple of three is a loop
      // that cannot be read
      const loop: RawPiece[] = [];
      for (let k = 0; k + 2 < words.length; k += 3) loop.push({ u0: Number(words[k]), u1: Number(words[k + 1]), num: curv2Ref(words[k + 2]) });
      if (words.length === 0 || words.length % 3 !== 0) loop.push({ u0: NaN, u1: NaN, num: NaN });
      if (head === "trim") groups.push({ outer: loop, holes: [] });
      else if (groups.length) groups[groups.length - 1].holes.push(loop);
      // a hole with no trim before it in its body: the outer loop is the surface's parameter range
      else groups.push({ outer: null, holes: [loop] });
    } else if (head === "end") endBlock();
  }
  endBlock();
  if (untrimmedDrawn) warnings.push(`${untrimmedDrawn.toLocaleString("en")} trimmed ${untrimmedDrawn === 1 ? "surface is" : "surfaces are"} drawn untrimmed (a trim or hole loop could not be read: a curv2 it names is missing, or its curve, knots or vertices do not fit)`);
  if (badUvRefs) warnings.push(`${badUvRefs.toLocaleString("en")} texture coordinate ${badUvRefs === 1 ? "reference names" : "references name"} nothing, so ${badUvRefs === 1 ? "its face is" : "those faces are"} drawn plain`);
  if (plainNoUv) warnings.push(`${plainNoUv.toLocaleString("en")} ${plainNoUv === 1 ? "face of a textured material has" : "faces of textured materials have"} no texture coordinates, so drawn plain`);
  if (badNormalRefs || badNormalLines) warnings.push(`normals read and not used: ${badNormalLines.toLocaleString("en")} bad normal ${badNormalLines === 1 ? "line" : "lines"}, ${badNormalRefs.toLocaleString("en")} bad normal ${badNormalRefs === 1 ? "reference" : "references"} (faces kept)`);

  // a colour file: when any vertex's three values are all past 1, the file's colours are 0..255, not 0..1
  const is255 = rawColors.some((c) => c !== undefined && c.r > 1 && c.g > 1 && c.b > 1);
  const scale = is255 ? 255 : 1;
  const colourOf = (c: { r: number; g: number; b: number }): { r: number; g: number; b: number } => ({ r: clamp01(c.r / scale), g: clamp01(c.g / scale), b: clamp01(c.b / scale) });

  // a group's name carries its material when the group has more than one
  const materialsOf = new Map<string, Set<string>>();
  for (const b of buckets.values()) {
    const set = materialsOf.get(b.group) ?? new Set<string>();
    set.add(b.material);
    materialsOf.set(b.group, set);
  }
  const parts: MeshPart[] = [];
  for (const b of buckets.values()) {
    const several = (materialsOf.get(b.group)?.size ?? 0) > 1;
    const name = several && b.material ? (b.group ? `${b.group} (${b.material})` : b.material) : b.group;
    const mat = b.material ? materials.get(b.material) : undefined;
    const color = b.rawColor ? colourOf(b.rawColor) : b.texture < 0 ? mat?.color : undefined;
    const opacity = mat?.opacity !== undefined && mat.opacity < 1 ? mat.opacity : undefined;
    parts.push(flatPart({
      name,
      faces: b.faces,
      ...(color ? { color } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
      ...(b.texture >= 0 && b.uvs ? { texture: b.texture, uvs: b.uvs } : {}),
    }));
  }

  const warningsOut = warnings.length ? { warnings } : {};
  const texturesOut = textures.length ? { textures } : {};
  // vertices and nothing else: a point cloud (a scan or a MeshLab export), its points with their colours when every vertex has one
  const clouds: MeshCloud[] = [];
  if (!parts.length && !lines.length && !points.length && !curves.length && !surfaces.length && !Object.keys(skipped).length && verts.length >= 3) {
    const nv = verts.length / 3;
    const stride = cloudStride(nv);
    if (stride > 1) warnings.push(`kept 1 in ${stride} of the ${nv.toLocaleString("en")} points`);
    const kept = Math.ceil(nv / stride);
    const xyz = new Float64Array(kept * 3);
    const allColoured = rawColors.every((c) => c !== undefined);
    const rgb = allColoured ? new Uint8Array(kept * 3) : undefined;
    for (let k = 0, i = 0; k < kept; k++, i += stride) {
      for (let a = 0; a < 3; a++) xyz[3 * k + a] = verts[3 * i + a];
      const c = rawColors[i];
      if (rgb && c) {
        rgb[3 * k] = Math.round(clamp01(c.r / scale) * 255);
        rgb[3 * k + 1] = Math.round(clamp01(c.g / scale) * 255);
        rgb[3 * k + 2] = Math.round(clamp01(c.b / scale) * 255);
      }
    }
    clouds.push({ tag: "Points", xyz, ...(rgb ? { rgb } : {}) });
  }
  if (lines.length || points.length || clouds.length) {
    // lines and points have no place in the flat parts: the file's model is a tree, its faces on its top
    const top: MeshTreeNode = { parts, groups: [], instances: [], ...(lines.length ? { lines } : {}), ...(points.length ? { points } : {}), ...(clouds.length ? { clouds } : {}) };
    return { file: { parts: [], skipped, tree: { symbols: [], top }, ...texturesOut, ...warningsOut }, materials: materials.size };
  }
  return { file: { parts, skipped, ...texturesOut, ...warningsOut }, materials: materials.size };
}

/**
 * An OBJ zip (the .obj with its .mtl and images, as many sites distribute them), read as parseObj reads
 * one: the zip's .obj (the first, when it holds several) with the zip's other files for its libraries.
 */
export function parseObjZip(bytes: Uint8Array): MeshModel {
  const entries = unzip(bytes);
  const files = new Map<string, Uint8Array>();
  const objs: string[] = [];
  for (const [path, read] of entries) {
    if (path.endsWith("/")) continue;
    if (/\.obj$/i.test(path)) objs.push(path);
    files.set(baseKey(path), read());
  }
  if (objs.length === 0) throw new Error("the zip holds no OBJ file");
  const first = objs[0];
  const text = objText(files.get(baseKey(first)) ?? new Uint8Array());
  const file = parseObj(text, files, first.split(/[\\/]/).pop()?.replace(/\.obj$/i, ""));
  if (objs.length > 1) {
    const warnings = [...(file.warnings ?? []), `${objs.length - 1} more OBJ ${objs.length === 2 ? "file" : "files"} in the zip ${objs.length === 2 ? "is" : "are"} not read`];
    return { ...file, warnings };
  }
  return file;
}

/** A number clamped to 0..1, 0 when it is not finite. */
function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}
