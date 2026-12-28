// OGC 3D Tiles (1.0 and 1.1): a tileset.json with its tiles, or one tile. Reads .b3dm (batched glTF), .i3dm (instanced
// glTF), .pnts (points), .cmpt (composite) and glTF content (.glb), and a tileset's tree: every tile's `transform` is
// applied down the tree, each leaf's content is read at its finest level (every level under refine ADD), and a nested
// tileset (a content that is another tileset.json) is walked too. Tiles are usually earth-centred (ECEF, metres): the
// model is moved so its centre sits at the origin with east, north and up along x, y and z, which is what buildings
// need to stand up. Specs: 3D Tiles 1.0 (github.com/CesiumGS/3d-tiles, specification/TileFormats) and the glTF y-up to
// z-up transform in specification/README.adoc (core-y-up-to-z-up). Draco-compressed glTF is
// decoded once its decoder is started (index.ts's readTiles3dFile does).

import { dracoLoaded, parseGltf } from "@rodeo.build/gltf";
import { CLOUD_POINTS_MAX, cloudStride, unfoldTree, type MeshCloud, type MeshPart, type MeshTexture } from "@rodeo.build/format";
import { type MeshFile } from "@rodeo.build/vwx/meshFile";
import { unzip } from "@rodeo.build/codecs";

/** a column-major 4x4 matrix */
export type Mat = number[];

/** the identity, column-major, as the spec's transform arrays are */
const I4: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** glTF's y-up to 3D Tiles' z-up: a rotation of pi/2 about x, so (x, y, z) goes to (x, -z, y) */
const Y_TO_Z: Mat = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
/** above this many metres from the origin a tile's numbers are taken as earth-centred (ECEF) */
const ECEF_MIN = 1e6;
/** instances per i3dm read; the rest are counted as skipped (each copies the model's parts) */
const INSTANCE_CAP = 2000;
/** deepest tileset nesting or composite nesting read */
const MAX_DEPTH = 32;
/** WGS 84 */
const A_AXIS = 6378137;
const E2 = 0.0066943799901413165;

interface Piece {
  parts: MeshPart[];
  points: { at: number[]; tag?: string }[];
  /** a pnts tile's points (x, y, z each, its RTC_CENTER added) and their colours, when it has them */
  cloud?: { xyz: Float64Array; rgb?: Uint8Array };
  /** the piece's matrix into the tileset's frame (ECEF or local), applied to its parts and points */
  m: Mat;
}

interface Ctx {
  files: ReadonlyMap<string, Uint8Array> | undefined;
  pieces: Piece[];
  textures: MeshTexture[];
  skipped: Record<string, number>;
  warnings: string[];
  /** the points are earth-centred: the model is moved to a local east-north-up frame at `ref` */
  geo: boolean;
  ref: number[] | undefined;
  /** the tileset says its glTF is z-up (asset.gltfUpAxis "Z"), so glTF content is not turned */
  upZ: boolean;
  depth: number;
  /** the nested tilesets being walked, by their key in `files`: one found again inside itself is not walked again */
  walking: string[];
}

function skip(ctx: Ctx, kind: string, n = 1): void {
  ctx.skipped[kind] = (ctx.skipped[kind] ?? 0) + n;
}

// ---- matrices (column-major 4x4) ----

