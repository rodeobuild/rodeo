// The MagicaVoxel reader (.vox): the voxel model file of Ephtracy's MagicaVoxel, versions 150 and 200. Read from the
// published MagicaVoxel-file-format-vox.txt (ephtracy/voxel-model, MIT, dated 10/18/2016) and its extension notes
// (MagicaVoxel-file-format-vox-extension.txt, the 2.0 scene graph); no code is taken from another reader.
//
// A file is a RIFF-style chunk tree: "VOX " and an int32 version, then MAIN holding the other chunks. Each chunk is its
// id, an int32 content length, an int32 child length, the content and then the children. SIZE gives a model's size and
// the XYZI chunk after it lists its voxels (x, y, z, colour index, one byte each). The RGBA chunk is the palette: entry
// i-1 is colour index i (the spec's palette[i + 1] = entry i), and without it the spec's default palette is used.
// Version 200 adds the scene graph: nTRN (a transform, with _r a packed rotation byte and _t a translation, of frame 0),
// nGRP (a group of children) and nSHP (a shape: model ids). Without a scene graph, each model is placed at the origin.
// MATL (and the version 150 MATT), LAYR, rOBJ, rCAM, NOTE and IMAP are counted in `skipped` and not used.
//
// Voxels are placed in one grid: a voxel's cube is the unit cube at its cell. A model's cell centre is taken as
// size / 2 rounded down on each axis, so a placed model is turned about its centre (the spec does not say where the
// centre is; this is the usual convention, see docs/formats/vox.md). Only the faces between a filled cell and an empty
// one are emitted, across all placed models together. Coplanar faces of one colour are merged into rectangles (greedy
// meshing); with merge off, each face is a unit square. Each face is two triangles.
//
// Axes: MagicaVoxel is z up, right-handed, one voxel is one unit, so the points are not turned: `frame` is z up with a
// voxel a metre (Rodeo's import asks the unit; its converter takes this).

import { flatPart, type MeshModel, type MeshPartDraft } from "@rodeo.build/format";

const SHIFT = 1 << 15;
const STRIDE = 1 << 16;
const cellKey = (x: number, y: number, z: number) => ((x + SHIFT) * STRIDE + (y + SHIFT)) * STRIDE + (z + SHIFT);
const cellOf = (k: number): [number, number, number] => {
  const z = (k % STRIDE) - SHIFT;
  const y = (Math.floor(k / STRIDE) % STRIDE) - SHIFT;
  const x = Math.floor(k / (STRIDE * STRIDE)) - SHIFT;
  return [x, y, z];
};

