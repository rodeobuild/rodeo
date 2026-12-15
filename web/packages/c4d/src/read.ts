// The Cinema 4D scene file (.c4d): its header, the release that saved it, the object list with the polygon
// meshes the file holds, read from the HyperFile chunk tree (c4dWalk.ts). Written by Rodeo from the bytes of
// public sample scenes (the Maxon-Computer Python and C++ SDK examples and the DevKitchen 2018 and Coburg 2021
// scenes, Apache-2.0 or CC-BY-ND-4.0 for local testing only). No open-source reader of the modern HyperFile
// was found, and no code was copied from one.
//
// The header (bytes 0 to 7 the magic "QC4DC4D6", bytes 8 to 11 the release as release*1000 + build, byte 30 a
// level byte) is read as before. The objects: a START chunk whose first INT32 is 5100 (Opolygon) and whose
// name follows as a STRING. Its polygon data is in the chunk after it: a Tpoint chunk (5600) holding three
// arrays of doubles (x, y, z, one value per point), and a Tpolygon chunk (5604) holding four INT32 arrays
// (a, b, c, d, one value per polygon, c == d for a triangle). A polygon is two triangles (a, b, c) and (a, c, d).
//
// What is not read yet, and is counted in `skipped`: primitives and generators (their size is a parameter,
// not a mesh), splines, lights, cameras, and polygon objects whose point or polygon arrays are missing. The
// object's stored matrix (a MATRIX value) is read by c4dWalk but not applied: for the bridge sample its offset
// does not match the preview JPEG (the preview puts the second box at x of about 300, where the points already
// sit), so the points are placed as stored. Units: centimetres, which Cinema 4D uses by default; y up.

import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { C4dWalkError, findChunk, walkC4d, type C4dItem, type C4dNode } from "./c4dWalk.ts";
import { c4dPrimitives, placePoint, primitiveTris, type C4dParams } from "./c4dPrimitives.ts";
import { c4dMaterials, c4dWrapperColours } from "./c4dMaterials.ts";
import { flatFaces, faceCount } from "@rodeo.build/format";

const flagValue = (p: C4dParams, id: number) => {
  const v = p.get(id);
  return typeof v === "number" && v !== 0;
};

/** The header fields this reader reads. */
export interface C4dHeader {
  /** the release number as the file has it: release*1000 + build (or year*1000 + build from 2026) */
  release: number;
  /** the release as text, e.g. "R20.029" or "2026.400" */
  version: string;
  /** the level byte at offset 30: 1 in R12, 2 from R13 on */
  level: number;
}

const MAGIC = "QC4DC4D6";
const OPOLYGON = 5100;
const TPOINT = 5600;
const TPOLYGON = 5604;

/** The release as text: R12.036 before 2026's build numbers, then the year and build (2026.400). */
export function c4dVersion(release: number): string {
  const major = Math.floor(release / 1000);
  const build = String(release % 1000).padStart(3, "0");
  return release < 100000 ? `R${major}.${build}` : `${major}.${build}`;
}