function mul(a: Mat, b: Mat): Mat {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

function translation(x: number, y: number, z: number): Mat {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

export function applyPoint(m: Mat, x: number, y: number, z: number): number[] {
  return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

/** a rotation whose columns are the three given vectors (unit, mutually perpendicular) */
function columns(c0: number[], c1: number[], c2: number[]): Mat {
  return [c0[0], c0[1], c0[2], 0, c1[0], c1[1], c1[2], 0, c2[0], c2[1], c2[2], 0, 0, 0, 0, 1];
}

function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function unit(v: number[]): number[] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function magnitude(v: readonly number[]): number {
  return Math.hypot(v[0], v[1], v[2]);
}

// ---- WGS 84 ----

export function ecefOf(lon: number, lat: number, h: number): number[] {
  const sl = Math.sin(lat);
  const n = A_AXIS / Math.sqrt(1 - E2 * sl * sl);
  return [(n + h) * Math.cos(lat) * Math.cos(lon), (n + h) * Math.cos(lat) * Math.sin(lon), (n * (1 - E2) + h) * sl];
}

export function geodeticOf(x: number, y: number, z: number): { lon: number; lat: number } {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  for (let i = 0; i < 6; i++) {
    const sl = Math.sin(lat);
    const n = A_AXIS / Math.sqrt(1 - E2 * sl * sl);
    lat = Math.atan2(z + E2 * n * sl, p);
  }
  return { lon, lat };
}

/** the east, north and up unit vectors (ECEF) at a longitude and latitude (radians) */
function enuAxes(lon: number, lat: number): { east: number[]; north: number[]; up: number[] } {
  const sl = Math.sin(lat);
  const cl = Math.cos(lat);
  return {
    east: [-Math.sin(lon), Math.cos(lon), 0],
    north: [-sl * Math.cos(lon), -sl * Math.sin(lon), cl],
    up: [cl * Math.cos(lon), cl * Math.sin(lon), sl],
  };
}

/** ECEF to local east-north-up at `ref` (ECEF metres), as a matrix: x east, y north, z up */
export function enuMatrix(ref: number[]): Mat {
  const { lon, lat } = geodeticOf(ref[0], ref[1], ref[2]);
  const { east, north, up } = enuAxes(lon, lat);
  const d = (v: number[]) => -(v[0] * ref[0] + v[1] * ref[1] + v[2] * ref[2]);
  return [east[0], north[0], up[0], 0, east[1], north[1], up[1], 0, east[2], north[2], up[2], 0, d(east), d(north), d(up), 1];
}

/** an instance's orientation at an ECEF point: x east, y up, z = east x up (the spec's right, up and forward) */
function enuBasis(p: number[]): Mat {
  const { lon, lat } = geodeticOf(p[0], p[1], p[2]);
  const { east, up } = enuAxes(lon, lat);
  return columns(east, up, cross(east, up));
}

// ---- reading helpers ----

const decoder = new TextDecoder();

function jsonOf(bytes: Uint8Array): Record<string, unknown> {
  if (bytes.length === 0) return {};
  return JSON.parse(decoder.decode(bytes).replace(/\0+$/, "").trim() || "{}") as Record<string, unknown>;
}

const SIZES = { f32: 4, u16: 2, u8: 1 } as const;

/**
 * A count the feature table gives (INSTANCES_LENGTH, POINTS_LENGTH): a whole number, no less than zero. A fraction or a
 * negative count would read past the table's columns and push undefined, so it is cut to what the table can hold.
 */
function countOf(x: number): number {
  return Number.isNaN(x) || x < 0 ? 0 : Math.floor(x);
}

/**
 * A feature-table semantic's values from its binary section: `comps` values of `type` per item, from the byte offset
 * the table's JSON gives it, or null when the table does not hold it.
 */
function column(ft: Record<string, unknown>, name: string, dv: DataView, n: number, type: keyof typeof SIZES, comps: number): Float64Array | null {
  const spec = ft[name] as { byteOffset?: number } | undefined;
  if (!spec || typeof spec !== "object") return null;
  // a byteOffset that is not a number (a string would concatenate below) or is negative cannot be read: it runs past
  const base = Number(spec.byteOffset ?? 0);
  const size = SIZES[type];
  if (!(base >= 0) || base + n * comps * size > dv.byteLength) throw new Error(`${name} runs past the feature table`);
  const out = new Float64Array(n * comps);
  for (let i = 0; i < n * comps; i++) {
    const at = base + i * size;
    out[i] = type === "f32" ? dv.getFloat32(at, true) : type === "u16" ? dv.getUint16(at, true) : dv.getUint8(at);
  }
  return out;
}

function vec3(v: unknown): number[] | null {
  return Array.isArray(v) && v.length >= 3 ? [Number(v[0]), Number(v[1]), Number(v[2])] : null;
}

/** an oct-encoded unit vector (the spec's NORMAL_*_OCT32P: two uint16 per vector, [0, 65535] mapped to [-1, 1]) */
function octDecode(u: number, v: number): number[] {
  let x = (u / 65535) * 2 - 1;
  let y = (v / 65535) * 2 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) {
    const ox = x;
    x = (1 - Math.abs(y)) * (ox >= 0 ? 1 : -1);
    y = (1 - Math.abs(ox)) * (y >= 0 ? 1 : -1);
  }
  return unit([x, y, z]);
}

function magicOf(bytes: Uint8Array): string {
  return bytes.length >= 4 ? String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) : "";
}

/** the `count` uint32 fields after a tile's 4-byte magic (version, byteLength, the section lengths) */
function headerOf(bytes: Uint8Array, count: number): number[] {
  if (bytes.length < 4 + 4 * count) throw new Error("the tile is shorter than its header");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(dv.getUint32(4 + 4 * i, true));
  return out;
}

/** the glTF's JSON chunk, to see which extensions it uses */
function glbUsesExtension(glb: Uint8Array, ext: string): boolean {
  if (glb.length < 20) return false;
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) return false;
  const n = dv.getUint32(12, true);
  const text = decoder.decode(glb.subarray(20, 20 + n));
  return text.includes(ext);
}

// ---- paths and files ----

function dirOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** a path relative to a directory, with . and .. resolved; a URI's query or fragment is dropped */
function joinPath(dir: string, uri: string): string {
  const clean = uri.split(/[?#]/)[0].replace(/\\/g, "/");
  const parts = (clean.startsWith("/") || dir === "" ? [] : dir.split("/")).concat(clean.split("/"));
  const out: string[] = [];
  for (const p of parts) {
    if (p === "" || p === ".") continue;
    if (p === "..") out.pop();
    else out.push(p);
  }
  return out.join("/");
}

/** a file by its path within the tileset, or by its name among the files given beside it (as glTF's external files are) */
function lookup(files: ReadonlyMap<string, Uint8Array> | undefined, path: string): Uint8Array | null {
  const key = lookupKey(files, path);
  return key === null ? null : (files?.get(key) ?? null);
}

/** The key in `files` a path finds: the path as written, lower-cased, or its file name; null when none is there. */
function lookupKey(files: ReadonlyMap<string, Uint8Array> | undefined, path: string): string | null {
  if (!files) return null;
  let decoded = path;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    // a malformed escape is taken as written
  }
  const base = (decoded.split("/").pop() ?? decoded).toLowerCase();
  for (const key of [decoded, decoded.toLowerCase(), base]) if (files.get(key) !== undefined) return key;
  return null;
}

// ---- contents ----

/**
 * A parsed glTF as a piece. `m` is the piece's matrix with the glTF's own turn already in it (y-up to z-up for a flat
 * model, none for a tree, whose parts and points are z-up already): see `turnOf`.
 */
function addGltf(gltf: MeshFile, m: Mat, ctx: Ctx): void {
  for (const [k, v] of Object.entries(gltf.skipped)) skip(ctx, k, v);
  if (gltf.warnings) ctx.warnings.push(...gltf.warnings);
  const off = ctx.textures.length;
  if (gltf.textures) ctx.textures.push(...gltf.textures);
  const tex = (p: MeshPart): MeshPart => (p.texture === undefined ? p : { ...p, texture: p.texture + off });
  if (gltf.tree) {
    const parts = unfoldTree(gltf.tree).map(tex);
    const points = gltf.tree.top.points?.map((q) => ({ at: q.at, ...(q.tag !== undefined ? { tag: q.tag } : {}) })) ?? [];
    if (gltf.tree.top.lines?.length) skip(ctx, "line", gltf.tree.top.lines.length);
    ctx.pieces.push({ parts, points, m });
    // a glTF's point clouds (3D Tiles 1.1 point tiles) join the pnts tiles' cloud
    for (const c of gltf.tree.top.clouds ?? []) ctx.pieces.push({ parts: [], points: [], cloud: { xyz: c.xyz, ...(c.rgb ? { rgb: c.rgb } : {}) }, m });
    return;
  }
  ctx.pieces.push({ parts: gltf.parts.map(tex), points: [], m });
}

/** the turn a glTF's parts need before the tileset's matrix: y-up to z-up, unless the tileset says z-up or the model is a z-up tree */
function turnOf(gltf: MeshFile, ctx: Ctx): Mat {
  return gltf.tree || ctx.upZ ? I4 : Y_TO_Z;
}

function readB3dm(bytes: Uint8Array, path: string, m: Mat, ctx: Ctx): void {
  if (bytes.length < 28) throw new Error(`${path} is shorter than a b3dm header`);
  const [version, byteLength, fj, fbn, bj, bb] = headerOf(bytes, 6);
  if (version !== 1) ctx.warnings.push(`${path}: b3dm version ${version} read as version 1`);
  const ftStart = 28;
  const glbStart = ftStart + fj + fbn + bj + bb;
  if (glbStart > bytes.length) throw new Error(`${path}: the b3dm's sections run past its end`);
  const ft = jsonOf(bytes.subarray(ftStart, ftStart + fj));
  const rtc = vec3(ft.RTC_CENTER) ?? [0, 0, 0];
  const glb = bytes.subarray(glbStart, Math.min(byteLength || bytes.length, bytes.length));
  if (magicOf(glb) !== "glTF") throw new Error(`${path}: the b3dm holds no binary glTF`);
  if (!dracoLoaded() && glbUsesExtension(glb, "KHR_draco_mesh_compression")) ctx.warnings.push(`${path}: Draco-compressed glTF is not decoded`);
  const gltf = parseGltf(glb);
  addGltf(gltf, mul(m, mul(translation(rtc[0], rtc[1], rtc[2]), turnOf(gltf, ctx))), ctx);
}

function readI3dm(bytes: Uint8Array, path: string, m: Mat, ctx: Ctx): void {
  if (bytes.length < 32) throw new Error(`${path} is shorter than an i3dm header`);
  const [version, byteLength, fj, fbn, bj, bb, format] = headerOf(bytes, 7);
  if (version !== 1) ctx.warnings.push(`${path}: i3dm version ${version} read as version 1`);
  const ftStart = 32;
  const ftBin = ftStart + fj;
  const bodyStart = ftBin + fbn + bj + bb;
  if (bodyStart > bytes.length) throw new Error(`${path}: the i3dm's sections run past its end`);
  const ft = jsonOf(bytes.subarray(ftStart, ftBin));
  const n = countOf(Number(ft.INSTANCES_LENGTH ?? 0));
  const dv = new DataView(bytes.buffer, bytes.byteOffset + ftBin, fbn);
  const rtc = vec3(ft.RTC_CENTER) ?? [0, 0, 0];
  const enu = ft.EAST_NORTH_UP === true;

  // the model: a glTF in the body (format 1), or a URI to one (format 0), looked up among the files given
  const body = bytes.subarray(bodyStart, Math.min(byteLength || bytes.length, bytes.length));
  let gltf: MeshFile | null = null;
  if (format === 1) {
    if (!dracoLoaded() && glbUsesExtension(body, "KHR_draco_mesh_compression")) ctx.warnings.push(`${path}: Draco-compressed glTF is not decoded`);
    gltf = parseGltf(body);
  } else {
    const uri = decoder.decode(body).replace(/\0+$/, "").trim();
    const found = lookup(ctx.files, joinPath(dirOf(path), uri));
    if (!found) {
      skip(ctx, "tile");
      ctx.warnings.push(`${path}: its model ${uri} is not among the files`);
      return;
    }
    gltf = parseGltf(found, ctx.files);
  }
  if (!gltf) return;

  // where each instance is: POSITION (float32), else POSITION_QUANTIZED within the quantized volume
  const pos = column(ft, "POSITION", dv, n, "f32", 3);
  const q = column(ft, "POSITION_QUANTIZED", dv, n, "u16", 3);
  const qOff = vec3(ft.QUANTIZED_VOLUME_OFFSET);
  const qScale = vec3(ft.QUANTIZED_VOLUME_SCALE);
  const up = column(ft, "NORMAL_UP", dv, n, "f32", 3);
  const right = column(ft, "NORMAL_RIGHT", dv, n, "f32", 3);
  const upOct = column(ft, "NORMAL_UP_OCT32P", dv, n, "u16", 2);
  const rightOct = column(ft, "NORMAL_RIGHT_OCT32P", dv, n, "u16", 2);
  const scale = column(ft, "SCALE", dv, n, "f32", 1);
  const scaleNU = column(ft, "SCALE_NON_UNIFORM", dv, n, "f32", 3);
  if (!pos && !(q && qOff && qScale)) {
    skip(ctx, "instance", n);
    ctx.warnings.push(`${path}: no POSITION or POSITION_QUANTIZED, so no instance is placed`);
    return;
  }
  const count = Math.min(n, INSTANCE_CAP);
  if (count < n) {
    skip(ctx, "instance", n - count);
    ctx.warnings.push(`${path}: kept the first ${count} of ${n} instances`);
  }
  const off = ctx.textures.length;
  if (gltf.textures) ctx.textures.push(...gltf.textures);
  const tex = (p: MeshPart): MeshPart => (p.texture === undefined ? p : { ...p, texture: p.texture + off });
  for (const [k, v] of Object.entries(gltf.skipped)) skip(ctx, k, v * count);
  // the model's parts once; each instance copies them under its own matrix
  let parts: MeshPart[];
  let zUpModel = false;
  if (gltf.tree) {
    parts = unfoldTree(gltf.tree).map(tex);
    zUpModel = true;
  } else parts = gltf.parts.map(tex);

  for (let i = 0; i < count; i++) {
    const p = pos
      ? [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]
      : [(q![i * 3] / 65535) * qScale![0] + qOff![0], (q![i * 3 + 1] / 65535) * qScale![1] + qOff![1], (q![i * 3 + 2] / 65535) * qScale![2] + qOff![2]];
    const t = [p[0] + rtc[0], p[1] + rtc[1], p[2] + rtc[2]];
    const s = scale ? scale[i] : 1;
    const sn = scaleNU ? [scaleNU[i * 3], scaleNU[i * 3 + 1], scaleNU[i * 3 + 2]] : [1, 1, 1];
    const sm: Mat = [s * sn[0], 0, 0, 0, 0, s * sn[1], 0, 0, 0, 0, s * sn[2], 0, 0, 0, 0, 1];

    let u: number[] | null = null;
    let r: number[] | null = null;
    if (up && right) {
      u = [up[i * 3], up[i * 3 + 1], up[i * 3 + 2]];
      r = [right[i * 3], right[i * 3 + 1], right[i * 3 + 2]];
    } else if (upOct && rightOct) {
      u = octDecode(upOct[i * 2], upOct[i * 2 + 1]);
      r = octDecode(rightOct[i * 2], rightOct[i * 2 + 1]);
    }
    let instance: Mat;
    if (u && r) {
      const ux = unit(u);
      const rx = unit(r);
      instance = mul(translation(t[0], t[1], t[2]), mul(columns(rx, ux, cross(rx, ux)), sm));
      instance = mul(m, instance);
    } else if (enu && ctx.geo) {
      // the instance's place in the tileset frame, its east-north-up frame there, and the scale
      const world = applyPoint(m, t[0], t[1], t[2]);
      instance = mul(translation(world[0], world[1], world[2]), mul(enuBasis(world), sm));
    } else {
      // no orientation: the model's y is up (the glTF turn), or it is already z-up when it has lines or points
      const turn = zUpModel || ctx.upZ ? I4 : Y_TO_Z;
      instance = mul(m, mul(translation(t[0], t[1], t[2]), mul(turn, sm)));
    }
    ctx.pieces.push({ parts, points: [], m: instance });
  }
}

function readPnts(bytes: Uint8Array, path: string, m: Mat, ctx: Ctx): void {
  if (bytes.length < 28) throw new Error(`${path} is shorter than a pnts header`);
  const [version, byteLength, fj, fbn] = headerOf(bytes, 6);
  if (version !== 1) ctx.warnings.push(`${path}: pnts version ${version} read as version 1`);
  const ftStart = 28;
  const ftBin = ftStart + fj;
  if (ftBin + fbn > bytes.length) throw new Error(`${path}: the pnts's feature table runs past its end`);
  const ft = jsonOf(bytes.subarray(ftStart, ftBin));
  const n = countOf(Number(ft.POINTS_LENGTH ?? 0));
  const dv = new DataView(bytes.buffer, bytes.byteOffset + ftBin, fbn);
  const rtc = vec3(ft.RTC_CENTER) ?? [0, 0, 0];
  const pos = column(ft, "POSITION", dv, n, "f32", 3);
  const q = column(ft, "POSITION_QUANTIZED", dv, n, "u16", 3);
  const qOff = vec3(ft.QUANTIZED_VOLUME_OFFSET);
  const qScale = vec3(ft.QUANTIZED_VOLUME_SCALE);
  if (!pos && !(q && qOff && qScale)) {
    skip(ctx, "point", n);
    ctx.warnings.push(`${path}: no POSITION or POSITION_QUANTIZED, so no points`);
    return;
  }
  const xyz = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    xyz[i * 3] = rtc[0] + (pos ? pos[i * 3] : (q![i * 3] / 65535) * qScale![0] + qOff![0]);
    xyz[i * 3 + 1] = rtc[1] + (pos ? pos[i * 3 + 1] : (q![i * 3 + 1] / 65535) * qScale![1] + qOff![1]);
    xyz[i * 3 + 2] = rtc[2] + (pos ? pos[i * 3 + 2] : (q![i * 3 + 2] / 65535) * qScale![2] + qOff![2]);
  }
  ctx.pieces.push({ parts: [], points: [], cloud: { xyz, ...colourOf(ft, dv, n) }, m });
  if (version !== 1 || byteLength === 0) ctx.warnings.push(`${path}: pnts version ${version} read as version 1`);
}