/** the spec's default palette: 0xAABBGGRR per colour index, index 0 unused */
const DEFAULT_PALETTE: number[] = [
  0x00000000, 0xffffffff, 0xffccffff, 0xff99ffff, 0xff66ffff, 0xff33ffff, 0xff00ffff, 0xffffccff,
  0xffccccff, 0xff99ccff, 0xff66ccff, 0xff33ccff, 0xff00ccff, 0xffff99ff, 0xffcc99ff, 0xff9999ff,
  0xff6699ff, 0xff3399ff, 0xff0099ff, 0xffff66ff, 0xffcc66ff, 0xff9966ff, 0xff6666ff, 0xff3366ff,
  0xff0066ff, 0xffff33ff, 0xffcc33ff, 0xff9933ff, 0xff6633ff, 0xff3333ff, 0xff0033ff, 0xffff00ff,
  0xffcc00ff, 0xff9900ff, 0xff6600ff, 0xff3300ff, 0xff0000ff, 0xffffffcc, 0xffccffcc, 0xff99ffcc,
  0xff66ffcc, 0xff33ffcc, 0xff00ffcc, 0xffffcccc, 0xffcccccc, 0xff99cccc, 0xff66cccc, 0xff33cccc,
  0xff00cccc, 0xffff99cc, 0xffcc99cc, 0xff9999cc, 0xff6699cc, 0xff3399cc, 0xff0099cc, 0xffff66cc,
  0xffcc66cc, 0xff9966cc, 0xff6666cc, 0xff3366cc, 0xff0066cc, 0xffff33cc, 0xffcc33cc, 0xff9933cc,
  0xff6633cc, 0xff3333cc, 0xff0033cc, 0xffff00cc, 0xffcc00cc, 0xff9900cc, 0xff6600cc, 0xff3300cc,
  0xff0000cc, 0xffffff99, 0xffccff99, 0xff99ff99, 0xff66ff99, 0xff33ff99, 0xff00ff99, 0xffffcc99,
  0xffcccc99, 0xff99cc99, 0xff66cc99, 0xff33cc99, 0xff00cc99, 0xffff9999, 0xffcc9999, 0xff999999,
  0xff669999, 0xff339999, 0xff009999, 0xffff6699, 0xffcc6699, 0xff996699, 0xff666699, 0xff336699,
  0xff006699, 0xffff3399, 0xffcc3399, 0xff993399, 0xff663399, 0xff333399, 0xff003399, 0xffff0099,
  0xffcc0099, 0xff990099, 0xff660099, 0xff330099, 0xff000099, 0xffffff66, 0xffccff66, 0xff99ff66,
  0xff66ff66, 0xff33ff66, 0xff00ff66, 0xffffcc66, 0xffcccc66, 0xff99cc66, 0xff66cc66, 0xff33cc66,
  0xff00cc66, 0xffff9966, 0xffcc9966, 0xff999966, 0xff669966, 0xff339966, 0xff009966, 0xffff6666,
  0xffcc6666, 0xff996666, 0xff666666, 0xff336666, 0xff006666, 0xffff3366, 0xffcc3366, 0xff993366,
  0xff663366, 0xff333366, 0xff003366, 0xffff0066, 0xffcc0066, 0xff990066, 0xff660066, 0xff330066,
  0xff000066, 0xffffff33, 0xffccff33, 0xff99ff33, 0xff66ff33, 0xff33ff33, 0xff00ff33, 0xffffcc33,
  0xffcccc33, 0xff99cc33, 0xff66cc33, 0xff33cc33, 0xff00cc33, 0xffff9933, 0xffcc9933, 0xff999933,
  0xff669933, 0xff339933, 0xff009933, 0xffff6633, 0xffcc6633, 0xff996633, 0xff666633, 0xff336633,
  0xff006633, 0xffff3333, 0xffcc3333, 0xff993333, 0xff663333, 0xff333333, 0xff003333, 0xffff0033,
  0xffcc0033, 0xff990033, 0xff660033, 0xff330033, 0xff000033, 0xffffff00, 0xffccff00, 0xff99ff00,
  0xff66ff00, 0xff33ff00, 0xff00ff00, 0xffffcc00, 0xffcccc00, 0xff99cc00, 0xff66cc00, 0xff33cc00,
  0xff00cc00, 0xffff9900, 0xffcc9900, 0xff999900, 0xff669900, 0xff339900, 0xff009900, 0xffff6600,
  0xffcc6600, 0xff996600, 0xff666600, 0xff336600, 0xff006600, 0xffff3300, 0xffcc3300, 0xff993300,
  0xff663300, 0xff333300, 0xff003300, 0xffff0000, 0xffcc0000, 0xff990000, 0xff660000, 0xff330000,
  0xff0000ee, 0xff0000dd, 0xff0000bb, 0xff0000aa, 0xff000088, 0xff000077, 0xff000055, 0xff000044,
  0xff000022, 0xff000011, 0xff00ee00, 0xff00dd00, 0xff00bb00, 0xff00aa00, 0xff008800, 0xff007700,
  0xff005500, 0xff004400, 0xff002200, 0xff001100, 0xffee0000, 0xffdd0000, 0xffbb0000, 0xffaa0000,
  0xff880000, 0xff770000, 0xff550000, 0xff440000, 0xff220000, 0xff110000, 0xffeeeeee, 0xffdddddd,
  0xffbbbbbb, 0xffaaaaaa, 0xff888888, 0xff777777, 0xff555555, 0xff444444, 0xff222222, 0xff111111,
];

interface Chunk {
  id: string;
  start: number;
  end: number;
  children: Chunk[];
}

interface Model {
  size: [number, number, number];
  voxels: number[]; // x, y, z, colour index, four per voxel
}

interface NodeT {
  kind: "trn" | "grp" | "shp";
  children: number[];
  frame?: { r: number[]; t: [number, number, number] };
  models?: number[];
  /** an nTRN's _hidden, and the layer it is on */
  hidden?: boolean;
  layer?: number;
}

/** a packed rotation byte (spec's ROTATION type): the row-major matrix with one signed 1 per row */
function rotation(r: number): number[] {
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const r0 = r & 3;
  const r1 = (r >> 2) & 3;
  const r2 = 3 - r0 - r1;
  const s0 = r & (1 << 4) ? -1 : 1;
  const s1 = r & (1 << 5) ? -1 : 1;
  const s2 = r & (1 << 6) ? -1 : 1;
  m[0 * 3 + r0] = s0;
  m[1 * 3 + r1] = s1;
  m[2 * 3 + r2] = s2;
  return m;
}