/** The header of a Cinema 4D file, or null when the bytes are not one (no "QC4DC4D6" magic and 32 bytes). */
export function c4dHeader(bytes: Uint8Array): C4dHeader | null {
  if (bytes.length < 32) return null;
  for (let i = 0; i < MAGIC.length; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return null;
  const release = ((bytes[8] << 24) | (bytes[9] << 16) | (bytes[10] << 8) | bytes[11]) >>> 0;
  return { release, version: c4dVersion(release), level: bytes[30] };
}

/** One polygon object the file holds, with its points and polygons as the file stores them. */
export interface C4dPolygonObject {
  name: string;
  /** the object's position in the object list (its start offset in the file) */
  at: number;
  /** the start offset of the wrapper (5154) chunk the object sits in, or -1 when none */
  wrapper: number;
  points: [number, number, number][];
  /** each polygon's four point indices (a, b, c, d); c == d for a triangle */
  polygons: [number, number, number, number][];
}

/** Finds the polygon objects of a walked scene, or counts the ones it cannot read. */
export function c4dPolygonObjects(root: C4dNode, bytes: Uint8Array): { objects: C4dPolygonObject[]; unread: number } {
  const objects: C4dPolygonObject[] = [];
  let unread = 0;
  const visit = (parent: C4dNode, wrapper: number) => {
    parent.children.forEach((node, k) => {
      const first = node.items[0];
      if (first && first.kind === "i32" && first.value === OPOLYGON) {
        const name = node.items.find((x): x is Extract<C4dItem, { kind: "str" }> => x.kind === "str")?.text ?? "";
        const next = parent.children[k + 1];
        const pointChunk = next ? findChunk(next, TPOINT, 3) : null;
        const polygonChunk = next ? findChunk(next, TPOLYGON, 4) : null;
        if (!pointChunk || !polygonChunk) unread++;
        else objects.push(readObject(bytes, name, node.at, pointChunk, polygonChunk, wrapper));
      }
      visit(node, node.id === 5154 ? node.at : wrapper);
    });
  };
  visit(root, -1);
  return { objects, unread };
}

function readObject(bytes: Uint8Array, name: string, at: number, pointChunk: C4dNode, polygonChunk: C4dNode, wrapper: number): C4dPolygonObject {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const arrays = (chunk: C4dNode) => chunk.items.filter((x): x is Extract<C4dItem, { kind: "array" }> => x.kind === "array");
  const pa = arrays(pointChunk).slice(0, 3);
  const ga = arrays(polygonChunk).slice(0, 4);
  const count = pa[0].count;
  if (pa.some((a) => a.count !== count || a.elementSize !== 8)) throw new C4dWalkError(`object ${name}: point arrays disagree`, pa[0].at);
  if (ga.some((a) => a.count !== ga[0].count || a.elementSize !== 4)) throw new C4dWalkError(`object ${name}: polygon arrays disagree`, ga[0].at);
  const points: [number, number, number][] = [];
  for (let k = 0; k < count; k++) {
    points.push([
      dv.getFloat64(pa[0].dataAt + 8 * k, false),
      dv.getFloat64(pa[1].dataAt + 8 * k, false),
      dv.getFloat64(pa[2].dataAt + 8 * k, false),
    ]);
  }
  const polygons: [number, number, number, number][] = [];
  for (let k = 0; k < ga[0].count; k++) {
    polygons.push([
      dv.getInt32(ga[0].dataAt + 4 * k, false),
      dv.getInt32(ga[1].dataAt + 4 * k, false),
      dv.getInt32(ga[2].dataAt + 4 * k, false),
      dv.getInt32(ga[3].dataAt + 4 * k, false),
    ]);
  }
  return { name, at, wrapper, points, polygons };
}

/**
 * Reads a Cinema 4D scene's polygon objects: points in centimetres, y up, the polygons as two triangles each.
 * A file the walk cannot finish, or one with no polygon object, is refused, naming its release.
 */
export function readC4d(bytes: Uint8Array, name: string): MeshFile {
  const header = c4dHeader(bytes);
  if (!header) throw new Error(`${name} is not a Cinema 4D file (no QC4DC4D6 header).`);
  const fbx = "Export FBX from Cinema 4D, then import that.";
  let walk;
  try {
    walk = walkC4d(bytes);
  } catch (e) {
    const why = e instanceof C4dWalkError ? `${e.message} at byte ${e.at}` : (e as Error).message;
    throw new Error(`${name} is a Cinema 4D ${header.version} scene that Rodeo cannot walk yet (${why}). ${fbx}`);
  }
  const { objects, unread } = c4dPolygonObjects(walk.root, bytes);
  const prims = c4dPrimitives(walk.root);
  // each object wrapper's colour, from the material its texture tag links to (c4dMaterials.ts)
  const wrapperColour = c4dWrapperColours(walk.root, bytes, c4dMaterials(walk.root));
  if (objects.length === 0 && prims.objects.length === 0) {
    throw new Error(
      `${name} is a Cinema 4D ${header.version} scene with no polygon objects or primitives Rodeo can read (its objects are generators, deformers or empty). ${fbx}`,
    );
  }
  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  let filleted = 0;
  for (const prim of prims.objects) {
    const tris = primitiveTris(prim);
    if (!tris) {
      skipped[prim.kind.toLowerCase()] = (skipped[prim.kind.toLowerCase()] ?? 0) + 1;
      continue;
    }
    if (flagValue(prim.params, 1107)) filleted++;
    const faces = tris.map((t) => t.flatMap((p) => placePoint(p, prim)));
    const color = wrapperColour.get(prim.wrapper);
    parts.push({ name: prim.name || prim.kind, ...flatFaces(faces), ...(color ? { color } : {}) });
  }
  for (const [label, n] of prims.other) skipped[label] = (skipped[label] ?? 0) + n;
  for (const o of objects) {
    const faces: number[][] = [];
    for (const [a, b, c, d] of o.polygons) {
      const tris: [number, number, number][] = c === d ? [[a, b, c]] : [[a, b, c], [a, c, d]];
      for (const t of tris) {
        const face: number[] = [];
        for (const idx of t) {
          if (idx < 0 || idx >= o.points.length) throw new Error(`${name}: polygon index ${idx} past ${o.points.length} points`);
          face.push(...o.points[idx]);
        }
        faces.push(face);
      }
    }
    const color = wrapperColour.get(o.wrapper);
    parts.push({ name: o.name || `Object ${o.at}`, ...flatFaces(faces), ...(color ? { color } : {}) });
  }
  if (unread > 0) skipped["polygon object"] = unread;
  // Cinema 4D's axes are left-handed (x right, y up, z away from the viewer in its front view): z is negated, and each
  // triangle's corners reversed so it still faces out, before the import's y-up turn, so right stays right and the
  // front stays the front
  for (const part of parts) {
    const xyz = new Float64Array(part.xyz.length);
    for (let k = 0; k < faceCount(part); k++) {
      const s = part.starts[k]!;
      const e = part.starts[k + 1]!;
      let w = s;
      for (let i = e - s - 3; i >= 0; i -= 3) {
        xyz[w++] = part.xyz[s + i]!;
        xyz[w++] = part.xyz[s + i + 1]!;
        xyz[w++] = -part.xyz[s + i + 2]!;
      }
    }
    part.xyz = xyz;
  }
  const warnings = filleted ? [`${filleted === 1 ? "1 cube is" : `${filleted} cubes are`} drawn without its fillet (rounded edges)`] : [];
  return { parts, skipped, frame: { mm: 10, yUp: true }, ...(warnings.length ? { warnings } : {}) };
}
