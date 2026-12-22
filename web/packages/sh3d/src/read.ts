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
// A piece's `material` children colour or texture one named material of its model (a sofa's cushions, a table's
// legs): an OBJ model is read again with each group's run of one material in a group of its own, so each part is
// known by its material, and the child of that name gives the part its colour or texture. A piece's own colour paints every part and wins over them. A
// room's floor and ceiling have the footprint of a staircase's cut-out taken out of them where the stair reaches them.
// The element and attribute names come from SweetHome3D.dtd (Sweet Home 3D, GPL, eTeks), with the names
// HomeXMLHandler reads; no code from Sweet Home 3D is copied. The conventions (y growing down the plan,
// a piece's angle turning clockwise on screen, a model's up axis y and depth axis z) are its published ones.
// Libraries (.sh3f furniture, .sh3t textures, .sh3p plugins) and homes saved before 5.3 (only the
// serialized "Home") are refused with a message.

import earcut from "earcut";
import { outward, subtractMeshes } from "@rodeo.build/vwx/csg";
import { parseCollada, parseKmzYUp } from "@rodeo.build/collada";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { baseKey, decodeText as objText, triangleRows, unfoldTree, type MeshPart, type MeshTree, type MeshTexture, facesOf, flatFaces, type MeshPartDraft, flatPart, uvsOfPart } from "@rodeo.build/format";
import { parse3dsYUp } from "@rodeo.build/3ds";
import { parseObj, parseObjZip } from "@rodeo.build/obj";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";
import { pathOutlines, prismTriangles, type Pt } from "./sh3dOutline.ts";
import { childrenNamed, parseXml, type XmlNode } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";

type V = [number, number, number];
type Rgb = { r: number; g: number; b: number };

/** A level as the home gives it, in centimetres. Items with no level sit on a default one at elevation 0. */
interface Level {
  id: string;
  name?: string;
  elevation: number;
  /** elevationIndex: the order of levels at the same elevation */
  index: number;
  floor: number;
  height: number;
  viewable: boolean;
}

/** A parsed model, cached by its archive path: its parts (model units) and its textures' index base in the output. */
interface Model {
  file: MeshFile;
  textureBase: number;
  /** the archive path it was read from */
  path: string;
  /** an OBJ's material names (newmtl in its libraries): what a material child is matched against; undefined for other formats */
  declared?: Set<string>;
  /**
   * a Collada or 3DS model's material names, one per part as the file gives them (the parts' `material`): what a material
   * child is matched against for these models, as Sweet Home 3D matches it (DAELoader names an appearance by its material's name)
   */
  partMaterials?: Set<string>;
  /** for a model read again by material (splitModel): where its textures start in the home's extra textures */
  extraBase?: number;
  /** for a model read again by material: each part's name to the material it uses */
  materialOf?: Map<string, string>;
}

/** A texture a material child gives: the home's image entry and the texture's own size, scale, angle and offsets (SH3D units). */
interface TextureSpec {
  name: string;
  image: string;
  /** width and height in centimetres, -1 when the home gives none */
  width: number;
  height: number;
  scale: number;
  angle: number;
  xOffset: number;
  yOffset: number;
  leftToRight: boolean;
}

/** A `material` child of a piece: the colour, texture and shininess it gives one named material of the piece's model. */
interface MaterialChild {
  name: string;
  /** the colour, when its ARGB has an alpha byte set (Sweet Home 3D takes it only then) */
  color?: Rgb;
  texture?: TextureSpec;
  /** the shininess, which a part has no field for: counted, not drawn */
  shininess?: number;
}

/** A staircase's cut-out: its footprint on the plan in centimetres (subpaths, each a polygon) and the height it reaches from its ground. */
interface Stair {
  ground: number;
  height: number;
  outlines: Pt[][];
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

/** Math.min over a list, by a loop: a spread of a long outline's points passes too many arguments for the engine. */
function minOf(xs: readonly number[]): number {
  let m = Infinity;
  for (const x of xs) m = Math.min(m, x);
  return m;
}

/** Math.max over a list, by a loop (see minOf). */
function maxOf(xs: readonly number[]): number {
  let m = -Infinity;
  for (const x of xs) m = Math.max(m, x);
  return m;
}

/** A material colour as Sweet Home 3D takes it: undefined when its ARGB's alpha byte is zero (HomePieceOfFurniture3D). */
function argbColourOf(hex: string | undefined): Rgb | undefined {
  if (hex && /^[0-9a-fA-F]{8}$/.test(hex) && parseInt(hex.slice(0, 2), 16) === 0) return undefined;
  return colourOf(hex);
}

/** A `material` child of a piece as it gives the colour, texture and shininess of a named material (undefined without a name). */
function materialChildOf(m: XmlNode): MaterialChild | undefined {
  const name = m.attrs.name;
  if (name === undefined) return undefined;
  const child: MaterialChild = { name };
  const color = argbColourOf(m.attrs.color);
  if (color) child.color = color;
  if (m.attrs.shininess !== undefined && m.attrs.shininess.trim() !== "") child.shininess = num(m.attrs.shininess, 0);
  const t = childrenNamed(m, "texture")[0];
  if (t?.attrs.image !== undefined) {
    child.texture = {
      name: t.attrs.name ?? "",
      image: t.attrs.image,
      width: num(t.attrs.width, -1),
      height: num(t.attrs.height, -1),
      scale: num(t.attrs.scale, 1),
      angle: num(t.attrs.angle, 0),
      xOffset: num(t.attrs.xOffset, 0),
      yOffset: num(t.attrs.yOffset, 0),
      leftToRight: t.attrs.leftToRightOriented !== "false",
    };
  }
  return child;
}

/** The image type of a home's picture entry from its first bytes, or undefined for one Rodeo does not show. */
function imageMime(b: Uint8Array): MeshTexture["mime"] | undefined {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  return undefined;
}

/**
 * A texture transform applied to (s, v): Object3DBranch.getTextureAttributes, offset and angle first, then the scale. A
 * scaled texture takes generated coordinates in centimetres and divides them by the texture's size; an unscaled one takes
 * a part's own coordinates (fractions of the image) as they are. The scale of a texture is 1 unless the home gives one.
 */
function textureUv(t: TextureSpec, s: number, v: number, scaled: boolean): [number, number] {
  const k = 1 / (t.scale > 0 ? t.scale : 1);
  const badSize = t.width === -1 || t.height === -1;
  const W = badSize ? 100 : t.width;
  const H = badSize ? 100 : t.height;
  const tx = scaled ? s - (t.xOffset / k) * W : s - t.xOffset / k;
  const ty = scaled ? v - (t.yOffset / k) * H : v - t.yOffset / k;
  const c = Math.cos(t.angle);
  const sn = Math.sin(t.angle);
  const rx = c * tx - sn * ty;
  const ry = sn * tx + c * ty;
  return scaled ? [rx * (k / W), ry * (k / H)] : [rx * k, ry * k];
}

/** The material names an OBJ's libraries declare (newmtl), which Sweet Home 3D matches a material child's name against. */
function declaredMaterials(text: string, files: ReadonlyMap<string, Uint8Array>, objName: string | undefined): Set<string> {
  const byBase = new Map<string, Uint8Array>();
  for (const [p, b] of files) byBase.set(baseKey(p), b);
  const names = new Set<string>();
  const readLib = (bytes: Uint8Array): void => {
    for (const line of objText(bytes).split(/\r?\n|\r/)) {
      const m = /^\s*newmtl\s+(.+?)\s*$/.exec(line);
      if (m) names.add(m[1]);
    }
  };
  const libs = [...text.matchAll(/^\s*mtllib\s+(.+?)\s*$/gm)].map((m) => m[1]);
  if (libs.length) {
    // a library is named by its file name, and a line may name several (separated by spaces), as the reader takes them
    for (const lib of libs) {
      const whole = byBase.get(baseKey(lib));
      if (whole) readLib(whole);
      else for (const one of lib.split(/\s+/)) if (byBase.get(baseKey(one))) readLib(byBase.get(baseKey(one))!);
    }
  } else if (objName) {
    const mtl = byBase.get(baseKey(`${objName}.mtl`));
    if (mtl) readLib(mtl);
  }
  return names;
}

/**
 * An OBJ text with each run of faces of one group and one material put in a group of its own, named m0, m1… (`materialOf`
 * gives each name's material). The reader makes a part for each group and material, as it does for the text as it is, so
 * the parts are the same, each now named by a key to its one material.
 */
function objByMaterial(text: string): { text: string; materialOf: Map<string, string> } {
  const names = new Map<string, string>();
  const materialOf = new Map<string, string>();
  let group = "";
  let material = "";
  const nameOf = (): string => {
    const key = `${group}\u0001${material}`;
    let name = names.get(key);
    if (name === undefined) {
      name = `m${names.size}`;
      names.set(key, name);
      materialOf.set(name, material);
    }
    return name;
  };
  const lines = text.split(/\r?\n|\r/).map((line) => {
    const m = /^\s*(\S+)\s*(.*?)\s*$/.exec(line);
    const head = m?.[1];
    if (head === "o" || head === "g") {
      // a new group keeps the material in use, as OBJ's state does
      group = m![2];
      return material ? `${line}\ng ${nameOf()}` : line;
    }
    if (head === "usemtl") {
      material = m![2];
      return `g ${nameOf()}\n${line}`;
    }
    return line;
  });
  return { text: lines.join("\n"), materialOf };
}

/** A ring as polygon-clipping takes it: closed, its first point repeated at its end. */
function closedRing(ring: readonly Pt[]): Pt[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1] ? [...ring] : [...ring, first];
}

