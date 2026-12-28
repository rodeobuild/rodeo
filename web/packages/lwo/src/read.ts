// The LightWave 3D object reader (.lwo): the LightWave 5 object (LWOB), the LightWave 6 to 2015 object (LWO2) and the
// 2015+ form (LWO3, read with the LWO2 rules: its IFF layout is the same, but no LWO3 sample has been read yet, so the
// import says so). Specification: NewTek's "LightWave 3D Object File Format" (LWO2 and LWOB; mirrors on paulbourke.net
// and in the LightWave SDK documentation). Read from that spec and checked against the bytes of public sample files
// (assimp's test models, BSD); no code is taken from assimp or three.js's LWOLoader.
//
// A file is an IFF FORM: "FORM", a big-endian length, a type (LWOB, LWO2 or LWO3), then chunks of a 4-character id, a
// length and the data, padded to an even length. Top-level chunk lengths are 4 bytes; a surface's, a texture block's and
// a clip's sub-chunks have 2-byte lengths. In LWO2 each LAYR starts a layer, whose points and polygons are its own
// (vertex numbers restart at 0 in every layer). A part is one surface on one layer.
//
// Polygons: FACE comes in as triangles (a fan when convex, earcut when not). Subdivision patches (PTCH, SUBD) come in as
// their cage, with a warning. Curves, bones and metaballs (CURV, BONE, MBAL) and LWOB detail polygons (a negative surface
// index) are counted in `skipped` and not drawn. UVs are the VMAP TXUV named by a surface's image block (PROJ 5), with
// the VMAD overrides for each polygon; a texture's image comes from the CLIP's STIL path, by base name in `files`.
//
// Axes: LightWave is left-handed, y up, z forward (into the screen), in metres. Each point is written with z negated and
// each triangle's corners reversed, so the parts are right-handed and still y up; frame { mm: 1000, yUp: true } then turns
// them to z up, as a reader does for every y-up file, and the total is a change of axes with no mirror image. The layer
// pivots are not applied: in the public hierarchy samples the same points sit under two different pivots (see docs/formats/lwo.md).

import { SMOOTH_MAX_FACES, smoothLevels, subdivideMesh } from "@rodeo.build/geom/subdivide";
import earcut from "earcut";
import { baseKey, type MeshModel, type MeshTexture, type MeshPartDraft, flatPart } from "@rodeo.build/format";
import { pictureOf } from "@rodeo.build/codecs";

type Vec = [number, number, number];
type Uv = [number, number];

/** A cursor over one chunk's bytes: big-endian fields, a VX index and a null-ended string padded to an even length. */
class Bin {
  pos: number;
  private readonly dv: DataView;
  private readonly u8: Uint8Array;
  readonly end: number;
  constructor(bytes: Uint8Array, start: number, end: number) {
    this.u8 = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = start;
    this.end = end;
  }
  left(): number {
    return this.end - this.pos;
  }
  private need(n: number): void {
    if (this.pos + n > this.end) throw new RangeError("chunk cut short");
  }
  u8v(): number {
    this.need(1);
    return this.u8[this.pos++] ?? 0;
  }
  u16(): number {
    this.need(2);
    const v = this.dv.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  i16(): number {
    this.need(2);
    const v = this.dv.getInt16(this.pos);
    this.pos += 2;
    return v;
  }
  f32(): number {
    this.need(4);
    const v = this.dv.getFloat32(this.pos);
    this.pos += 4;
    return v;
  }
  id(): string {
    this.need(4);
    const s = ascii(this.u8, this.pos, 4);
    this.pos += 4;
    return s;
  }
  /** a VX index: two bytes, or four when the first byte is 0xFF (the low 24 bits then hold it) */
  vx(): number {
    this.need(2);
    if (this.u8[this.pos] === 0xff) {
      this.need(4);
      const v = this.dv.getUint32(this.pos) & 0xffffff;
      this.pos += 4;
      return v;
    }
    const v = this.dv.getUint16(this.pos);
    this.pos += 2;
    return v;
  }
  /** a null-ended string; the string and its null are padded to an even length */
  s0(): string {
    const start = this.pos;
    let e = start;
    while (e < this.end && this.u8[e] !== 0) e++;
    const s = new TextDecoder("utf-8").decode(this.u8.subarray(start, e));
    const len = Math.min(e + 1, this.end) - start;
    this.pos = Math.min(start + len + (len & 1), this.end);
    return s;
  }
  vec(): Vec {
    return [this.f32(), this.f32(), this.f32()];
  }
}

function ascii(bytes: Uint8Array, at: number, n: number): string {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[at + i] ?? 0);
  return s;
}

