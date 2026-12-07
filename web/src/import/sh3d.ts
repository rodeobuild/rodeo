// Sweet Home 3D homes (.sh3d), the reading side (no DOM). A .sh3d is a ZIP: since version 5.3 its
// "Home.xml" entry holds the whole home (the rooms, walls, levels and furniture, in centimetres, y
// growing down the plan), and its "Home" entry holds the same home as a Java serialized object. The
// models and textures sit in the archive as numbered entries or folders (an OBJ with its .mtl and
// images, sometimes 3DS, Collada or a zip of one). readSh3d turns a home into parts in z-up millimetres:
// each wall is a prism from its level's elevation up to its height (sloping to heightAtEnd, curved
// along arcExtent), each room a floor slab (and a ceiling when ceilingVisible is set), and each piece of
// furniture, door, window or light its model, scaled to its width, depth and height, turned by
// modelRotation and mirrored by modelMirrored, placed at its position and angle. Plan y is flipped to
// the Y-up plan (X = x, Y = -y), and Z is the elevation.
// The element and attribute names come from SweetHome3D.dtd (Sweet Home 3D, GPL, eTeks), with the names
// HomeXMLHandler reads; no code from Sweet Home 3D is copied. The conventions (y growing down the plan,
// a piece's angle turning clockwise on screen, a model's up axis y and depth axis z) are its published ones.
// Libraries (.sh3f furniture, .sh3t textures, .sh3p plugins) and homes saved before 5.3 (only the
// serialized "Home") are refused with a message.

import earcut from "earcut";
import { parseCollada, parseKmz } from "./collada.ts";
import { baseKey, objText, parse3ds, parseObj, parseObjZip, unfoldTree, type MeshFile, type MeshPart, type MeshTexture } from "./mesh.ts";
import { childrenNamed, parseXml, type XmlNode } from "./xml.ts";
import { unzip } from "./zip.ts";

type V = [number, number, number];
type Rgb = { r: number; g: number; b: number };

/** A level as the home gives it, in centimetres. Items with no level sit on a default one at elevation 0. */
interface Level {
  id: string;
  name?: string;
  elevation: number;
  floor: number;
  height: number;
  viewable: boolean;
}

/** A parsed model, cached by its archive path: its parts (model units) and its textures' index base in the output. */
interface Model {
  file: MeshFile;
  textureBase: number;
}

const GREY: Rgb = { r: 0.83, g: 0.83, b: 0.83 };

/** Plan centimetres (y down) and elevation to the output: X = x, Y = -y, Z = elevation, all in millimetres. */
const mm = (x: number, y: number, z: number): V => [x * 10, -y * 10, z * 10];

/** A home's ARGB colour string (a hex of eight digits, the alpha ignored) as 0..1 channels; undefined when it is absent or not one. */
function colourOf(hex: string | undefined): Rgb | undefined {
  if (!hex || !/^[0-9a-fA-F]{6,8}$/.test(hex)) return undefined;
  const v = parseInt(hex.slice(-6), 16);
  return { r: ((v >> 16) & 255) / 255, g: ((v >> 8) & 255) / 255, b: (v & 255) / 255 };
}

function num(s: string | undefined, fallback: number): number {
  if (s === undefined || s.trim() === "") return fallback;
  const v = Number(s);
  return Number.isFinite(v) ? v : fallback;
}

/** Two triangles for the quad a, b, c, d (in order around its edge). */
function quad(out: number[][], a: V, b: V, c: V, d: V): void {
  out.push([...a, ...b, ...c]);
  out.push([...a, ...c, ...d]);
}

/**
 * The centre and start angle of the circle through (x0, y0) and (x1, y1) on which an arc of `theta` radians
 * runs from the first point to the second, or null when the two points do not make one.
 */