/** A colour channel's value as a byte: rounded, held to 0..255 (NaN is 0, as a Uint8Array stores it). */
function byteOf(x: number): number {
  return Math.min(255, Math.max(0, Math.round(x)));
}

/**
 * A pnts tile's point colours, as the spec ranks them: RGBA (its alpha left out), RGB, RGB565 (5, 6 and 5 bits), or
 * the one CONSTANT_RGBA for every point; none when the table has none of them.
 */
function colourOf(ft: Record<string, unknown>, dv: DataView, n: number): { rgb?: Uint8Array } {
  const rgba = column(ft, "RGBA", dv, n, "u8", 4);
  const rgb = rgba ? null : column(ft, "RGB", dv, n, "u8", 3);
  const rgb565 = rgba || rgb ? null : column(ft, "RGB565", dv, n, "u16", 1);
  const constant = vec3(ft.CONSTANT_RGBA);
  if (!rgba && !rgb && !rgb565 && !constant) return {};
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      let v: number;
      if (rgba) v = rgba[i * 4 + k];
      else if (rgb) v = rgb[i * 3 + k];
      else if (rgb565) {
        const x = rgb565[i];
        v = k === 0 ? (Math.floor(x / 2048) % 32) * (255 / 31) : k === 1 ? (Math.floor(x / 32) % 64) * (255 / 63) : (x % 32) * (255 / 31);
      } else v = constant![k];
      out[i * 3 + k] = byteOf(v);
    }
  }
  return { rgb: out };
}