/**
 * The triangles of a room's outline (plan centimetres) with the cut-outs taken out of it. Without cuts this is earcut's
 * triangulation of the outline itself; with them, the outline less the cuts (polygon-clipping) is triangulated with
 * earcut, its holes given to it.
 */
function roomTriangles(pts: readonly Pt[], cuts: readonly Pt[][]): [Pt, Pt, Pt][] {
  const out: [Pt, Pt, Pt][] = [];
  if (!cuts.length) {
    const tris = earcut(pts.flat());
    for (let t = 0; t + 2 < tris.length; t += 3) out.push([pts[tris[t]], pts[tris[t + 1]], pts[tris[t + 2]]]);
    return out;
  }
  const subject: Polygon = [closedRing(pts)];
  const clips: Polygon[] = cuts.map((c) => [closedRing(c)]);
  const region = polygonClipping.difference(subject, ...clips);
  for (const poly of region) {
    const flat: number[] = [];
    const holes: number[] = [];
    poly.forEach((ring, k) => {
      if (k > 0) holes.push(flat.length / 2);
      for (const [x, y] of ring.slice(0, -1)) flat.push(x, y);
    });
    const tris = earcut(flat, holes, 2);
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const at = (i: number): Pt => [flat[2 * i], flat[2 * i + 1]];
      out.push([at(tris[t]), at(tris[t + 1]), at(tris[t + 2])]);
    }
  }
  return out;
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

/** A door or window as the home places it: its footprint, and the part of it that cuts a wall (see cutWallFaces). */
interface Opening {
  x: number;
  y: number;
  angle: number;
  /** the footprint's depth (cm), which spans the wall's thickness */
  depth: number;
  /** half the diagonal of its footprint (cm): a bound for the tests of whether it is near a wall */
  reach: number;
  /** wallCutOutOnBothSides: the cut reaches a further 2 wall thicknesses to each side */
  both: boolean;
  /** the cut's extent across the width, piece-local, centred on the piece (cm) */
  lx0: number;
  lx1: number;
  /** the cut's extent up from the floor, absolute (cm) */
  zLo: number;
  zHi: number;
  /**
   * the cut-out shape, when it is a path that is not a plain rectangle: its subpaths as polygons, (a, z) in cm, where a runs
   * along the piece's width from the piece's centre and z is absolute (see sh3dOutline.ts). Undefined: the cut is its box.
   */
  outline?: Pt[][];
  /**
   * the outline is the model's front, for a door or window with no cut-out shape in the file (Sweet Home 3D keeps null
   * there, and Wall3D cuts by ModelManager.getFrontArea of the model; see frontOutline)
   */
  fromModel?: boolean;
  /**
   * the cut-out shape is text that is not a path (an SVG document, say). Sweet Home 3D's ShapeTools cannot parse it and
   * falls back to the unit square, so the cut is the box, as here (checked with the Batik parser its jar carries).
   */
  unread: boolean;
}

/** A straight wall in plan (cm): its start, unit direction along it, length, thickness and height profile. */
interface StraightWall {
  x0: number;
  y0: number;
  Sx: number;
  Sy: number;
  L: number;
  t: number;
  zb: number;
  h0: number;
  h1: number;
}

/** A cut through a straight wall, in its own frame: s along the wall (0 to L), n across it (-t/2 to t/2), z absolute (cm). */
interface Hole {
  s0: number;
  s1: number;
  n0: number;
  n1: number;
  z0: number;
  z1: number;
}

/** What the openings did to the walls, for the checks and the ledger (see sh3dCuts). */
export interface CutReport {
  /** doors and windows drawn (on a viewable level, not invisible) */
  openings: number;
  /** openings that cut at least one wall (straight or curved) */
  cut: number;
  /** openings whose cut goes through a whole wall (its both faces), not only part of its thickness */
  through: number;
  /** openings near a straight wall that is not parallel to them (over half a degree), so not cut */
  skewed: number;
  /** openings near a curved wall whose footprint misses the wall, or whose cut could not be made (counted, not cut) */
  curved: number;
  /** openings cut by their cut-out shape's outline (a path, straight or with arcs, cut as a polygon) */
  outlined: number;
  /** of those, openings with no cut-out shape in the file, cut by their model's front outline (frontOutline) */
  frontOutlined: number;
  /** openings whose cut-out shape is text this reader does not read: cut by their box */
  unread: number;
  /** openings whose outline could not be cut in a wall (csg.ts refused it): cut by their box instead */
  outlineFailed: number;
}

/** The most corners a model may have for its front outline: beyond it Sweet Home 3D (ModelManager.getFrontArea) takes the box. */
const FRONT_OUTLINE_CORNERS = 1000000;

/**
 * The outline Sweet Home 3D cuts a door or window with no cut-out shape by (ModelManager.getFrontArea with a null shape):
 * the model's faces that look along +z (each face's corners, turned by the piece's model rotation, run counter-clockwise
 * in x and y), projected on the width and height plane and united, the holes left filled, and normalised to the outline's
 * own bounds. Returned as outer rings in the path convention of pathOutlines (x across from 0 to 1, y down), so the cut is
 * made as a cut-out shape's is. Undefined where Sweet Home 3D cuts the box: no face looks along +z, or the model is too big.
 * Pitch and roll are not applied, as Sweet Home 3D's cut does not apply them either.
 */