interface Chunk {
  id: string;
  at: number;
  end: number;
}

/** The chunks between `start` and `end`: 4-byte lengths at the top level, 2-byte lengths inside a surface, block or clip. */
function chunksOf(bytes: Uint8Array, start: number, end: number, wide: boolean): Chunk[] {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Chunk[] = [];
  const hdr = wide ? 8 : 6;
  let p = start;
  while (p + hdr <= end) {
    const id = ascii(bytes, p, 4);
    const size = wide ? dv.getUint32(p + 4) : dv.getUint16(p + 4);
    const at = p + hdr;
    const stop = Math.min(at + size, end);
    out.push({ id, at, end: stop });
    p = at + size + (size & 1);
  }
  return out;
}

interface Poly {
  /** FACE, PTCH, SUBD, CURV, BONE or MBAL (LWOB polygons are FACE) */
  type: string;
  /** the point numbers, in the layer's own numbering */
  verts: number[];
  /** LWOB: the signed surface index, 1-based; negative for a detail polygon */
  surface?: number;
  /** a piece of a smoothed patch: the polygon it came from and its corners' (u, v) */
  src?: number;
  uv?: readonly number[];
}

interface Layer {
  num: number;
  name: string;
  points: Vec[];
  polys: Poly[];
  /** LWO2 PTAG SURF: polygon index to TAGS index */
  polyTag: Map<number, number>;
  /** TXUV maps by name: vertex to (u, v) */
  vmap: Map<string, Map<number, Uv>>;
  /** TXUV overrides by name: "vertex:polygon" to (u, v) */
  vmad: Map<string, Map<string, Uv>>;
}

/** A texture block on a surface (LWO2 BLOK with an image): which clip, how it is projected, and the UV map it names. */
interface ImageBlock {
  channel: string;
  clip?: number;
  proj?: number;
  uvMap?: string;
}

interface Surface {
  color?: { r: number; g: number; b: number };
  opacity?: number;
  blocks: ImageBlock[];
  /** LWOB: the image a colour texture names (TIMG), not placed: LWOB texture projections are not read */
  lwobImage?: string;
}