function arcCentre(x0: number, y0: number, x1: number, y1: number, theta: number): { cx: number; cy: number; R: number; a0: number } | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const c = Math.hypot(dx, dy);
  const half = theta / 2;
  if (c === 0 || Math.abs(Math.sin(half)) < 1e-9) return null;
  const R = c / (2 * Math.abs(Math.sin(half)));
  const k = c / 2 / Math.tan(half);
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const nx = -dy / c;
  const ny = dx / c;
  // the two centres lie on either side of the chord; only one sweeps `theta` from the first point to the second
  for (const s of [1, -1]) {
    const cx = mx + s * k * nx;
    const cy = my + s * k * ny;
    const a0 = Math.atan2(y0 - cy, x0 - cx);
    const ex = cx + R * Math.cos(a0 + theta);
    const ey = cy + R * Math.sin(a0 + theta);
    if (Math.hypot(ex - x1, ey - y1) < 1e-3 * Math.max(1, c)) return { cx, cy, R, a0 };
  }
  return null;
}

/** A name with its %-escapes decoded, or the name as it is when the escapes are not valid. */
function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** The kind of library a .sh3f, .sh3t or .sh3p name is, or null for a home. */
function libraryKind(name: string): string | null {
  const n = name.toLowerCase();
  if (n.endsWith(".sh3f")) return "furniture library (.sh3f)";
  if (n.endsWith(".sh3t")) return "texture library (.sh3t)";
  if (n.endsWith(".sh3p")) return "plugin (.sh3p)";
  return null;
}