function frontOutline(parts: readonly MeshPart[], R: readonly number[]): Pt[][] | undefined {
  const polys: Polygon[] = [];
  let corners = 0;
  for (const p of parts) {
    for (const f of facesOf(p)) {
      corners += f.length / 3;
      if (corners >= FRONT_OUTLINE_CORNERS) return undefined;
      const flat: number[] = [];
      for (let i = 0; i + 2 < f.length; i += 3) {
        const [x, y, z] = [f[i], f[i + 1], f[i + 2]];
        flat.push(R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z);
      }
      // a face looks along +z when its corners run counter-clockwise in x and y (its signed area is positive); the
      // triangles it is split into (earcut's, whose own winding it does not keep) all share that face's winding
      const n2 = flat.length / 2;
      let area2 = 0;
      for (let i = 0; i < n2; i++) {
        const j = (i + 1) % n2;
        area2 += flat[2 * i] * flat[2 * j + 1] - flat[2 * j] * flat[2 * i + 1];
      }
      if (!(area2 > 0)) continue;
      const idx = earcut(flat);
      for (let t = 0; t + 2 < idx.length; t += 3) {
        const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
        const [ax, ay, bx, by, cx, cy] = [flat[2 * a], flat[2 * a + 1], flat[2 * b], flat[2 * b + 1], flat[2 * c], flat[2 * c + 1]];
        // a flat triangle (its face along the depth) projects to nothing, and is left out
        if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) !== 0) polys.push([[[ax, ay], [bx, by], [cx, cy], [ax, ay]]]);
      }
    }
  }
  if (polys.length === 0) return undefined;
  // the union in chunks, so a model with many faces does not pass too many arguments at once
  let united: MultiPolygon | undefined;
  try {
    for (let i = 0; i < polys.length; i += 500) {
      const chunk = polys.slice(i, i + 500);
      united = united ? polygonClipping.union(united, ...chunk) : polygonClipping.union(chunk[0], ...chunk.slice(1));
    }
  } catch {
    // polygon-clipping throws on some near-degenerate faces: the opening is then cut by its box
    return undefined;
  }
  // the outer ring of each piece of the union (its holes are filled, as Sweet Home 3D takes them)
  const rings = (united ?? []).map((poly) => poly[0]);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (const [x, y] of ring) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  const W = maxX - minX;
  const H = maxY - minY;
  if (!(W > 0 && H > 0)) return undefined;
  // a point at (x, y) of the model is (x across, 1 - y) in the path convention, where the path's y runs down
  return rings.map((ring) => ring.slice(0, -1).map(([x, y]): Pt => [(x - minX) / W, 1 - (y - minY) / H]));
}

/**
 * The cut a door or window makes in a straight wall it is parallel to, or "skew" when it is near the wall but not
 * parallel (not cut here), or undefined when the wall is not where it is. The cut is the opening's footprint (its
 * depth, both sides extended by two wall thicknesses when wallCutOutOnBothSides) across the wall, and its opening
 * (the cut-out shape, with the wall's width, left, height and top parts) along it, from the floor up.
 */
function holeOf(o: Opening, w: StraightWall): Hole | "skew" | undefined {
  const ux = Math.cos(o.angle);
  const uy = Math.sin(o.angle);
  const dx = o.x - w.x0;
  const dy = o.y - w.y0;
  const sc = dx * w.Sx + dy * w.Sy; // along the wall
  const nc = -dx * w.Sy + dy * w.Sx; // across it
  // a piece within about half a degree of its wall is cut as if it were parallel: over a metre that is under a centimetre
  if (Math.abs(ux * w.Sy - uy * w.Sx) > 0.01) {
    return Math.abs(nc) <= w.t / 2 + o.reach && sc >= -o.reach && sc <= w.L + o.reach ? "skew" : undefined;
  }
  const half = o.both ? o.depth / 2 + 2 * w.t : o.depth / 2;
  // the piece's width runs along the wall one way or the other
  const sigma = ux * w.Sx + uy * w.Sy;
  const a = sc + sigma * o.lx0;
  const b = sc + sigma * o.lx1;
  const s0 = Math.max(0, Math.min(a, b));
  const s1 = Math.min(w.L, Math.max(a, b));
  const n0 = Math.max(-w.t / 2, nc - half);
  const n1 = Math.min(w.t / 2, nc + half);
  const zTop = w.zb + Math.max(w.h0, w.h1);
  const z0 = Math.max(w.zb, o.zLo);
  const z1 = Math.min(zTop, o.zHi);
  if (s1 - s0 <= 1e-6 || n1 - n0 <= 1e-6 || z1 - z0 <= 1e-6) return undefined;
  return { s0, s1, n0, n1, z0, z1 };
}

/** Half the footprint's depth across the wall (cm): wallCutOutOnBothSides reaches two wall thicknesses further. */
function halfOf(o: Opening, t: number): number {
  return o.both ? o.depth / 2 + 2 * t : o.depth / 2;
}

/** Whether a polygon is a rectangle with its sides along the axes (its corners, closed or not, four in all). */
function isRectangle(poly: readonly Pt[]): boolean {
  const first = poly[0];
  const last = poly[poly.length - 1];
  const p = poly.length > 1 && first[0] === last[0] && first[1] === last[1] ? poly.slice(0, -1) : poly;
  if (p.length !== 4) return false;
  return p.every((a, k) => {
    const b = p[(k + 1) % 4];
    return Math.abs(a[0] - b[0]) < 1e-9 || Math.abs(a[1] - b[1]) < 1e-9;
  });
}

/**
 * The solids an opening cuts out of a wall of thickness t, one per subpath of its outline (mm, nine numbers a triangle):
 * the outline (or the box, when it has none) through the footprint's depth, placed in the piece's own frame, so the
 * footprint is the one the wall is cut by, wherever the wall runs.
 */
function cutterMeshes(o: Opening, t: number): number[][] {
  const ux = Math.cos(o.angle);
  const uy = Math.sin(o.angle);
  // the footprint's width runs along (ux, uy) and its depth across it, (-uy, ux), both from the piece's centre
  const at = (a: number, b: number, z: number): [number, number, number] => mm(o.x + ux * a - uy * b, o.y + uy * a + ux * b, z);
  const outline: Pt[][] = o.outline ?? [
    [
      [o.lx0, o.zLo],
      [o.lx1, o.zLo],
      [o.lx1, o.zHi],
      [o.lx0, o.zHi],
    ],
  ];
  return outline.map((poly) => prismTriangles(poly, halfOf(o, t), at).flat());
}

/** The mesh with each cut taken away, as nine-number triangles (csg.ts); undefined when csg.ts refuses it (too many triangles). */
function carve(faces: number[][], cuts: number[][]): number[][] | undefined {
  const res = subtractMeshes(faces.flat(), cuts);
  if (!res) return undefined;
  return triangleRows(res.triangles);
}

/**
 * Whether an opening's footprint reaches a curved wall's band (its radius R within t/2, its sweep from the start
 * angle a0 in the arc's direction), in the wall's height. Sampled on the footprint: a point of it in the band.
 */