/** Reads a LightWave object (LWOB, LWO2 or LWO3). `files` holds the sibling files the textures are found by base name. */
export function readLwo(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  if (bytes.length < 12 || ascii(bytes, 0, 4) !== "FORM") throw new Error(`${name} is not a LightWave object (no FORM)`);
  const form = ascii(bytes, 8, 4);
  if (form !== "LWOB" && form !== "LWO2" && form !== "LWO3") throw new Error(`${name} is a FORM ${form}, not a LightWave object (LWOB, LWO2 or LWO3)`);
  const lwob = form === "LWOB";
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const warnOnce = new Set<string>();
  const skip = (kind: string, n = 1): void => {
    skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  const warn = (key: string, text: string): void => {
    if (warnOnce.has(key)) return;
    warnOnce.add(key);
    warnings.push(text);
  };
  if (form === "LWO3") warn("lwo3", "LWO3 (2015+): read with the LWO2 rules; no LWO3 sample has been read yet, so its nodes and newer chunks are not checked");

  const tags: string[] = [];
  const layers: Layer[] = [];
  let hasLayr = false;
  const surfaces = new Map<string, Surface>();
  const clips = new Map<number, string>();
  let nodeTrees = 0;

  const newLayer = (num: number, layerName: string): Layer => {
    const layer: Layer = { num, name: layerName, points: [], polys: [], polyTag: new Map(), vmap: new Map(), vmad: new Map() };
    layers.push(layer);
    return layer;
  };
  let layer: Layer | null = null;
  const current = (): Layer => layer ?? (layer = newLayer(0, ""));

  const top = chunksOf(bytes, 12, Math.min(bytes.length, 8 + readU32(bytes, 4)), true);
  for (const c of top) {
    try {
      if (lwob) readLwobChunk(c);
      else readLwo2Chunk(c);
    } catch (e) {
      if (e instanceof RangeError) warn(`cut:${c.id}`, `a ${c.id} chunk is cut short and partly read`);
      else throw e;
    }
  }

  function readLwo2Chunk(c: Chunk): void {
    const b = new Bin(bytes, c.at, c.end);
    switch (c.id) {
      case "TAGS":
        while (b.left() > 0) {
          const s = b.s0();
          tags.push(s);
        }
        return;
      case "LAYR": {
        hasLayr = true;
        const num = b.u16();
        b.u16(); // flags
        b.vec(); // pivot: kept out of the points, see the header
        const layerName = b.s0();
        layer = newLayer(num, layerName);
        return;
      }
      case "PNTS":
        current().points = readPoints(b);
        return;
      case "POLS": {
        const type = b.id();
        const polys = current().polys;
        while (b.left() >= 2) {
          const n = b.u16() & 0x3ff; // the top six bits are the polygon's flags
          const verts: number[] = [];
          for (let i = 0; i < n; i++) verts.push(b.vx());
          polys.push({ type, verts });
        }
        return;
      }
      case "PTAG": {
        const type = b.id();
        if (type !== "SURF") return; // PART, SMGP and COLR tags are not read
        const tag = current().polyTag;
        while (b.left() >= 2) {
          const poly = b.vx();
          tag.set(poly, b.u16());
        }
        return;
      }
      case "VMAP": {
        const type = b.id();
        const dim = b.u16();
        const mapName = b.s0();
        if (type !== "TXUV" || dim < 2) return;
        const map = mapOf(current().vmap, mapName);
        while (b.left() >= 2 + 4 * dim) {
          const vert = b.vx();
          const vals = readFloats(b, dim);
          map.set(vert, [vals[0] ?? 0, vals[1] ?? 0]);
        }
        return;
      }
      case "VMAD": {
        const type = b.id();
        const dim = b.u16();
        const mapName = b.s0();
        if (type !== "TXUV" || dim < 2) return;
        const map = overridesOf(current().vmad, mapName);
        while (b.left() >= 4 + 4 * dim) {
          const vert = b.vx();
          const poly = b.vx();
          const vals = readFloats(b, dim);
          map.set(`${vert}:${poly}`, [vals[0] ?? 0, vals[1] ?? 0]);
        }
        return;
      }
      case "CLIP": {
        const index = b.u16() * 65536 + b.u16();
        for (const s of chunksOf(bytes, b.pos, c.end, false)) if (s.id === "STIL") clips.set(index, new Bin(bytes, s.at, s.end).s0());
        return;
      }
      case "SURF": {
        const surfName = b.s0();
        b.s0(); // the surface this one inherits from
        const surf = surfaceOf(surfName);
        for (const s of chunksOf(bytes, b.pos, c.end, false)) {
          const sb = new Bin(bytes, s.at, s.end);
          switch (s.id) {
            case "COLR":
              surf.color = { r: sb.f32(), g: sb.f32(), b: sb.f32() };
              break;
            case "TRAN": {
              const t = sb.f32();
              if (t > 0) surf.opacity = Math.max(0, 1 - t);
              break;
            }
            case "BLOK":
              surf.blocks.push(readBlock(s));
              break;
            default:
              break;
          }
        }
        return;
      }
      case "NODS":
        nodeTrees++;
        return;
      default:
        return; // BBOX, VERS, ENVL, ... are not used
    }
  }

  function readLwobChunk(c: Chunk): void {
    const b = new Bin(bytes, c.at, c.end);
    switch (c.id) {
      case "SRFS":
        while (b.left() > 0) tags.push(b.s0());
        return;
      case "PNTS":
        current().points = readPoints(b);
        return;
      case "POLS": {
        const polys = current().polys;
        while (b.left() >= 2) {
          const n = b.u16();
          const verts: number[] = [];
          for (let i = 0; i < n; i++) verts.push(b.u16());
          const surface = b.i16();
          polys.push({ type: "FACE", verts, surface });
        }
        return;
      }
      case "SURF": {
        const surfName = b.s0();
        const surf = surfaceOf(surfName);
        for (const s of chunksOf(bytes, b.pos, c.end, false)) {
          const sb = new Bin(bytes, s.at, s.end);
          switch (s.id) {
            case "COLR":
              surf.color = { r: sb.u8v() / 255, g: sb.u8v() / 255, b: sb.u8v() / 255 };
              break;
            case "TRAN": {
              const t = sb.i16() / 256;
              if (t > 0) surf.opacity = Math.max(0, 1 - t);
              break;
            }
            case "TIMG":
              surf.lwobImage = sb.s0();
              break;
            default:
              break;
          }
        }
        return;
      }
      case "CRVS":
      case "PCHS":
        skip(c.id === "CRVS" ? "curve" : "subpatch");
        return;
      default:
        return;
    }
  }

  function surfaceOf(surfName: string): Surface {
    let s = surfaces.get(surfName);
    if (!s) {
      s = { blocks: [] };
      surfaces.set(surfName, s);
    }
    return s;
  }

  /** An LWO2 texture block (BLOK): its image channel, clip, projection and UV map name. */
  function readBlock(c: Chunk): ImageBlock {
    const block: ImageBlock = { channel: "COLR" };
    for (const s of chunksOf(bytes, c.at, c.end, false)) {
      const sb = new Bin(bytes, s.at, s.end);
      switch (s.id) {
        case "IMAP":
          sb.s0(); // the ordinal
          for (const k of chunksOf(bytes, sb.pos, s.end, false)) if (k.id === "CHAN") block.channel = ascii(bytes, k.at, 4);
          break;
        case "IMAG":
          block.clip = sb.vx();
          break;
        case "PROJ":
          block.proj = sb.u16();
          break;
        case "VMAP":
          block.uvMap = sb.s0();
          break;
        default:
          break;
      }
    }
    return block;
  }

  // ---- parts -------------------------------------------------------------------------------------------------

  const byBase = new Map<string, Uint8Array>();
  for (const [path, data] of files ?? []) byBase.set(baseKey(path), data);
  const textures: MeshTexture[] = [];
  const textureOf = new Map<number, number | null>();
  const textureFor = (clip: number): number | null => {
    const known = textureOf.get(clip);
    if (known !== undefined) return known;
    const path = clips.get(clip);
    const found = path === undefined ? undefined : byBase.get(baseKey(path));
    const pic = found && path !== undefined ? pictureOf(found, path) : null;
    if (path === undefined || !found || !pic) {
      skip("texture");
      warn(`image:${clip}`, `texture image ${path ? baseKey(path) : `clip ${clip}`} is not in the files, so its surfaces are drawn plain`);
      textureOf.set(clip, null);
      return null;
    }
    const base = baseKey(path);
    const dot = base.lastIndexOf(".");
    textures.push({ name: dot > 0 ? base.slice(0, dot) : base, image: pic.image, mime: pic.mime, size: 1 });
    textureOf.set(clip, textures.length - 1);
    return textures.length - 1;
  };

  const parts: MeshPartDraft[] = [];
  const counts = { subdivision: 0, curve: 0, bone: 0, metaball: 0, detail: 0, degenerate: 0, badIndex: 0, missingUv: 0 };

  // the faces the file's subdivision patches may still have
  let room = SMOOTH_MAX_FACES;

  const surfaceNameOf = (L: Layer, poly: Poly, pi: number): string => (lwob ? tags[Math.abs(poly.surface ?? 1) - 1] ?? "Default" : tags[L.polyTag.get(poly.src ?? pi) ?? -1] ?? "Default");
  const uvOf = (L: Layer, uvMap: string, vert: number, pi: number): Uv | undefined => L.vmad.get(uvMap)?.get(`${vert}:${pi}`) ?? L.vmap.get(uvMap)?.get(vert);

  /**
   * A layer with its subdivision patches (PTCH and SUBD polygons, which the file says are smooth surfaces) subdivided
   * two levels, as LightWave shows them by default, their other polygons as they are; creases' weight maps are not read.
   * Past the file's face budget the patches stay their cage.
   */
  const smoothed = (L: Layer): Layer => {
    const patch = (poly: Poly): boolean => (poly.type === "PTCH" || poly.type === "SUBD") && poly.verts.length >= 3 && poly.verts.every((v) => v < L.points.length);
    const of: number[] = [];
    L.polys.forEach((poly, pi) => {
      if (patch(poly)) of.push(pi);
    });
    if (!of.length) return L;
    const sides = of.reduce((n, pi) => n + L.polys[pi].verts.length, 0);
    const levels = smoothLevels(sides, 2, room);
    if (!levels) {
      counts.subdivision += of.length;
      return L;
    }
    room -= sides * 4 ** (levels - 1);
    // each patch's corners' (u, v), in the map its surface's picture is projected by
    let mapped = false;
    const uvs = of.map((pi) => {
      const block = surfaces.get(surfaceNameOf(L, L.polys[pi], pi))?.blocks.find((b) => b.channel === "COLR" && b.clip !== undefined);
      const uvMap = block?.proj === 5 ? block.uvMap : undefined;
      return L.polys[pi].verts.flatMap((v) => {
        if (uvMap === undefined || !L.vmap.has(uvMap)) return [0, 0];
        mapped = true;
        const at = uvOf(L, uvMap, v, pi);
        if (!at) counts.missingUv++;
        return [at?.[0] ?? 0, at?.[1] ?? 0];
      });
    });
    const fine = subdivideMesh({ points: L.points, faces: of.map((pi) => L.polys[pi].verts), creases: [], corners: [], keepCorners: true, uvs: mapped ? uvs : null }, levels);
    const offset = L.points.length;
    const pieces: Poly[][] = of.map(() => []);
    fine.faces.forEach((f, k) => {
      const from = fine.from[k];
      pieces[from].push({ type: "FACE", verts: f.map((v) => offset + v), surface: L.polys[of[from]].surface, src: of[from], ...(fine.uvs ? { uv: fine.uvs[k] } : {}) });
    });
    let next = 0;
    const polys: Poly[] = [];
    L.polys.forEach((poly, pi) => {
      if (of[next] === pi) for (const piece of pieces[next++]) polys.push(piece);
      else polys.push({ ...poly, src: pi });
    });
    // the new points go after the layer's own, which its other polygons keep
    return { ...L, points: L.points.concat(fine.points as Vec[]), polys };
  };

  layers.forEach((layer) => {
    const L = smoothed(layer);
    const group = hasLayr ? L.name || String(L.num) : undefined;
    const placed = new Map<string, { texture: number; uvMap: string } | null>();
    const partOf = new Map<string, MeshPartDraft>();
    L.polys.forEach((poly, pi) => {
      if (poly.type === "CURV") return void counts.curve++;
      if (poly.type === "BONE") return void counts.bone++;
      if (poly.type === "MBAL") return void counts.metaball++;
      if (lwob && (poly.surface ?? 1) < 0) return void counts.detail++;
      if (poly.verts.length < 3) return void counts.degenerate++;
      if (poly.verts.some((v) => v >= L.points.length)) return void counts.badIndex++;
      const corners = poly.verts.map((v) => L.points[v] as Vec);
      const tris = triangulate(corners);
      if (tris.length === 0) return void counts.degenerate++;

      const surfaceName = surfaceNameOf(L, poly, pi);
      let part = partOf.get(surfaceName);
      if (!part) {
        const surf = surfaces.get(surfaceName);
        part = { name: surfaceName, faces: [], ...(group !== undefined ? { group } : {}), ...(surf?.color ? { color: surf.color } : {}), ...(surf?.opacity !== undefined ? { opacity: surf.opacity } : {}) };
        partOf.set(surfaceName, part);
        parts.push(part);
        placed.set(surfaceName, placeImage(surf, L));
      }
      const place = placed.get(surfaceName) ?? null;
      for (const [a, b, c] of tris) {
        // reflected to right-handed: z negated, and the corners taken in the other order so each face stays outward
        const order = [a, c, b];
        const face: number[] = [];
        for (const k of order) {
          const p = corners[k] as Vec;
          face.push(p[0], p[1], -p[2]);
        }
        part.faces.push(face);
        if (place) {
          const uv: number[] = [];
          for (const k of order) {
            const vert = poly.verts[k] as number;
            const at: Uv | undefined = poly.uv ? [poly.uv[2 * k], poly.uv[2 * k + 1]] : uvOf(L, place.uvMap, vert, poly.src ?? pi);
            if (!at) counts.missingUv++;
            uv.push(at?.[0] ?? 0, at?.[1] ?? 0);
          }
          (part.uvs ??= []).push(uv);
          part.texture = place.texture;
        }
      }
    });
  });

  /** A surface's colour image, placed on a layer when the image is projected by UV and the layer holds its map. */
  function placeImage(surf: Surface | undefined, L: Layer): { texture: number; uvMap: string } | null {
    if (lwob) {
      if (surf?.lwobImage) {
        skip("texture");
        warn("lwob-texture", "LWOB textures (TIMG) are not placed: their projections are not read, so their surfaces are drawn plain");
      }
      return null;
    }
    const block = surf?.blocks.find((b) => b.channel === "COLR" && b.clip !== undefined);
    if (!block || block.clip === undefined) return null;
    if (block.proj !== 5 || block.uvMap === undefined) {
      skip("texture");
      warn("proj", "a surface's image is projected by a mode this reader does not place (only UV, PROJ 5, is), so its surfaces are drawn plain");
      return null;
    }
    if (!L.vmap.has(block.uvMap)) {
      skip("texture");
      warn(`map:${block.uvMap}`, `a surface's image uses the UV map ${block.uvMap}, which its layer does not hold, so its surfaces are drawn plain`);
      return null;
    }
    const texture = textureFor(block.clip);
    return texture === null ? null : { texture, uvMap: block.uvMap };
  }

  if (counts.subdivision) skip("smooth mesh kept as its cage");
  if (counts.missingUv) warn("uv-missing", `${counts.missingUv} corners have no UV in their map, so they take (0, 0)`);
  if (counts.curve) skip("curve", counts.curve);
  if (counts.bone) skip("bone", counts.bone);
  if (counts.metaball) skip("metaball", counts.metaball);
  if (counts.detail) {
    skip("detail polygon", counts.detail);
    warn("detail", "LWOB detail polygons (a negative surface index) are not drawn: their use is not confirmed");
  }
  if (counts.degenerate) skip("degenerate polygon", counts.degenerate);
  if (counts.badIndex) skip("polygon with a bad point index", counts.badIndex);
  if (nodeTrees) warn("nods", `${nodeTrees} surface node trees (NODS) are not read; their surfaces keep the plain colour`);

  return {
    parts: parts.map(flatPart),
    skipped,
    frame: { mm: 1000, yUp: true },
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

function readU32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) * 0x1000000 + ((bytes[at + 1] ?? 0) << 16) + ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0)) >>> 0;
}