/** A model entry's format from its first bytes: the reader it goes to, or null when none reads it. */
function modelKind(bytes: Uint8Array): "3ds" | "zip" | "collada" | "obj" | null {
  if (bytes.length >= 6 && bytes[0] === 0x4d && bytes[1] === 0x4d) return "3ds";
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return "zip";
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (head.includes("\u0000")) return null;
  if (/<COLLADA[\s>]/.test(head) || (/^\s*<\?xml/.test(head) && /COLLADA/.test(head))) return "collada";
  if (/^\s*(#|v\s|vn\s|vt\s|o\s|g\s|mtllib|usemtl|f\s|s\s)/m.test(head)) return "obj";
  return null;
}

/**
 * A Collada model's faces as parts in y up, the frame a furniture model is placed in. A file with lines (a SketchUp
 * model's edges) comes back as a tree whose faces sit on the tree, not in its parts, so the tree is unfolded
 * through its instances first; the result is z up (a z-up file, or any tree), and it is turned to y up by
 * (x, y, z) to (x, z, -y), a rotation, so each face keeps its winding. The lines are not drawn.
 */
export function yUpModel(file: MeshFile): MeshFile {
  const z = file.frame?.yUp === false || file.tree !== undefined;
  if (!z) return file;
  const flat = file.tree ? unfoldTree(file.tree) : file.parts;
  const turn = (f: number[]): number[] => {
    const out = new Array<number>(f.length);
    for (let i = 0; i + 2 < f.length; i += 3) {
      out[i] = f[i];
      out[i + 1] = f[i + 2];
      out[i + 2] = -f[i + 1];
    }
    return out;
  };
  const { tree: _tree, ...rest } = file;
  return {
    ...rest,
    parts: flat.map((p) => ({ ...p, faces: p.faces.map(turn) })),
    frame: { mm: file.frame?.mm ?? 1, yUp: true },
  };
}

/**
 * Reads a Sweet Home 3D home (.sh3d, the bytes of the file, its name for messages) into a MeshFile in
 * z-up millimetres: walls, rooms, floors and ceilings, and the furniture, doors, windows and lights with
 * their models. Throws an Error for a library, a home saved before 5.3, or a file that is not a home.
 */
export function readSh3d(bytes: Uint8Array, name: string): MeshFile {
  const lib = libraryKind(name);
  if (lib) throw new Error(`${name} is a Sweet Home 3D ${lib}, not a home. Import it through Sweet Home 3D, or open a home (.sh3d) instead.`);
  const entries = unzip(bytes);
  const xml = entries.get("Home.xml");
  if (!xml) {
    if (entries.has("Home")) {
      throw new Error(
        `${name} was saved by a Sweet Home 3D older than 5.3 (it holds only the serialized Home, with no Home.xml). Open it in a current Sweet Home 3D, save it, and import it again.`,
      );
    }
    throw new Error(`${name} is not a Sweet Home 3D home (it has no Home.xml entry)`);
  }

  const root: XmlNode = parseXml(new TextDecoder().decode(xml()));
  if (root.name !== "home") throw new Error(`${name}'s Home.xml has no home element`);
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };

  const wallHeight = num(root.attrs.wallHeight, 250);
  const levels: Level[] = childrenNamed(root, "level").map((e) => ({
    id: e.attrs.id ?? "",
    name: e.attrs.name,
    elevation: num(e.attrs.elevation, 0),
    floor: num(e.attrs.floorThickness, 12),
    height: num(e.attrs.height, wallHeight),
    // a level is shown in 3D only when it is both viewable and visible (the 7.x files write `visible`)
    viewable: e.attrs.viewable !== "false" && e.attrs.visible !== "false",
  }));
  const byId = new Map(levels.map((l) => [l.id, l] as const));
  const noLevel: Level = { id: "", elevation: 0, floor: 0, height: wallHeight, viewable: true };
  const levelOf = (e: XmlNode | undefined, inherit?: Level): Level => {
    const id = e?.attrs.level;
    if (id !== undefined) return byId.get(id) ?? noLevel;
    return inherit ?? noLevel;
  };
  /** the level's name as a part's group, undefined for the default one */
  const groupOf = (l: Level): string | undefined => (l === noLevel ? undefined : l.name ?? (l.id || undefined));
  /** the ceiling of a room on this level: the next level's floor underside, else the level's own height */
  const ceilingOf = (l: Level): number => {
    let next: Level | undefined;
    for (const o of levels) if (o.elevation > l.elevation && (!next || o.elevation < next.elevation)) next = o;
    return next ? next.elevation - next.floor : l.elevation + l.height;
  };

  const parts: MeshPart[] = [];
  const textures: MeshTexture[] = [];

  // ---- walls ----
  for (const w of childrenNamed(root, "wall")) {
    const lv = levelOf(w);
    if (!lv.viewable) {
      skip("wall of a hidden level");
      continue;
    }
    const x0 = num(w.attrs.xStart, NaN);
    const y0 = num(w.attrs.yStart, NaN);
    const x1 = num(w.attrs.xEnd, NaN);
    const y1 = num(w.attrs.yEnd, NaN);
    if (![x0, y0, x1, y1].every(Number.isFinite) || Math.hypot(x1 - x0, y1 - y0) === 0) {
      skip("wall with no length");
      continue;
    }
    const t = num(w.attrs.thickness, 0);
    const h0 = num(w.attrs.height, wallHeight);
    const h1 = num(w.attrs.heightAtEnd, h0);
    const arc = num(w.attrs.arcExtent, 0);
    const zb = lv.elevation;
    // stations along the wall's centre: the sides at each, as plan points (left, right), in centimetres
    let left: [number, number][];
    let right: [number, number][];
    let N: number;
    const curve = arc !== 0 ? arcCentre(x0, y0, x1, y1, arc) : null;
    if (curve) {
      N = Math.max(2, Math.ceil(Math.abs(arc) / (Math.PI / 36)));
      left = [];
      right = [];
      for (let i = 0; i <= N; i++) {
        const a = curve.a0 + (arc * i) / N;
        const ro = curve.R + t / 2;
        const ri = curve.R - t / 2;
        left.push([curve.cx + ro * Math.cos(a), curve.cy + ro * Math.sin(a)]);
        right.push([curve.cx + ri * Math.cos(a), curve.cy + ri * Math.sin(a)]);
      }
    } else {
      N = 1;
      const len = Math.hypot(x1 - x0, y1 - y0);
      const nx = (-(y1 - y0) / len) * (t / 2);
      const ny = ((x1 - x0) / len) * (t / 2);
      left = [
        [x0 + nx, y0 + ny],
        [x1 + nx, y1 + ny],
      ];
      right = [
        [x0 - nx, y0 - ny],
        [x1 - nx, y1 - ny],
      ];
    }
    const top = (i: number): number => zb + h0 + ((h1 - h0) * i) / N;
    const faces: number[][] = [];
    for (let i = 0; i < N; i++) {
      const L0 = left[i];
      const L1 = left[i + 1];
      const R0 = right[i];
      const R1 = right[i + 1];
      const lb0 = mm(L0[0], L0[1], zb);
      const lb1 = mm(L1[0], L1[1], zb);
      const lt0 = mm(L0[0], L0[1], top(i));
      const lt1 = mm(L1[0], L1[1], top(i + 1));
      const rb0 = mm(R0[0], R0[1], zb);
      const rb1 = mm(R1[0], R1[1], zb);
      const rt0 = mm(R0[0], R0[1], top(i));
      const rt1 = mm(R1[0], R1[1], top(i + 1));
      quad(faces, lt0, lt1, rt1, rt0); // top
      quad(faces, lb0, lb1, lt1, lt0); // left side
      quad(faces, rb0, rb1, rt1, rt0); // right side
      quad(faces, lb0, rb0, rb1, lb1); // bottom
    }
    // the two ends
    quad(faces, mm(left[0][0], left[0][1], zb), mm(right[0][0], right[0][1], zb), mm(right[0][0], right[0][1], top(0)), mm(left[0][0], left[0][1], top(0)));
    quad(faces, mm(left[N][0], left[N][1], zb), mm(right[N][0], right[N][1], zb), mm(right[N][0], right[N][1], top(N)), mm(left[N][0], left[N][1], top(N)));
    const colour = colourOf(w.attrs.leftSideColor) ?? colourOf(w.attrs.rightSideColor) ?? colourOf(w.attrs.topColor) ?? GREY;
    parts.push({ name: w.attrs.id ?? "Wall", faces, color: colour, tag: "Walls", group: groupOf(lv) });
  }

  // ---- rooms: floors and ceilings ----
  for (const r of childrenNamed(root, "room")) {
    const lv = levelOf(r);
    if (!lv.viewable) {
      skip("room of a hidden level");
      continue;
    }
    let pts = childrenNamed(r, "point").map((p) => [num(p.attrs.x, NaN), num(p.attrs.y, NaN)] as [number, number]);
    pts = pts.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    if (pts.length < 3) {
      skip("room with fewer than three points");
      continue;
    }
    const tris = earcut(pts.flat());
    const group = groupOf(lv);
    const floorColour = colourOf(r.attrs.floorColor) ?? GREY;
    const ceilColour = colourOf(r.attrs.ceilingColor) ?? GREY;
    const floorFaces: number[][] = [];
    const ceilFaces: number[][] = [];
    const ceilZ = ceilingOf(lv);
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const a = pts[tris[t]];
      const b = pts[tris[t + 1]];
      const c = pts[tris[t + 2]];
      // each slab faces its own way: floors up (+Z), ceilings down
      const A = mm(a[0], a[1], lv.elevation);
      const B = mm(b[0], b[1], lv.elevation);
      const C = mm(c[0], c[1], lv.elevation);
      const cross = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
      if (r.attrs.floorVisible !== "false") floorFaces.push(cross >= 0 ? [...A, ...B, ...C] : [...A, ...C, ...B]);
      // ceilingVisible and floorVisible default to true (SweetHome3D.dtd): drawn unless the home says false
      if (r.attrs.ceilingVisible !== "false") {
        const A2 = mm(a[0], a[1], ceilZ);
        const B2 = mm(b[0], b[1], ceilZ);
        const C2 = mm(c[0], c[1], ceilZ);
        ceilFaces.push(cross >= 0 ? [...A2, ...C2, ...B2] : [...A2, ...B2, ...C2]);
      }
    }
    if (floorFaces.length) parts.push({ name: r.attrs.name ?? "Floor", faces: floorFaces, color: floorColour, tag: "Floors", group });
    if (ceilFaces.length) parts.push({ name: r.attrs.name ?? "Ceiling", faces: ceilFaces, color: ceilColour, tag: "Ceilings", group });
  }

  // ---- models ----
  const modelCache = new Map<string, Model | string>();
  const dirCache = new Map<string, Map<string, Uint8Array>>();
  /** the files of an entry's folder (its .mtl and images), by path */
  const siblingsOf = (path: string): Map<string, Uint8Array> => {
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    let found = dirCache.get(dir);
    if (!found) {
      found = new Map();
      if (dir) {
        for (const [p, read] of entries) {
          if (p.startsWith(dir) && !p.endsWith("/") && !p.slice(dir.length).includes("/")) found.set(p, read());
        }
      }
      dirCache.set(dir, found);
    }
    return found;
  };
  const loadModel = (given: string): Model | string => {
    // a model's name may be written URL-encoded (a space as %20) while the entry keeps the plain name
    const path = entries.has(given) ? given : safeDecode(given);
    const cached = modelCache.get(path);
    if (cached !== undefined) return cached;
    const read = entries.get(path);
    let result: Model | string;
    if (!read) result = "missing model";
    else {
      const bytes = read();
      const kind = modelKind(bytes);
      const siblings = siblingsOf(path);
      try {
        let file: MeshFile | null = null;
        if (kind === "3ds") file = parse3ds(bytes, siblings);
        else if (kind === "obj") file = parseObj(objText(bytes), siblings, path.split("/").pop()?.replace(/\.obj$/i, ""));
        else if (kind === "collada") {
          // a picture is named relative to the model's folder, in its own subfolder too (a model/ folder beside
          // the .dae in the bedroom home); a picture the name does not reach is taken by its base name in the folder
          const byBase = new Map([...siblings].map(([p, b]) => [baseKey(p), b] as const));
          const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
          const picture = (p: string): Uint8Array | undefined => {
            const rel = p.replace(/^\.?\//, "").split("/").filter((s) => s && s !== ".").reduce<string[]>((out, s) => (s === ".." ? out.slice(0, -1) : [...out, s]), []);
            const read = entries.get(dir + rel.join("/"));
            return read ? read() : byBase.get(baseKey(p));
          };
          file = yUpModel(parseCollada(objText(bytes), picture));
        } else if (kind === "zip") {
          const inner = unzip(bytes);
          const innerNames = [...inner.keys()];
          if (innerNames.some((p) => /\.dae$/i.test(p))) file = yUpModel(parseKmz(bytes));
          else if (innerNames.some((p) => /\.obj$/i.test(p))) file = parseObjZip(bytes);
        }
        if (file) {
          const base = textures.length;
          for (const t of file.textures ?? []) textures.push(t);
          result = { file, textureBase: base };
        } else result = "unknown model format";
      } catch {
        result = "model that would not read";
      }
    }
    modelCache.set(path, result);
    return result;
  };

  /** Writes one piece (or door, window or light) into parts: its model scaled, turned and placed. */
  const addPiece = (el: XmlNode, lv: Level, tag: string, elevationBase: number): void => {
    const name = el.attrs.name ?? "Piece";
    const W = num(el.attrs.width, NaN);
    const D = num(el.attrs.depth, NaN);
    const H = num(el.attrs.height, NaN);
    if (!(W > 0 && D > 0 && H > 0)) {
      skip("piece with no size");
      return;
    }
    const model = el.attrs.model;
    if (!model) {
      skip("piece with no model");
      return;
    }
    const m = loadModel(model);
    if (typeof m === "string") {
      skip(m);
      if (m === "unknown model format") warnings.push(`${name}: model ${model} is in a format no reader here reads`);
      return;
    }
    const rot = (el.attrs.modelRotation ?? "").trim().split(/\s+/).map(Number);
    const R = rot.length === 9 && rot.every(Number.isFinite) ? rot : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const mirror = el.attrs.modelMirrored === "true";
    const x = num(el.attrs.x, 0);
    const y = num(el.attrs.y, 0);
    const angle = num(el.attrs.angle, 0);
    const zBase = elevationBase + num(el.attrs.elevation, 0);
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const roll = num(el.attrs.roll, 0);
    const pitch = num(el.attrs.pitch, 0);
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    // the model's own rotation, then its roll (about the depth axis z) and pitch (about the width axis x), as
    // a tilted plate (a picture or a panel, 0.1 cm deep and 133 cm high) is written: the box is fitted after them
    const rotate = (v: number[]): V => {
      const mx = R[0] * v[0] + R[1] * v[1] + R[2] * v[2];
      const my = R[3] * v[0] + R[4] * v[1] + R[5] * v[2];
      const mz = R[6] * v[0] + R[7] * v[1] + R[8] * v[2];
      const rx = mx * cosR - my * sinR;
      const ry = mx * sinR + my * cosR;
      return [rx, ry * cosP - mz * sinP, ry * sinP + mz * cosP];
    };
    const lo: V = [Infinity, Infinity, Infinity];
    const hi: V = [-Infinity, -Infinity, -Infinity];
    for (const p of m.file.parts) {
      for (const f of p.faces) {
        for (let i = 0; i + 2 < f.length; i += 3) {
          const r = rotate([f[i], f[i + 1], f[i + 2]]);
          for (let k = 0; k < 3; k++) {
            if (r[k] < lo[k]) lo[k] = r[k];
            if (r[k] > hi[k]) hi[k] = r[k];
          }
        }
      }
    }
    if (!Number.isFinite(lo[0])) {
      // a model the reader gives no faces (a wireframe of lines, or a Collada file its reader reads empty)
      skip("model with no faces read");
      return;
    }
    const size = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const place = (r: V): V => {
      // unit box position (0..1); a flat axis sits in its middle
      const u = [0, 1, 2].map((k) => (size[k] > 0 ? (r[k] - lo[k]) / size[k] : 0.5));
      const ux = mirror ? 1 - u[0] : u[0];
      // a model is y up, z its depth: the plan's y is the depth
      const lx = (ux - 0.5) * W;
      const ly = (u[2] - 0.5) * D;
      const lz = u[1] * H;
      // turned clockwise on screen (y down) by angle, then placed at (x, y)
      const qx = lx * cosA - ly * sinA;
      const qy = lx * sinA + ly * cosA;
      return mm(x + qx, y + qy, zBase + lz);
    };
    const group = groupOf(lv);
    const pieceColour = colourOf(el.attrs.color);
    for (const p of m.file.parts) {
      const faces = p.faces.map((f) => {
        const out: number[] = [];
        for (let i = 0; i + 2 < f.length; i += 3) out.push(...place(rotate([f[i], f[i + 1], f[i + 2]])));
        return out;
      });
      // a piece's own colour, as the home gives it, paints every part of its model (and drops the textures)
      const texture = p.texture !== undefined && !pieceColour ? p.texture + m.textureBase : undefined;
      parts.push({
        name,
        faces,
        color: pieceColour ?? p.color,
        opacity: p.opacity,
        texture,
        uvs: texture !== undefined ? p.uvs : undefined,
        tag,
        group,
      });
    }
  };

  /** A piece or a group's children, recursively: a group's children carry their own positions. */
  const walk = (el: XmlNode, inherit: Level | undefined, hidden: boolean): void => {
    const lv = levelOf(el, inherit);
    if (el.name === "furnitureGroup") {
      if (hidden || el.attrs.visible === "false" || !lv.viewable) {
        skip("hidden furniture group");
        return;
      }
      for (const c of el.children) if (c.name === "pieceOfFurniture" || c.name === "doorOrWindow" || c.name === "light" || c.name === "furnitureGroup") walk(c, lv, false);
      return;
    }
    if (hidden || !lv.viewable) {
      skip(hidden ? "piece of a hidden group" : "piece of a hidden level");
      return;
    }
    if (el.attrs.visible === "false") {
      skip("invisible piece");
      return;
    }
    const tag = el.name === "doorOrWindow" ? "Doors and Windows" : "Furniture";
    addPiece(el, lv, tag, lv.elevation);
  };
  for (const el of root.children) {
    if (el.name === "pieceOfFurniture" || el.name === "doorOrWindow" || el.name === "light" || el.name === "furnitureGroup") walk(el, undefined, false);
  }

  // plan items that are not drawn in 3D
  for (const [tag, kind] of [
    ["dimensionLine", "dimension line"],
    ["label", "label"],
    ["polyline", "polyline"],
    ["compass", "compass"],
  ] as const) {
    const n = childrenNamed(root, tag).length;
    if (n) skip(kind, n);
  }
  // baseboards and the rest of the plan's own items are not drawn here either
  const baseboards = [...childrenNamed(root, "wall"), ...childrenNamed(root, "room")].reduce((n, e) => n + childrenNamed(e, "baseboard").length, 0);
  if (baseboards) skip("baseboard", baseboards);

  return {
    parts,
    skipped,
    frame: { mm: 1, yUp: false },
    // ceilings come in on a hidden class, so the home is seen into from above as Sweet Home 3D's aerial view shows it
    ...(parts.some((p) => p.tag === "Ceilings") ? { hiddenTags: ["Ceilings"] } : {}),
    textures: textures.length ? textures : undefined,
    warnings: warnings.length ? warnings : undefined,
  };
}