function footprintMeetsArc(o: Opening, t: number, curve: { cx: number; cy: number; R: number; a0: number }, arc: number, zb: number, zTop: number): boolean {
  if (o.zHi <= zb || o.zLo >= zTop) return false;
  const half = halfOf(o, t);
  const ux = Math.cos(o.angle);
  const uy = Math.sin(o.angle);
  const sense = Math.sign(arc);
  for (let i = 0; i <= 12; i++) {
    for (let j = 0; j <= 4; j++) {
      const a = o.lx0 + ((o.lx1 - o.lx0) * i) / 12;
      const b = -half + (2 * half * j) / 4;
      const px = o.x + ux * a - uy * b;
      const py = o.y + uy * a + ux * b;
      const r = Math.hypot(px - curve.cx, py - curve.cy);
      if (r < curve.R - t / 2 || r > curve.R + t / 2) continue;
      // the angle swept from the start, along the arc's direction, in [0, 2 pi)
      const swept = ((((Math.atan2(py - curve.cy, px - curve.cx) - curve.a0) * sense) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (swept <= Math.abs(arc) + 1e-9) return true;
    }
  }
  return false;
}

/**
 * The faces of a straight wall with cuts through it, in output millimetres. The wall is cut into cells on a grid
 * made of its own edges, its cuts' edges and the points where its sloping top crosses a height of the grid; each
 * cell inside a cut is left out, and every other cell is a prism (its top is the wall's top where that is lower).
 * A cell's face is written only where the cell beside it across that face is not solid (outside the wall, in a
 * cut, or above the wall's top), each triangle turned to face out of its cell, so the wall is one closed surface
 * with no faces inside it.
 */
function cutWallFaces(w: StraightWall, holes: Hole[]): number[][] {
  const { x0, y0, Sx, Sy, L, t, zb, h0, h1 } = w;
  const top = (s: number): number => zb + h0 + ((h1 - h0) * s) / L;
  const zTop = zb + Math.max(h0, h1);
  const at = (s: number, n: number, z: number): V => mm(x0 + s * Sx - n * Sy, y0 + s * Sy + n * Sx, z);
  const grid = (xs: number[]): number[] => {
    const sorted = [...xs].sort((p, q) => p - q);
    return sorted.filter((v, i) => i === 0 || v - sorted[i - 1] > 1e-7);
  };
  const zCuts = grid([zb, zTop, ...holes.flatMap((h) => [h.z0, h.z1])]);
  const sCuts = grid([
    0,
    L,
    ...holes.flatMap((h) => [h.s0, h.s1]),
    // where the sloping top passes a height of the grid, the cells on either side are a plain prism each
    ...(h1 !== h0 ? zCuts.map((z) => ((z - (zb + h0)) * L) / (h1 - h0)).filter((s) => s > 0 && s < L) : []),
  ]);
  const nCuts = grid([-t / 2, t / 2, ...holes.flatMap((h) => [h.n0, h.n1])]);
  // whether the cell (i along, j across, k up) is part of the wall: inside the grid, under the wall's top, in no cut
  const solid = (i: number, j: number, k: number): boolean => {
    if (i < 0 || j < 0 || k < 0 || i + 1 >= sCuts.length || j + 1 >= nCuts.length || k + 1 >= zCuts.length) return false;
    const [sa, sb, na, nb, za, zc] = [sCuts[i], sCuts[i + 1], nCuts[j], nCuts[j + 1], zCuts[k], zCuts[k + 1]];
    // above the wall here (within a cell the top crosses no height of the grid, so a cell under a lower top has none above it)
    if (Math.max(Math.min(zc, top(sa)), Math.min(zc, top(sb))) <= za + 1e-7) return false;
    return !holes.some((h) => sa >= h.s0 - 1e-7 && sb <= h.s1 + 1e-7 && na >= h.n0 - 1e-7 && nb <= h.n1 + 1e-7 && za >= h.z0 - 1e-7 && zc <= h.z1 + 1e-7);
  };
  const faces: number[][] = [];
  for (let i = 0; i + 1 < sCuts.length; i++) {
    for (let j = 0; j + 1 < nCuts.length; j++) {
      for (let k = 0; k + 1 < zCuts.length; k++) {
        if (!solid(i, j, k)) continue;
        const sa = sCuts[i];
        const sb = sCuts[i + 1];
        const na = nCuts[j];
        const nb = nCuts[j + 1];
        const za = zCuts[k];
        const zc = zCuts[k + 1];
        const ta = Math.min(zc, top(sa));
        const tb = Math.min(zc, top(sb));
        const B = [at(sa, na, za), at(sb, na, za), at(sb, nb, za), at(sa, nb, za)];
        const T = [at(sa, na, ta), at(sb, na, tb), at(sb, nb, tb), at(sa, nb, ta)];
        // each face with the cell across it: a face two solid cells share is inside the wall and is not written
        const quads = [
          { q: [B[0], B[1], B[2], B[3]], by: solid(i, j, k - 1) }, // bottom
          { q: [T[0], T[1], T[2], T[3]], by: solid(i, j, k + 1) }, // top
          { q: [B[0], B[1], T[1], T[0]], by: solid(i, j - 1, k) }, // side at na
          { q: [B[3], B[2], T[2], T[3]], by: solid(i, j + 1, k) }, // side at nb
          { q: [B[0], B[3], T[3], T[0]], by: solid(i - 1, j, k) }, // end at sa
          { q: [B[1], B[2], T[2], T[1]], by: solid(i + 1, j, k) }, // end at sb
        ].filter((f) => !f.by);
        const cell = [...B, ...T].reduce<V>((c, p) => [c[0] + p[0] / 8, c[1] + p[1] / 8, c[2] + p[2] / 8], [0, 0, 0]);
        const tri = (p: V, q: V, r: V): void => {
          const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
          const e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
          const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
          if (n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-12) return; // a sliver with no area
          const mid = [(p[0] + q[0] + r[0]) / 3 - cell[0], (p[1] + q[1] + r[1]) / 3 - cell[1], (p[2] + q[2] + r[2]) / 3 - cell[2]];
          const outward = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] >= 0;
          faces.push(outward ? [...p, ...q, ...r] : [...p, ...r, ...q]);
        };
        for (const { q: [p0, p1, p2, p3] } of quads) {
          tri(p0, p1, p2);
          tri(p0, p2, p3);
        }
      }
    }
  }
  return faces;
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

// the module's warm-up (op 2 here, ops 0 and 1 on a made-up home) is given to the slot in index.ts

/**
 * unfoldTree in sh3d.wasm (operation 3, format's tree.rs): strict throws when the module is not in use or hands the tree
 * over, else NO_WASM. The parts are the same to the bit as format's unfoldTree (unfoldWasm.check.ts).
 */
export function unfoldTreeInModule<S>(tree: MeshTree<S>, strict: boolean): MeshPart[] | typeof NO_WASM {
  return strict ? (wasm.strict(3, tree) as MeshPart[]) : (wasm.call(3, tree) as MeshPart[] | typeof NO_WASM);
}

/** The parts of a tree unfolded: in sh3d.wasm when it is in use (and it does not hand the tree over), else unfoldTree. */
export function unfoldRouted<S>(tree: MeshTree<S>): MeshPart[] {
  const got = unfoldTreeInModule(tree, false);
  return got === NO_WASM ? unfoldTree(tree) : got;
}

/**
 * A Collada model's faces as parts in y up, the frame a furniture model is placed in. A file with lines (a SketchUp
 * model's edges) comes back as a tree whose faces sit on the tree, not in its parts, so the tree is unfolded
 * through its instances first; the result is z up (a z-up file, or any tree), and it is turned to y up by
 * (x, y, z) to (x, z, -y), a rotation, so each face keeps its winding. The lines are not drawn.
 * In TypeScript; yUpModel (below) is the same model, its corners turned in sh3d.wasm when the module is in use.
 */
export function yUpModelTs(file: MeshFile): MeshFile {
  const z = file.frame?.yUp === false || file.tree !== undefined;
  if (!z) return file;
  const flat = file.tree ? unfoldRouted(file.tree) : file.parts;
  const { tree: _tree, ...rest } = file;
  return {
    ...rest,
    parts: flat.map(turnFlatPart),
    frame: { mm: file.frame?.mm ?? 1, yUp: true },
  };
}

/**
 * A flat part with each face turned (x, y, z) to (x, z, -y), its other keys where they are. A face whose length is not a
 * multiple of 3 (no reader gives one) ends in 0s, not holes, as model.rs's y_up has it. The corners are turned in one
 * Float64Array, face by face, with no array a face (y_up_flat.rs turns the same numbers).
 */
function turnFlatPart(p: MeshPart): MeshPart {
  const { starts, xyz: src } = p;
  const n = starts.length - 1;
  const xyz = new Float64Array(starts[n]!);
  for (let f = 0; f < n; f++) {
    const e = starts[f + 1]!;
    let i = starts[f]!;
    for (; i + 2 < e; i += 3) {
      xyz[i] = src[i]!;
      xyz[i + 1] = src[i + 2]!;
      xyz[i + 2] = -src[i + 1]!;
    }
    for (; i < e; i++) xyz[i] = 0;
  }
  return { ...p, xyz, starts };
}

/**
 * yUpModel: the model in y up, the same to the bit as yUpModelTs. With sh3d.wasm in use, only the corners cross: one
 * Float64Array of every part's corners end to end and the faces' starts over them, turned in the module (operation 2,
 * y_up.rs), and each part takes its subarray of the answer. Routed without a size gate: it wins at every size measured
 * (RUST-COVERAGE.md).
 */
// Unrouted: the module's operation 2 (yUpModelInModule) is measured slower than this on every size up to 300,000 corners
// and on the first call at every size (RUST-COVERAGE, 2026-12-16), so the reader keeps the TypeScript turn.
export function yUpModel(file: MeshFile): MeshFile {
  return yUpModelTs(file);
}

/** yUpModel in sh3d.wasm (operation 2): strict throws when the module is not in use or hands the model over, else NO_WASM. */
export function yUpModelInModule(file: MeshFile, strict: boolean): MeshFile | typeof NO_WASM {
  const z = file.frame?.yUp === false || file.tree !== undefined;
  if (!z) return file;
  const flat = file.tree ? unfoldRouted(file.tree) : file.parts;
  // the corners end to end, each part's starts as they are (counted in its own corners), and where each part's corners
  // and starts begin: the module turns the faces, JavaScript runs no loop over them
  let total = 0;
  let runs = 0;
  for (const p of flat) {
    total += p.starts[p.starts.length - 1]!;
    runs += p.starts.length;
  }
  const xyz = new Float64Array(total);
  const starts = new Uint32Array(runs);
  const bases = new Uint32Array(flat.length);
  const sat = new Uint32Array(flat.length + 1);
  let base = 0;
  let s = 0;
  for (let i = 0; i < flat.length; i++) {
    const p = flat[i]!;
    const n = p.starts[p.starts.length - 1]!;
    xyz.set(p.xyz.length === n ? p.xyz : p.xyz.subarray(0, n), base);
    starts.set(p.starts, s);
    bases[i] = base;
    sat[i] = s;
    base += n;
    s += p.starts.length;
  }
  sat[flat.length] = runs;
  const turned = strict ? wasm.strict(2, [xyz, starts, bases, sat], { oneBuffer: true }) : wasm.call(2, [xyz, starts, bases, sat], { oneBuffer: true });
  if (turned === NO_WASM) return NO_WASM;
  const out = turned as Float64Array;
  const { tree: _tree, ...rest } = file;
  let at = 0;
  return {
    ...rest,
    parts: flat.map((p) => {
      const n = p.starts[p.starts.length - 1]!;
      const xyzOut = out.subarray(at, at + n);
      at += n;
      return { ...p, xyz: xyzOut };
    }),
    frame: { mm: file.frame?.mm ?? 1, yUp: true },
  };
}

/**
 * Reads a Sweet Home 3D home (.sh3d, the bytes of the file, its name for messages) into a MeshFile in
 * z-up millimetres: walls, rooms, floors and ceilings, and the furniture, doors, windows and lights with
 * their models. Throws an Error for a library, a home saved before 5.3, or a file that is not a home.
 */
export function readSh3d(bytes: Uint8Array, name: string): MeshFile {
  return readHome(bytes, name).file;
}

/** What the doors and windows of a home cut in its walls, without the rest of the home (for the checks and the ledger). */
export function sh3dCuts(bytes: Uint8Array, name: string): CutReport {
  return readHome(bytes, name).cuts;
}

function readHome(bytes: Uint8Array, name: string): { file: MeshFile; cuts: CutReport } {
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
    index: num(e.attrs.elevationIndex, 0),
    floor: num(e.attrs.floorThickness, 12),
    height: num(e.attrs.height, wallHeight),
    // a level is shown in 3D only when it is both viewable and visible (the 7.x files write `visible`)
    viewable: e.attrs.viewable !== "false" && e.attrs.visible !== "false",
  }));
  const byId = new Map(levels.map((l) => [l.id, l] as const));
  const noLevel: Level = { id: "", elevation: 0, index: 0, floor: 0, height: wallHeight, viewable: true };
  // the home's levels in its own order (elevation, then elevationIndex): the first is the lowest, the last the top one
  const ordered = [...levels].sort((a, b) => a.elevation - b.elevation || a.index - b.index);
  const firstElevation = ordered.length ? ordered[0].elevation : 0;
  const isLast = (l: Level): boolean => ordered.length > 0 && ordered[ordered.length - 1] === l;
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
  // the textures of a model read again by material and of a material's picture: they come after the models' own textures,
  // so the models' indices are those of a home without material children; a part takes its index at the end
  const extra: MeshTexture[] = [];
  const deferred: { part: MeshPart; extra: number }[] = [];

  // ---- models, read before the openings: a door or window with no cut-out shape takes its model's front outline ----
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
  /** a model entry read: its path in the archive, its kind, its bytes and its faces in y up (before any texture is taken) */
  interface ParsedModel {
    path: string;
    kind: string;
    bytes: Uint8Array;
    file: MeshFile;
  }
  const parsedModels = new Map<string, ParsedModel | string>();
  /** a model read by its entry name (see loadModel for the reason a name is decoded), once; a string is why it did not read */
  const parseModelEntry = (given: string): ParsedModel | string => {
    // a model's name may be written URL-encoded (a space as %20) while the entry keeps the plain name
    const path = entries.has(given) ? given : safeDecode(given);
    const known = parsedModels.get(path);
    if (known !== undefined) return known;
    const read = entries.get(path);
    let result: ParsedModel | string;
    if (!read) result = "missing model";
    else {
      const bytes = read();
      const kind = modelKind(bytes);
      const siblings = siblingsOf(path);
      try {
        let file: MeshFile | null = null;
        // a 3DS model is z up in its file: Max3DSLoader turns it by rotX(-PI/2) before the piece is sized and placed
        if (kind === "3ds") file = yUpModel(parse3dsYUp(bytes, siblings));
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
          if (innerNames.some((p) => /\.dae$/i.test(p))) file = yUpModel(parseKmzYUp(bytes));
          else if (innerNames.some((p) => /\.obj$/i.test(p))) file = parseObjZip(bytes);
        }
        result = file ? { path, kind: kind ?? "", bytes, file } : "unknown model format";
      } catch {
        result = "model that would not read";
      }
    }
    parsedModels.set(path, result);
    return result;
  };
  /**
   * The front outline of a door or window with no cut-out shape (the file gives none, so Sweet Home 3D cuts by the model's
   * front): its model's faces turned by its model rotation (frontOutline). Undefined where the model does not read.
   */
  const frontOutlines = new Map<string, Pt[][] | undefined>();
  const frontOutlineOf = (el: XmlNode): Pt[][] | undefined => {
    if (!el.attrs.model) return undefined;
    const parsed = parseModelEntry(el.attrs.model);
    if (typeof parsed === "string") return undefined;
    const rot = (el.attrs.modelRotation ?? "").trim().split(/\s+/).map(Number);
    const R = rot.length === 9 && rot.every(Number.isFinite) ? rot : [1, 0, 0, 0, 1, 0, 0, 0, 1];
    // worked out once for each model and rotation: a home repeats the same door or window
    const key = `${parsed.path}|${R.join(" ")}`;
    if (!frontOutlines.has(key)) frontOutlines.set(key, frontOutline(parsed.file.parts, R));
    return frontOutlines.get(key);
  };

  // ---- openings: the doors and windows drawn, each with the part of it that cuts a wall (Wall3D's footprint cut) ----
  const openings: Opening[] = [];
  const openingOf = (el: XmlNode, lv: Level): Opening | undefined => {
    const W = num(el.attrs.width, NaN);
    const D = num(el.attrs.depth, NaN);
    const H = num(el.attrs.height, NaN);
    if (!(W > 0 && D > 0 && H > 0)) return undefined;
    const x = num(el.attrs.x, 0);
    const y = num(el.attrs.y, 0);
    const bottom = lv.elevation + num(el.attrs.elevation, 0);
    // the wall parts, as PlanComponent and HomeDoorOrWindow give them: where the opening sits in the piece's width and height
    const wl = num(el.attrs.wallLeft, 0);
    const ww = num(el.attrs.wallWidth, 1);
    const wh = num(el.attrs.wallHeight, 1);
    const wt = num(el.attrs.wallTop, 0);
    const mirror = el.attrs.modelMirrored === "true";
    // a piece's x runs from -W/2 to W/2 across its width; a mirrored model flips it
    const lxOf = (px: number): number => (mirror ? (0.5 - px * ww - wl) * W : (px * ww + wl - 0.5) * W);
    const zOf = (py: number): number => bottom + (py * wh + 1 - wh - wt) * H;
    // the cut-out shape, in the model's 0..1 square (y down, as the file's path is written), mapped to the piece's
    // width and height. A rectangle is its box; any other path is its outline; text that is not a path is the box
    let outline: Pt[][] | undefined;
    let unread = false;
    const shape = el.attrs.cutOutShape;
    // no cut-out shape in the file at all: Sweet Home 3D keeps null there, and Wall3D cuts by the model's front
    // (frontOutline); the default rectangle is its box
    const shapeless = shape === undefined;
    if (shapeless) {
      const front = frontOutlineOf(el);
      if (front) outline = front.map((s) => s.map(([px, py]): Pt => [lxOf(px), zOf(1 - py)]));
    } else if (shape && shape !== "M0,0 v1 h1 v-1 z") {
      const subs = pathOutlines(shape);
      if (subs) outline = subs.map((s) => s.map(([px, py]): Pt => [lxOf(px), zOf(1 - py)]));
      else unread = true;
    }
    // the bounds of the cut: its outline's, or the box's (a rectangle's outline is its own bounds, so it is cut as a box)
    const pts = outline ? outline.flat() : ([[lxOf(0), zOf(0)], [lxOf(1), zOf(1)]] as Pt[]);
    const lxs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    if (outline && outline.length === 1 && isRectangle(outline[0])) outline = undefined;
    return {
      fromModel: shapeless && outline !== undefined ? true : undefined,
      x,
      y,
      angle: num(el.attrs.angle, 0),
      depth: D,
      reach: Math.hypot(W, D) / 2,
      both: el.attrs.wallCutOutOnBothSides === "true",
      lx0: minOf(lxs),
      lx1: maxOf(lxs),
      zLo: minOf(zs),
      zHi: maxOf(zs),
      outline,
      unread,
    };
  };
  // a door in a hidden group or on a hidden level is not drawn, so it cuts nothing (walk gives the same rules)
  const collectOpenings = (el: XmlNode, inherit: Level | undefined, hidden: boolean): void => {
    const lv = levelOf(el, inherit);
    if (el.name === "furnitureGroup") {
      if (hidden || el.attrs.visible === "false" || !lv.viewable) return;
      for (const c of el.children) if (c.name === "pieceOfFurniture" || c.name === "doorOrWindow" || c.name === "light" || c.name === "furnitureGroup") collectOpenings(c, lv, false);
      return;
    }
    if (el.name !== "doorOrWindow" || hidden || !lv.viewable || el.attrs.visible === "false") return;
    const o = openingOf(el, lv);
    if (o) openings.push(o);
  };
  for (const el of root.children) {
    if (el.name === "pieceOfFurniture" || el.name === "doorOrWindow" || el.name === "light" || el.name === "furnitureGroup") collectOpenings(el, undefined, false);
  }
  const cutInto = new Set<Opening>();
  const throughWall = new Set<Opening>();
  const skewed = new Set<Opening>();
  const curvedNear = new Set<Opening>();
  /** openings whose outline csg.ts refused: cut by their box */
  const boxFallback = new Set<Opening>();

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
    // no wall sweeps more than two turns (Sweet Home 3D's own limit is one): a longer arc would be sampled into millions of
    // segments, so it is counted and the wall is left out
    if (Math.abs(arc) > 4 * Math.PI) {
      skip("wall with an arc of more than two turns");
      continue;
    }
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
    // the openings that cut this wall. A straight wall is cut through (cutWallFaces, its box cuts) and any outline cut is
    // taken out of it after (csg.ts); a curved one is built below and the openings whose footprint meets its band are
    // carved out of it in one csg.ts subtraction
    const len = Math.hypot(x1 - x0, y1 - y0);
    const sw: StraightWall = { x0, y0, Sx: (x1 - x0) / len, Sy: (y1 - y0) / len, L: len, t, zb, h0, h1 };
    const holes: Hole[] = [];
    const outlined: { o: Opening; r: Hole }[] = [];
    const xsSide = [...left, ...right].map((p) => p[0]);
    const ysSide = [...left, ...right].map((p) => p[1]);
    const curvedCuts: Opening[] = [];
    for (const o of openings) {
      if (curve) {
        if (o.x >= Math.min(...xsSide) - o.reach && o.x <= Math.max(...xsSide) + o.reach && o.y >= Math.min(...ysSide) - o.reach && o.y <= Math.max(...ysSide) + o.reach) {
          curvedNear.add(o);
          if (footprintMeetsArc(o, t, curve, arc, zb, zb + Math.max(h0, h1))) curvedCuts.push(o);
        }
        continue;
      }
      const r = holeOf(o, sw);
      if (r === "skew") skewed.add(o);
      else if (r) {
        cutInto.add(o);
        if (r.n0 <= -t / 2 + 1e-6 && r.n1 >= t / 2 - 1e-6) throughWall.add(o);
        if (o.outline) outlined.push({ o, r });
        else holes.push(r);
      }
    }
    // a straight wall is always built by cutWallFaces (with or without cuts): its faces are turned out one by one, where
    // the quads below are not consistently wound (a plain wall's signed volume came out two thirds of its box)
    if (!curve) {
      let faces = cutWallFaces(sw, holes);
      if (outlined.length) {
        const cut = carve(faces, outlined.flatMap(({ o }) => cutterMeshes(o, t)));
        if (cut) faces = cut;
        else {
          // csg.ts refused the outlines: each is cut by its box, as it was before outlines were read
          for (const { o, r } of outlined) {
            holes.push(r);
            boxFallback.add(o);
          }
          faces = cutWallFaces(sw, holes);
        }
      }
      const colour = colourOf(w.attrs.leftSideColor) ?? colourOf(w.attrs.rightSideColor) ?? colourOf(w.attrs.topColor) ?? GREY;
      parts.push({ name: w.attrs.id ?? "Wall", ...flatFaces(faces), color: colour, tag: "Walls", group: groupOf(lv) });
      continue;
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
    // the openings in the band are taken out of the closed arc in one csg.ts subtraction; when csg.ts refuses, the wall
    // is left whole and its openings count as curved (not cut)
    // the quads above are not wound the same way throughout (a signed volume of the plain arc comes out negative), so the
    // arc is turned outward first: csg.ts turns each connected piece round by its volume
    const turned = outward(faces.flat(), 0.01);
    const outwardFaces = triangleRows(turned);
    let wallFaces = outwardFaces;
    if (curvedCuts.length) {
      const cut = carve(outwardFaces, curvedCuts.flatMap((o) => cutterMeshes(o, t)));
      if (cut) {
        wallFaces = cut;
        for (const o of curvedCuts) {
          cutInto.add(o);
          if (halfOf(o, t) >= t / 2) throughWall.add(o);
        }
      }
    }
    const colour = colourOf(w.attrs.leftSideColor) ?? colourOf(w.attrs.rightSideColor) ?? colourOf(w.attrs.topColor) ?? GREY;
    parts.push({ name: w.attrs.id ?? "Wall", ...flatFaces(wallFaces), color: colour, tag: "Walls", group: groupOf(lv) });
  }

  // ---- stairs: the cut-outs that open the floors and ceilings above them (Room3D.getVisibleStaircases) ----
  const stairs: Stair[] = [];
  const collectStairs = (el: XmlNode, inherit: Level | undefined, hidden: boolean): void => {
    const lv = levelOf(el, inherit);
    if (el.name === "furnitureGroup") {
      if (hidden || el.attrs.visible === "false" || !lv.viewable) return;
      for (const c of el.children) if (c.name === "pieceOfFurniture" || c.name === "doorOrWindow" || c.name === "light" || c.name === "furnitureGroup") collectStairs(c, lv, false);
      return;
    }
    const shape = el.attrs.staircaseCutOutShape;
    if (hidden || !lv.viewable || el.attrs.visible === "false" || !shape || shape === "false") return;
    const W = num(el.attrs.width, NaN);
    const D = num(el.attrs.depth, NaN);
    const H = num(el.attrs.height, NaN);
    if (!(W > 0 && D > 0 && H > 0)) return;
    const outlines = pathOutlines(shape);
    if (!outlines) {
      skip("staircase cut-out shape not read");
      return;
    }
    // the shape's unit square is scaled to the piece's width and depth, turned by its angle and moved to its place
    // (ModelManager.getAreaOnFloor), mirrored first when the model is
    const x = num(el.attrs.x, 0);
    const y = num(el.attrs.y, 0);
    const angle = num(el.attrs.angle, 0);
    const mirror = el.attrs.modelMirrored === "true";
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const plan = (u0: number, v0: number): Pt => {
      const u = mirror ? 1 - u0 : u0;
      const lx = (u - 0.5) * W;
      const ly = (v0 - 0.5) * D;
      return [x + lx * cosA - ly * sinA, y + lx * sinA + ly * cosA];
    };
    stairs.push({
      // a piece on a level sits at its elevation above the level's (Java's getGroundElevation)
      ground: (el.attrs.level !== undefined ? lv.elevation : 0) + num(el.attrs.elevation, 0),
      height: H,
      outlines: outlines.map((s) => s.map(([u, v]) => plan(u, v))),
    });
  };
  for (const el of root.children) {
    if (el.name === "pieceOfFurniture" || el.name === "doorOrWindow" || el.name === "light" || el.name === "furnitureGroup") collectStairs(el, undefined, false);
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
    const group = groupOf(lv);
    const floorColour = colourOf(r.attrs.floorColor) ?? GREY;
    const ceilColour = colourOf(r.attrs.ceilingColor) ?? GREY;
    const floorFaces: number[][] = [];
    const ceilFaces: number[][] = [];
    const ceilZ = ceilingOf(lv);
    // the stairs that open this room's floor and its ceiling (Room3D): none for a room with no level, and none for the
    // ceiling of the top level. A stair opens a floor where it reaches the floor's underside, a ceiling where it reaches the top.
    const hasLevel = lv !== noLevel;
    const floorCuts = hasLevel ? stairs.filter((s) => s.ground < lv.elevation && s.ground + s.height >= lv.elevation - (lv.elevation === firstElevation ? 0 : lv.floor)) : [];
    const ceilCuts = hasLevel && !isLast(lv) ? stairs.filter((s) => s.ground < lv.elevation + lv.height && s.ground + s.height >= lv.elevation + lv.height) : [];
    const triangles = (cuts: Stair[]): [Pt, Pt, Pt][] => {
      if (!cuts.length) return roomTriangles(pts, []);
      try {
        return roomTriangles(pts, cuts.flatMap((s) => s.outlines));
      } catch {
        // polygon-clipping refused the outline: the room is drawn whole, and the cut is counted
        skip("room part not cut by a staircase");
        return roomTriangles(pts, []);
      }
    };
    /** a room's slab at elevation z, each triangle turned to its own way: floors up (+Z), ceilings down */
    const slab = (tris: [Pt, Pt, Pt][], z: number, out: number[][], up: boolean): void => {
      for (const [a, b, c] of tris) {
        const A = mm(a[0], a[1], z);
        const B = mm(b[0], b[1], z);
        const C = mm(c[0], c[1], z);
        const cross = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
        if (up) out.push(cross >= 0 ? [...A, ...B, ...C] : [...A, ...C, ...B]);
        else out.push(cross >= 0 ? [...A, ...C, ...B] : [...A, ...B, ...C]);
      }
    };
    // ceilingVisible and floorVisible default to true (SweetHome3D.dtd): drawn unless the home says false
    if (r.attrs.floorVisible !== "false") slab(triangles(floorCuts), lv.elevation, floorFaces, true);
    if (r.attrs.ceilingVisible !== "false") slab(triangles(ceilCuts), ceilZ, ceilFaces, false);
    if (floorFaces.length) parts.push({ name: r.attrs.name ?? "Floor", ...flatFaces(floorFaces), color: floorColour, tag: "Floors", group });
    if (ceilFaces.length) parts.push({ name: r.attrs.name ?? "Ceiling", ...flatFaces(ceilFaces), color: ceilColour, tag: "Ceilings", group });
  }

  // ---- models ----
  const modelCache = new Map<string, Model | string>();
  const loadModel = (given: string): Model | string => {
    // a model's name may be written URL-encoded (a space as %20) while the entry keeps the plain name
    const path = entries.has(given) ? given : safeDecode(given);
    const cached = modelCache.get(path);
    if (cached !== undefined) return cached;
    const parsed = parseModelEntry(given);
    let result: Model | string;
    if (typeof parsed === "string") result = parsed;
    else {
      const { file, bytes, kind } = parsed;
      const siblings = siblingsOf(path);
      const base = textures.length;
      for (const t of file.textures ?? []) textures.push(t);
      const objName = path.split("/").pop()?.replace(/\.obj$/i, "");
      // a Collada or 3DS model names its materials on its parts (the parts' `material`); an OBJ's are declared in its libraries
      const partMaterials = kind === "obj" ? undefined : new Set(file.parts.flatMap((p) => (p.material !== undefined ? [p.material] : [])));
      result = { file, textureBase: base, path, declared: kind === "obj" ? declaredMaterials(objText(bytes), siblings, objName) : undefined, partMaterials };
    }
    modelCache.set(path, result);
    return result;
  };

  /** an OBJ model read with a group per material (objByMaterial), so each part is named by its material; cached per model */
  const splitModels = new Map<string, Model | null>();
  const splitModel = (m: Model): Model | undefined => {
    if (!m.declared) return undefined;
    const cached = splitModels.get(m.path);
    if (cached !== undefined) return cached ?? undefined;
    let found: Model | null = null;
    // the model's bytes as parseModelEntry read them: inflated once, not again here
    const parsed = parsedModels.get(m.path);
    const bytes = typeof parsed === "object" ? parsed.bytes : entries.get(m.path)?.();
    if (bytes) {
      try {
        const byMaterial = objByMaterial(objText(bytes));
        const file = parseObj(byMaterial.text, siblingsOf(m.path), m.path.split("/").pop()?.replace(/\.obj$/i, ""));
        const extraBase = extra.length;
        for (const t of file.textures ?? []) extra.push(t);
        found = { file, textureBase: 0, path: m.path, declared: m.declared, extraBase, materialOf: byMaterial.materialOf };
      } catch {
        found = null;
      }
    }
    splitModels.set(m.path, found);
    return found ?? undefined;
  };

  /**
   * The index in the home's extra textures of a material child's texture: the home's own picture entry, read as a texture
   * (undefined when the entry is missing or not an image Rodeo shows, and counted).
   */
  const materialTextures = new Map<string, number>();
  const materialTexture = (t: TextureSpec): number | undefined => {
    const known = materialTextures.get(t.image);
    if (known !== undefined) return known;
    const read = entries.get(t.image) ?? entries.get(safeDecode(t.image));
    const bytes = read?.();
    const mime = bytes ? imageMime(bytes) : undefined;
    if (!bytes || !mime) {
      skip("material texture not read");
      return undefined;
    }
    // a texture of -1 in either size is 100 cm (Object3DBranch), in the output's millimetres
    const size = (t.width === -1 || t.height === -1 ? 100 : t.width) * 10;
    extra.push({ name: t.name || t.image, image: bytes, mime, size });
    materialTextures.set(t.image, extra.length - 1);
    return extra.length - 1;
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
    // a piece's colour paints every part of its model and wins over its material children (HomePieceOfFurniture3D), so
    // the children count only without one; each child names one of the model's materials (a name it does not declare counts)
    const pieceColour = colourOf(el.attrs.color);
    const children = pieceColour ? [] : childrenNamed(el, "material").map(materialChildOf).filter((c): c is MaterialChild => c !== undefined);
    // an OBJ's declared names, or a Collada or 3DS model's part materials (the names its parts carry)
    const declared = m.declared ?? m.partMaterials ?? new Set<string>();
    const byName = new Map<string, MaterialChild>();
    for (const c of children) {
      if (!declared.has(c.name)) skip("material child naming no material of the model");
      else if (!byName.has(c.name)) byName.set(c.name, c);
      if (c.shininess !== undefined) skip("material shininess (not drawn)");
    }
    // an OBJ with a child for one of the model's materials is read again with a group for each group and material, so each
    // part is known by its material; the parts and faces are the plain read's. A Collada or 3DS model's parts already are
    const split = byName.size ? splitModel(m) : undefined;
    const use = split ?? m;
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
    for (const p of use.file.parts) {
      for (const f of facesOf(p)) {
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
    /** a part's own coordinates, through a material texture's transform (the unscaled one of Object3DBranch) */
    const ownUvs = (face: number[], spec: TextureSpec): number[] => {
      const out: number[] = [];
      for (let i = 0; i + 1 < face.length; i += 2) out.push(...textureUv(spec, face[i], face[i + 1], false));
      return out;
    };
    /**
     * Sweet Home 3D's generated texture coordinates for a part with none (HomePieceOfFurniture3D.getTextureCoordinates): planar over
     * the piece's width, height and depth, from the model's lower corner (or from its origin when the texture is not left to right),
     * then through the scaled texture transform. Per face corner, in the model's own frame (before the piece's mirror).
     */
    const planar = (r: V, ltr: boolean): [number, number] => {
      const ext = (k: number): number => (size[k] > 0 ? size[k] : 1);
      const sx = W / ext(0);
      const ty = H / ext(1);
      const tz = D / ext(2);
      return ltr ? [sx * (r[0] - lo[0]), ty * (r[1] - lo[1]) + tz * (lo[2] + size[2] - r[2])] : [sx * r[0], ty * r[1] - tz * r[2]];
    };
    const generatedUvs = (p: MeshPart, spec: TextureSpec): number[][] =>
      facesOf(p).map((f) => {
        const out: number[] = [];
        for (let i = 0; i + 2 < f.length; i += 3) {
          const r = rotate([f[i], f[i + 1], f[i + 2]]);
          const [s, t] = planar(r, spec.leftToRight);
          out.push(...textureUv(spec, s, t, true));
        }
        return out;
      });
    for (const p of use.file.parts) {
      const faces = facesOf(p).map((f) => {
        const out: number[] = [];
        for (let i = 0; i + 2 < f.length; i += 3) out.push(...place(rotate([f[i], f[i + 1], f[i + 2]])));
        return out;
      });
      // a piece's own colour, as the home gives it, paints every part of its model (and drops the textures). A texture of the
      // model's own read is indexed now; one of a read by material (or a material's picture) is in the extra textures
      let color = pieceColour ?? p.color;
      let texture: number | undefined;
      let extraTexture: number | undefined;
      if (p.texture !== undefined && !pieceColour) {
        if (split) extraTexture = (split.extraBase ?? 0) + p.texture;
        else texture = p.texture + m.textureBase;
      }
      let uvs = texture !== undefined || extraTexture !== undefined ? uvsOfPart(p) : undefined;
      // the material this part uses: an OBJ read by material gives it (materialOf); a Collada or 3DS part carries its own
      // (no second read, as the parts are the model's own). A material child of that name colours or textures the part:
      // a colour replaces the part's colour and texture; a texture replaces its texture, and a shininess alone changes
      // nothing drawn (HomePieceOfFurniture3D)
      const used = split ? split.materialOf?.get(p.name) : m.partMaterials !== undefined ? p.material : undefined;
      const child = used !== undefined ? byName.get(used) : undefined;
      if (child?.color) {
        color = child.color;
        texture = undefined;
        extraTexture = undefined;
        uvs = undefined;
      } else if (child?.texture) {
        const index = materialTexture(child.texture);
        if (index !== undefined) {
          const spec = child.texture;
          texture = undefined;
          extraTexture = index;
          color = undefined;
          uvs = p.uvs !== undefined && p.texture !== undefined ? (uvsOfPart(p) ?? []).map((face) => ownUvs(face, spec)) : generatedUvs(p, spec);
        }
      }
      const part: MeshPartDraft = {
        name,
        faces,
        color,
        opacity: p.opacity,
        texture,
        uvs,
        tag,
        group,
      };
      const done = flatPart(part);
      parts.push(done);
      if (extraTexture !== undefined) deferred.push({ part: done, extra: extraTexture });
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

  // the extra textures follow the models' own in the output, and each part that takes one gets its index now
  const extraBase = textures.length;
  for (const d of deferred) d.part.texture = extraBase + d.extra;
  textures.push(...extra);

  const cuts: CutReport = {
    openings: openings.length,
    cut: cutInto.size,
    through: throughWall.size,
    skewed: [...skewed].filter((o) => !cutInto.has(o)).length,
    curved: [...curvedNear].filter((o) => !cutInto.has(o) && !skewed.has(o)).length,
    outlined: openings.filter((o) => o.outline && cutInto.has(o) && !boxFallback.has(o)).length,
    frontOutlined: openings.filter((o) => o.fromModel && o.outline && cutInto.has(o) && !boxFallback.has(o)).length,
    unread: openings.filter((o) => o.unread).length,
    outlineFailed: boxFallback.size,
  };
  if (cuts.frontOutlined) {
    warnings.push(
      `${cuts.frontOutlined} door${cuts.frontOutlined === 1 ? "" : "s"} or window${cuts.frontOutlined === 1 ? "" : "s"} with no cut-out shape ${cuts.frontOutlined === 1 ? "is" : "are"} cut by the front outline of ${cuts.frontOutlined === 1 ? "its" : "their"} model, as Sweet Home 3D cuts them`,
    );
  }
  const file: MeshFile = {
    parts,
    skipped,
    frame: { mm: 1, yUp: false },
    // ceilings come in on a hidden class, so the home is seen into from above as Sweet Home 3D's aerial view shows it
    ...(parts.some((p) => p.tag === "Ceilings") ? { hiddenTags: ["Ceilings"] } : {}),
    textures: textures.length ? textures : undefined,
    warnings: warnings.length ? warnings : undefined,
  };
  return { file, cuts };
}