function readPoints(b: Bin): Vec[] {
  const out: Vec[] = [];
  while (b.left() >= 12) out.push(b.vec());
  return out;
}

function readFloats(b: Bin, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(b.f32());
  return out;
}

function mapOf(maps: Map<string, Map<number, Uv>>, name: string): Map<number, Uv> {
  let m = maps.get(name);
  if (!m) {
    m = new Map();
    maps.set(name, m);
  }
  return m;
}

function overridesOf(maps: Map<string, Map<string, Uv>>, name: string): Map<string, Uv> {
  let m = maps.get(name);
  if (!m) {
    m = new Map();
    maps.set(name, m);
  }
  return m;
}

/**
 * The triangles of a polygon, as corner indices into it. A convex polygon is fanned from its first corner; any other
 * is cut by earcut in the plane of its Newell normal. Each triangle is turned to face the polygon's normal.
 */
function triangulate(pts: readonly Vec[]): [number, number, number][] {
  const n = pts.length;
  const normal = newell(pts);
  const len = Math.hypot(normal[0], normal[1], normal[2]);
  if (len < 1e-12) return [];
  const N = [normal[0] / len, normal[1] / len, normal[2] / len];
  let convex = true;
  for (let i = 0; i < n && convex; i++) {
    const a = pts[i] as Vec;
    const b = pts[(i + 1) % n] as Vec;
    const c = pts[(i + 2) % n] as Vec;
    const e1 = sub(b, a);
    const e2 = sub(c, b);
    if (dot(cross(e1, e2), N) < -1e-12 * (len + 1)) convex = false;
  }
  if (convex) {
    const out: [number, number, number][] = [];
    for (let i = 1; i + 1 < n; i++) out.push([0, i, i + 1]);
    return out;
  }
  const k = Math.abs(N[0]) >= Math.abs(N[1]) && Math.abs(N[0]) >= Math.abs(N[2]) ? 0 : Math.abs(N[1]) >= Math.abs(N[2]) ? 1 : 2;
  const [u, v] = k === 0 ? [1, 2] : k === 1 ? [2, 0] : [0, 1];
  const flat: number[] = [];
  for (const p of pts) flat.push(p[u as 0 | 1 | 2], p[v as 0 | 1 | 2]);
  const idx = earcut(flat, null, 2);
  const out: [number, number, number][] = [];
  for (let i = 0; i + 2 < idx.length; i += 3) {
    let a = idx[i] as number;
    let b = idx[i + 1] as number;
    const c = idx[i + 2] as number;
    const t = cross(sub(pts[b] as Vec, pts[a] as Vec), sub(pts[c] as Vec, pts[a] as Vec));
    if (dot(t, N) < 0) [a, b] = [b, a];
    out.push([a, b, c]);
  }
  return out;
}

function newell(pts: readonly Vec[]): Vec {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i] as Vec;
    const q = pts[(i + 1) % pts.length] as Vec;
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return [x, y, z];
}

function sub(a: Vec, b: Vec): Vec {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec, b: Vec): Vec {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vec, b: readonly number[]): number {
  return a[0] * (b[0] ?? 0) + a[1] * (b[1] ?? 0) + a[2] * (b[2] ?? 0);
}