function readCmpt(bytes: Uint8Array, path: string, m: Mat, ctx: Ctx): void {
  if (bytes.length < 16) throw new Error(`${path} is shorter than a cmpt header`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tiles = dv.getUint32(12, true);
  let at = 16;
  for (let i = 0; i < tiles && at + 12 <= bytes.length; i++) {
    const len = dv.getUint32(at + 8, true);
    if (len < 12 || at + len > bytes.length) {
      ctx.warnings.push(`${path}: inner tile ${i} runs past the composite`);
      skip(ctx, "tile");
      break;
    }
    readContent(bytes.subarray(at, at + len), `${path}#${i}`, m, ctx);
    // each inner tile starts on an 8-byte boundary (its padding is after its byteLength)
    at += Math.ceil(len / 8) * 8;
  }
}

/** one tile's content by its magic: b3dm, i3dm, pnts, cmpt, or a binary glTF (1.1 glb content) */
function readContent(bytes: Uint8Array, path: string, m: Mat, ctx: Ctx): void {
  if (ctx.depth > MAX_DEPTH) {
    skip(ctx, "tile");
    ctx.warnings.push(`${path}: nested too deep`);
    return;
  }
  ctx.depth++;
  try {
    switch (magicOf(bytes)) {
      case "b3dm":
        return readB3dm(bytes, path, m, ctx);
      case "i3dm":
        return readI3dm(bytes, path, m, ctx);
      case "pnts":
        return readPnts(bytes, path, m, ctx);
      case "cmpt":
        return readCmpt(bytes, path, m, ctx);
      case "glTF": {
        const gltf = parseGltf(bytes);
        addGltf(gltf, mul(m, turnOf(gltf, ctx)), ctx);
        return;
      }
      default:
        throw new Error(`${path} is not a 3D Tiles tile`);
    }
  } finally {
    ctx.depth--;
  }
}

// ---- the tileset tree ----

interface Leaf {
  path: string;
  m: Mat;
}

function contentUris(tile: Record<string, unknown>): string[] {
  const one = (c: unknown): string[] => {
    if (!c || typeof c !== "object") return [];
    const o = c as { uri?: unknown; url?: unknown };
    const u = o.uri ?? o.url;
    return typeof u === "string" ? [u] : [];
  };
  if (Array.isArray(tile.contents)) return tile.contents.flatMap(one);
  return one(tile.content);
}

/**
 * The content leaves under a tile, each with its matrix into the tileset frame. Under REPLACE a tile's content gives way
 * to its children's, so the finest level is read; under ADD every level is kept (the tile's own content too).
 */
function leavesOf(tile: Record<string, unknown>, parentM: Mat, parentRefine: string, dir: string, ctx: Ctx, out: Leaf[]): void {
  if (ctx.depth > MAX_DEPTH) {
    skip(ctx, "tile");
    ctx.warnings.push("a tileset nests too deep");
    return;
  }
  const m = mul(parentM, Array.isArray(tile.transform) && tile.transform.length === 16 ? (tile.transform as number[]) : I4);
  const refine = typeof tile.refine === "string" ? tile.refine.toUpperCase() : parentRefine;
  if (tile.implicitTiling) {
    skip(ctx, "implicit tile");
    ctx.warnings.push("implicit tiling (3DTILES_implicit_tiling) is not walked");
  }
  const own: Leaf[] = [];
  for (const uri of contentUris(tile)) {
    const path = joinPath(dir, uri);
    if (path.toLowerCase().endsWith(".json")) {
      const key = lookupKey(ctx.files, path);
      const sub = key === null ? null : (ctx.files?.get(key) ?? null);
      if (key === null || !sub) {
        skip(ctx, "tile");
        ctx.warnings.push(`${path} is not among the files`);
        continue;
      }
      // a tileset found again inside itself (by its path, or by its name standing in for a missing one) is walked once:
      // walking it again would repeat it to the depth limit, many times over when it has more than one such content
      if (ctx.walking.includes(key)) {
        skip(ctx, "tile");
        ctx.warnings.push(`${path} is a tileset within itself`);
        continue;
      }
      ctx.walking.push(key);
      ctx.depth++;
      try {
        const root = jsonOf(sub).root as Record<string, unknown> | undefined;
        if (root) leavesOf(root, m, refine, dirOf(path), ctx, own);
      } finally {
        ctx.depth--;
        ctx.walking.pop();
      }
    } else own.push({ path, m });
  }
  const children = Array.isArray(tile.children) ? (tile.children as Record<string, unknown>[]) : [];
  if (children.length === 0) {
    out.push(...own);
    return;
  }
  const kids: Leaf[] = [];
  for (const c of children) leavesOf(c, m, refine, dir, ctx, kids);
  if (refine === "ADD") out.push(...own, ...kids);
  else if (kids.length) out.push(...kids);
  else out.push(...own);
}

/** the tileset's frame: whether it is earth-centred, and the point the model is moved to the origin at */
function frameOf(root: Record<string, unknown>, rootM: Mat): { geo: boolean; ref: number[] | undefined } {
  const bv = (root.boundingVolume ?? {}) as Record<string, unknown>;
  if (Array.isArray(bv.region) && bv.region.length >= 6) {
    // Number on each: a string would add (or concatenate) where the sum of two numbers is meant
    const r = (bv.region as unknown[]).map(Number);
    const lon = (r[0] + r[2]) / 2;
    const lat = (r[1] + r[3]) / 2;
    const h = (r[4] + r[5]) / 2;
    return { geo: true, ref: ecefOf(lon, lat, h) };
  }
  let c: number[] | null = null;
  if (Array.isArray(bv.box) && bv.box.length >= 3) c = [Number(bv.box[0]), Number(bv.box[1]), Number(bv.box[2])];
  if (Array.isArray(bv.sphere) && bv.sphere.length >= 3) c = [Number(bv.sphere[0]), Number(bv.sphere[1]), Number(bv.sphere[2])];
  const at = c ? applyPoint(rootM, c[0], c[1], c[2]) : applyPoint(rootM, 0, 0, 0);
  return magnitude(at) > ECEF_MIN ? { geo: true, ref: at } : { geo: false, ref: undefined };
}

// ---- finishing ----

function finish(ctx: Ctx, name: string): MeshFile {
  if (ctx.pieces.length === 0 && Object.keys(ctx.skipped).length === 0) throw new Error(`${name}: no tile content was found`);
  let L: Mat | null = null;
  if (ctx.geo) {
    let ref = ctx.ref;
    if (!ref) {
      // no bounding volume to centre on: the middle of the content's box
      let x0 = Infinity;
      let y0 = Infinity;
      let z0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let z1 = -Infinity;
      for (const p of ctx.pieces)
        for (const part of p.parts) {
          const { xyz, starts } = part;
          for (let f = 0; f + 1 < starts.length; f++)
            for (let i = starts[f]; i + 2 < starts[f + 1]; i += 3) {
              const w = applyPoint(p.m, xyz[i], xyz[i + 1], xyz[i + 2]);
              x0 = Math.min(x0, w[0]);
              y0 = Math.min(y0, w[1]);
              z0 = Math.min(z0, w[2]);
              x1 = Math.max(x1, w[0]);
              y1 = Math.max(y1, w[1]);
              z1 = Math.max(z1, w[2]);
            }
        }
      if (Number.isFinite(x0)) ref = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    }
    if (ref) L = enuMatrix(ref);
  }
  const parts: MeshPart[] = [];
  const points: { at: number[]; tag?: string }[] = [];
  // the pnts tiles' points come in as one cloud, placed, coloured where tiles have colours (white where one has none),
  // every n-th point past the point-cloud object's limit
  let total = 0;
  let coloured = false;
  for (const p of ctx.pieces) {
    if (!p.cloud) continue;
    total += p.cloud.xyz.length / 3;
    if (p.cloud.rgb) coloured = true;
  }
  const stride = cloudStride(total, CLOUD_POINTS_MAX);
  if (stride > 1) ctx.warnings.push(`kept 1 in ${stride} of the ${total.toLocaleString("en")} points`);
  const kept = Math.ceil(total / stride);
  const cloudXyz = new Float64Array(kept * 3);
  const cloudRgb = coloured ? new Uint8Array(kept * 3).fill(255) : undefined;
  let seen = 0;
  let k = 0;
  for (const p of ctx.pieces) {
    const M = L ? mul(L, p.m) : p.m;
    if (p.cloud) {
      const { xyz, rgb } = p.cloud;
      for (let i = 0; i + 2 < xyz.length; i += 3, seen++) {
        if (seen % stride !== 0) continue;
        const w = applyPoint(M, xyz[i], xyz[i + 1], xyz[i + 2]);
        cloudXyz[k] = w[0];
        cloudXyz[k + 1] = w[1];
        cloudXyz[k + 2] = w[2];
        if (cloudRgb && rgb) {
          cloudRgb[k] = rgb[i];
          cloudRgb[k + 1] = rgb[i + 1];
          cloudRgb[k + 2] = rgb[i + 2];
        }
        k += 3;
      }
    }
    for (const part of p.parts) {
      // the corners placed in one array, the faces' starts kept as they are (a copy, the part's own is left alone)
      const { xyz, starts } = part;
      const placed = new Float64Array(xyz.length).fill(NaN);
      for (let f = 0; f + 1 < starts.length; f++) xformInto(placed, xyz, starts[f], starts[f + 1], M);
      parts.push({ ...part, xyz: placed, starts: starts.slice() });
    }
    for (const q of p.points) points.push({ at: applyPoint(M, q.at[0], q.at[1], q.at[2]), ...(q.tag !== undefined ? { tag: q.tag } : {}) });
  }
  const cloud: MeshCloud | null = total > 0 ? { xyz: cloudXyz, ...(cloudRgb ? { rgb: cloudRgb } : {}), tag: "Points", name: "Points" } : null;
  if (parts.length === 0 && points.length === 0 && !cloud) throw new Error(`${name}: no tile could be read (${Object.entries(ctx.skipped).map(([k, v]) => `${v} ${k}`).join(", ")})`);
  if (ctx.geo) ctx.warnings.push("tiles are earth-centred: moved to a local east-north-up frame at their centre");
  const common = {
    skipped: ctx.skipped,
    frame: { mm: 1000, yUp: false },
    ...(ctx.textures.length ? { textures: ctx.textures } : {}),
    ...(ctx.warnings.length ? { warnings: [...new Set(ctx.warnings)] } : {}),
  };
  if (points.length || cloud) return { ...common, parts: [], tree: { symbols: [], top: { parts, groups: [], instances: [], ...(points.length ? { points } : {}), ...(cloud ? { clouds: [cloud] } : {}) } } };
  return { ...common, parts };
}

/** A face's corners (xyz from `from` to `to`) through a placement, written to the same places in `out`. */
function xformInto(out: Float64Array, xyz: Float64Array, from: number, to: number, m: Mat): void {
  for (let i = from; i + 2 < to; i += 3) {
    const w = applyPoint(m, xyz[i], xyz[i + 1], xyz[i + 2]);
    out[i] = w[0];
    out[i + 1] = w[1];
    out[i + 2] = w[2];
  }
}

/** a lone tile's RTC_CENTER, read from its feature table without decoding the content */
function rtcOf(bytes: Uint8Array): number[] | null {
  const magic = magicOf(bytes);
  if (magic === "cmpt") {
    if (bytes.length < 20) return null;
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const len = dv.getUint32(16 + 8, true);
    return len >= 12 && 16 + len <= bytes.length ? rtcOf(bytes.subarray(16, 16 + len)) : null;
  }
  const headerLength = magic === "i3dm" ? 32 : magic === "b3dm" || magic === "pnts" ? 28 : 0;
  if (!headerLength || bytes.length < headerLength) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fj = dv.getUint32(12, true);
  return vec3(jsonOf(bytes.subarray(headerLength, headerLength + fj)).RTC_CENTER);
}

/**
 * A 3D Tiles file as a MeshFile: a tileset.json (its tiles read and walked), or one tile (.b3dm, .i3dm, .pnts, .cmpt) or
 * a binary glTF. `files` are the other files picked with it, the tileset's tiles among them, found by their path in
 * the tileset (or by their name). Earth-centred tiles come in at their centre, z up, in metres.
 */
export function readTiles3d(bytes: Uint8Array, name: string, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const ctx: Ctx = { files, pieces: [], textures: [], skipped: {}, warnings: [], geo: false, ref: undefined, upZ: false, depth: 0, walking: [] };
  const magic = magicOf(bytes);
  if (["b3dm", "i3dm", "pnts", "cmpt", "glTF"].includes(magic)) {
    const rtc = rtcOf(bytes);
    if (rtc && magnitude(rtc) > ECEF_MIN) {
      ctx.geo = true;
      ctx.ref = rtc;
    }
    readContent(bytes, name, I4, ctx);
    return finish(ctx, name);
  }
  const text = decoder.decode(bytes.subarray(0, Math.min(bytes.length, 4096))).trimStart();
  if (!text.startsWith("{")) throw new Error(`${name} is not a 3D Tiles tileset or tile`);
  const json = jsonOf(bytes) as Record<string, unknown>;
  const asset = (json.asset ?? {}) as { version?: unknown; gltfUpAxis?: unknown };
  if (typeof asset.version === "string" && !/^1\.[01]/.test(asset.version)) ctx.warnings.push(`tileset version ${asset.version} read as 1.0 or 1.1`);
  ctx.upZ = asset.gltfUpAxis === "Z";
  const root = json.root as Record<string, unknown> | undefined;
  if (!root) throw new Error(`${name} has no root tile`);
  const frame = frameOf(root, Array.isArray(root.transform) && root.transform.length === 16 ? (root.transform as number[]) : I4);
  ctx.geo = frame.geo;
  ctx.ref = frame.ref;
  const leaves: Leaf[] = [];
  leavesOf(root, I4, "REPLACE", dirOf(name), ctx, leaves);
  for (const leaf of leaves) {
    const bytesOf = lookup(files, leaf.path);
    if (!bytesOf) {
      skip(ctx, "tile");
      ctx.warnings.push(`${leaf.path} is not among the files`);
      continue;
    }
    try {
      readContent(bytesOf, leaf.path, leaf.m, ctx);
    } catch (e) {
      skip(ctx, "tile");
      ctx.warnings.push(`${leaf.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return finish(ctx, name);
}

/**
 * A zipped tileset folder: its tileset.json (the one nearest the top) read with every other entry as its files, by
 * their paths from the tileset's folder, so tiles of the same name in different folders are told apart.
 */
export function readTiles3dZip(bytes: Uint8Array, name: string): MeshFile {
  const entries = unzip(bytes);
  const tilesets = [...entries.keys()].filter((p) => /(^|\/)tileset\.json$/i.test(p)).sort((a, b) => a.split("/").length - b.split("/").length);
  const top = tilesets[0];
  if (!top) throw new Error(`${name} has no tileset.json in it`);
  const dir = top.slice(0, top.length - "tileset.json".length);
  const files = new Map<string, Uint8Array>();
  for (const [path, read] of entries) {
    if (path.endsWith("/")) continue;
    files.set(path.startsWith(dir) ? path.slice(dir.length) : path, read());
  }
  return readTiles3d(entries.get(top)!(), name, files);
}