function mulRot(a: number[], b: number[]): number[] {
  const out = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += a[i * 3 + k]! * b[k * 3 + j]!;
      out[i * 3 + j] = s;
    }
  return out;
}

export function readVox(bytes: Uint8Array, name: string, _files?: ReadonlyMap<string, Uint8Array>, merge = true): MeshModel {
  if (bytes.byteLength < 20 || String.fromCharCode(...bytes.subarray(0, 4)) !== "VOX ") throw new Error("not a MagicaVoxel file: it does not start VOX");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getInt32(4, true);
  if (version !== 150 && version !== 200) throw new Error(`MagicaVoxel version ${version} is not read: 150 and 200`);

  const id4 = (p: number) => String.fromCharCode(bytes[p]!, bytes[p + 1]!, bytes[p + 2]!, bytes[p + 3]!);
  const chunksIn = (start: number, end: number): Chunk[] => {
    const out: Chunk[] = [];
    let p = start;
    while (p + 12 <= end) {
      const id = id4(p);
      const n = dv.getInt32(p + 4, true);
      const m = dv.getInt32(p + 8, true);
      const cs = p + 12;
      const ce = cs + n;
      if (n < 0 || m < 0 || ce + m > end) throw new Error(`the ${id} chunk runs past the end of the file`);
      out.push({ id, start: cs, end: ce, children: m ? chunksIn(ce, ce + m) : [] });
      p = ce + m;
    }
    return out;
  };
  const top = chunksIn(8, bytes.byteLength);
  const main = top.find((c) => c.id === "MAIN");
  if (!main) throw new Error("the MagicaVoxel file has no MAIN chunk");

  const str = (p: { v: number }): string => {
    const n = dv.getInt32(p.v, true);
    p.v += 4;
    const s = new TextDecoder().decode(bytes.subarray(p.v, p.v + n));
    p.v += n;
    return s;
  };
  const dict = (p: { v: number }): Map<string, string> => {
    const out = new Map<string, string>();
    const n = dv.getInt32(p.v, true);
    p.v += 4;
    for (let i = 0; i < n; i++) {
      const k = str(p);
      out.set(k, str(p));
    }
    return out;
  };
  const i32 = (p: { v: number }): number => {
    const v = dv.getInt32(p.v, true);
    p.v += 4;
    return v;
  };

  const models: Model[] = [];
  const nodes = new Map<number, NodeT>();
  let palette: number[] | undefined;
  const skipped: Record<string, number> = {};
  const count = (k: string) => (skipped[k] = (skipped[k] ?? 0) + 1);
  let pendingSize: [number, number, number] | undefined;
  const looks = new Set<string>();
  const hiddenLayers = new Set<number>();
  let packFrames = 0;
  for (const c of main.children) {
    const p = { v: c.start };
    switch (c.id) {
      case "PACK":
        // the models of an animation (0.98.2): only the first is placed, when there is no scene graph
        packFrames = dv.getInt32(c.start, true);
        break;
      case "SIZE":
        pendingSize = [dv.getInt32(c.start, true), dv.getInt32(c.start + 4, true), dv.getInt32(c.start + 8, true)];
        break;
      case "XYZI": {
        if (!pendingSize) throw new Error("an XYZI chunk has no SIZE before it");
        // only the voxels the chunk holds: four bytes each after its count, so every byte read is in the file
        const n = Math.min(dv.getInt32(c.start, true), Math.floor((c.end - c.start - 4) / 4));
        const voxels: number[] = [];
        for (let i = 0; i < n; i++) {
          const q = c.start + 4 + i * 4;
          voxels.push(bytes[q]!, bytes[q + 1]!, bytes[q + 2]!, bytes[q + 3]!);
        }
        models.push({ size: pendingSize, voxels });
        pendingSize = undefined;
        break;
      }
      case "RGBA": {
        palette = [];
        for (let i = 0; i < 256; i++) {
          const q = c.start + i * 4;
          palette.push(bytes[q]! | (bytes[q + 1]! << 8) | (bytes[q + 2]! << 16) | (bytes[q + 3]! << 24));
        }
        break;
      }
      case "nTRN": {
        const id = i32(p);
        const attrs = dict(p);
        const child = i32(p);
        i32(p); // reserved
        const layer = i32(p);
        const frames = i32(p);
        let frame: NodeT["frame"];
        for (let f = 0; f < frames; f++) {
          const d = dict(p);
          if (f === 0) {
            const r = rotation(Number(d.get("_r") ?? "4"));
            const t = (d.get("_t") ?? "0 0 0").trim().split(/\s+/).map(Number) as [number, number, number];
            frame = { r, t: [t[0] ?? 0, t[1] ?? 0, t[2] ?? 0] };
          }
        }
        nodes.set(id, { kind: "trn", children: [child], ...(frame ? { frame } : {}), hidden: attrs.get("_hidden") === "1", layer });
        break;
      }
      case "nGRP": {
        const id = i32(p);
        dict(p);
        const n = i32(p);
        const kids: number[] = [];
        for (let i = 0; i < n; i++) kids.push(i32(p));
        nodes.set(id, { kind: "grp", children: kids });
        break;
      }
      case "nSHP": {
        const id = i32(p);
        dict(p);
        const n = i32(p);
        const ms: number[] = [];
        for (let i = 0; i < n; i++) {
          ms.push(i32(p));
          dict(p);
        }
        nodes.set(id, { kind: "shp", children: [], models: ms });
        break;
      }
      case "MATL": {
        // a palette entry's material: only its colour is drawn, so metal, glass, emit and the rest are named in the notes
        i32(p);
        const type = dict(p).get("_type") ?? "_diffuse";
        if (type !== "_diffuse") looks.add(type.replace(/^_/, ""));
        break;
      }
      case "MATT": {
        // version 150's material: type 0 is diffuse, 1 metal, 2 glass, 3 emissive
        const type = dv.getInt32(c.start + 4, true);
        if (type !== 0) looks.add(["diffuse", "metal", "glass", "emit"][type] ?? `type ${type}`);
        break;
      }
      case "LAYR": {
        const layer = i32(p);
        if (dict(p).get("_hidden") === "1") hiddenLayers.add(layer);
        break;
      }
      // MagicaVoxel's render settings, camera views, palette notes and palette order: not part of the model
      case "rOBJ":
      case "rCAM":
      case "NOTE":
      case "IMAP":
        break;
      default:
        count(`${c.id.trim() || "unknown"} chunk`);
    }
  }
  if (!models.length) throw new Error("the MagicaVoxel file has no voxel model");

  // place the models: a scene graph from node 0, or each model at the origin
  const cells = new Map<number, number>();
  const place = (m: Model, A: number[], t: [number, number, number]) => {
    const cx = Math.floor(m.size[0] / 2);
    const cy = Math.floor(m.size[1] / 2);
    const cz = Math.floor(m.size[2] / 2);
    for (let i = 0; i < m.voxels.length; i += 4) {
      const x = m.voxels[i]! - cx;
      const y = m.voxels[i + 1]! - cy;
      const z = m.voxels[i + 2]! - cz;
      const wx = Math.round(A[0]! * x + A[1]! * y + A[2]! * z + t[0]);
      const wy = Math.round(A[3]! * x + A[4]! * y + A[5]! * z + t[1]);
      const wz = Math.round(A[6]! * x + A[7]! * y + A[8]! * z + t[2]);
      cells.set(cellKey(wx, wy, wz), m.voxels[i + 3]!);
    }
  };
  let placed = 0;
  const walk = (id: number, A: number[], t: [number, number, number], depth: number) => {
    if (depth > 64) throw new Error("the MagicaVoxel scene graph nests too deep");
    const n = nodes.get(id);
    if (!n) return;
    if (n.kind === "trn") {
      if (n.hidden || (n.layer !== undefined && hiddenLayers.has(n.layer))) {
        count("hidden object");
        return;
      }
      const r = n.frame?.r ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const lt = n.frame?.t ?? [0, 0, 0];
      const nA = mulRot(A, r);
      const nt: [number, number, number] = [
        A[0]! * lt[0] + A[1]! * lt[1] + A[2]! * lt[2] + t[0],
        A[3]! * lt[0] + A[4]! * lt[1] + A[5]! * lt[2] + t[1],
        A[6]! * lt[0] + A[7]! * lt[1] + A[8]! * lt[2] + t[2],
      ];
      for (const c of n.children) walk(c, nA, nt, depth + 1);
    } else if (n.kind === "grp") {
      for (const c of n.children) walk(c, A, t, depth + 1);
    } else {
      for (const mi of n.models ?? []) {
        const m = models[mi];
        if (!m) throw new Error(`a shape node places model ${mi}, but the file has ${models.length}`);
        place(m, A, t);
        placed++;
      }
    }
  };
  const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (nodes.has(0)) walk(0, I, [0, 0, 0], 0);
  if (!nodes.has(0) || placed === 0) {
    cells.clear();
    const placeAll = packFrames ? models.slice(0, 1) : models;
    if (packFrames > 1) count("animation frame");
    // with no scene graph, each model stands on the ground (z 0) about its middle, as MagicaVoxel shows it
    for (const m of placeAll) place(m, I, [0, 0, Math.floor(m.size[2] / 2)]);
  }

  // faces between a filled cell and an empty one, grouped by colour, direction and plane
  const planes = new Map<string, number[]>();
  for (const [key, c] of cells) {
    const [x, y, z] = cellOf(key);
    const at = [x, y, z];
    for (let a = 0; a < 3; a++)
      for (const s of [1, -1]) {
        const nb = [x, y, z];
        nb[a] = at[a]! + s;
        if (cells.has(cellKey(nb[0]!, nb[1]!, nb[2]!))) continue;
        const b = (a + 1) % 3;
        const d = (a + 2) % 3;
        const k = s > 0 ? at[a]! + 1 : at[a]!;
        const pk = `${c}|${a}|${s}|${k}`;
        let list = planes.get(pk);
        if (!list) {
          list = [];
          planes.set(pk, list);
        }
        list.push(at[b]!, at[d]!);
      }
  }

  const parts = new Map<number, MeshPartDraft>();
  const partFor = (c: number): MeshPartDraft => {
    let p = parts.get(c);
    if (!p) {
      const rgba = palette ? palette[c - 1] : DEFAULT_PALETTE[c];
      const r = ((rgba ?? 0) & 0xff) / 255;
      const g = (((rgba ?? 0) >> 8) & 0xff) / 255;
      const b = (((rgba ?? 0) >> 16) & 0xff) / 255;
      p = { name: `${name} colour ${c}`, faces: [], color: { r, g, b } };
      parts.set(c, p);
    }
    return p;
  };
  for (const [pk, uv] of planes) {
    const [cs, as, ss, ks] = pk.split("|");
    const c = Number(cs);
    const a = Number(as);
    const s = Number(ss);
    const k = Number(ks);
    const b = (a + 1) % 3;
    const d = (a + 2) % 3;
    const rects: [number, number, number, number][] = [];
    if (merge) {
      const has = new Set<string>();
      for (let i = 0; i < uv.length; i += 2) has.add(`${uv[i]},${uv[i + 1]}`);
      const order: [number, number][] = [];
      for (let i = 0; i < uv.length; i += 2) order.push([uv[i]!, uv[i + 1]!]);
      order.sort((p, q) => p[1]! - q[1]! || p[0]! - q[0]!);
      const done = new Set<string>();
      for (const [u, v] of order) {
        const key0 = `${u},${v}`;
        if (done.has(key0)) continue;
        let w = 1;
        while (has.has(`${u + w},${v}`) && !done.has(`${u + w},${v}`)) w++;
        let h = 1;
        const rowOk = (vv: number) => {
          for (let i = 0; i < w; i++) if (!has.has(`${u + i},${vv}`) || done.has(`${u + i},${vv}`)) return false;
          return true;
        };
        while (rowOk(v + h)) h++;
        for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) done.add(`${u + i},${v + j}`);
        rects.push([u, v, w, h]);
      }
    } else {
      for (let i = 0; i < uv.length; i += 2) rects.push([uv[i]!, uv[i + 1]!, 1, 1]);
    }
    const part = partFor(c);
    for (const [u, v, w, h] of rects) {
      const P = (uu: number, vv: number): [number, number, number] => {
        const q: [number, number, number] = [0, 0, 0];
        q[a] = k;
        q[b] = uu;
        q[d] = vv;
        return q;
      };
      const p0 = P(u, v);
      const p1 = P(u + w, v);
      const p2 = P(u + w, v + h);
      const p3 = P(u, v + h);
      const tri = (x: [number, number, number], y: [number, number, number], z: [number, number, number]) =>
        s > 0 ? [...x, ...y, ...z] : [...x, ...z, ...y];
      part.faces.push(tri(p0, p1, p2), tri(p0, p2, p3));
    }
  }

  const out = [...parts.values()].sort((p, q) => Number(p.name.split(" ").pop()) - Number(q.name.split(" ").pop()));
  if (out.length === 0) throw new Error("the MagicaVoxel file has no visible voxels");
  const warnings = looks.size ? [`${[...looks].join(", ")} materials are drawn as their plain colours`] : [];
  return { parts: out.map(flatPart), skipped, frame: { mm: 1000, yUp: false }, ...(warnings.length ? { warnings } : {}) };
}
