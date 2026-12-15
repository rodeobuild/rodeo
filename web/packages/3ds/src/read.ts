// The 3D Studio (.3ds) reader: a file's chunks, read into parts, pictures, cameras and lights. It lives here,
// apart from mesh.ts, so the 3DS reading can grow without touching the other readers; mesh.ts takes
// parse3ds and parse3dsZip from this file. Only types are imported from mesh.ts, so nothing here
// runs before mesh.ts does.

import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { decodeLatin1, flatPart, type MeshLight, type MeshPart, type MeshPartDraft, type MeshTexture, type MeshView } from "@rodeo.build/format";
import { tgaPng } from "@rodeo.build/codecs";
import { unzip } from "@rodeo.build/codecs";

const MAIN = 0x4d4d;
const MASTER_SCALE = 0x0100;
const EDITOR = 0x3d3d;
const MATERIAL = 0xafff;
const MAT_NAME = 0xa000;
const MAT_DIFFUSE = 0xa020;
const MAT_TRANSPARENCY = 0xa050;
const MAT_TEXMAP = 0xa200;
const MAP_NAME = 0xa300;
const MAP_TILING = 0xa351;
const MAP_USCALE = 0xa354;
const MAP_VSCALE = 0xa356;
const MAP_UOFFSET = 0xa358;
const MAP_VOFFSET = 0xa35a;
const COLOR_F = 0x0010;
const COLOR_24 = 0x0011;
const COLOR_24_GAMMA = 0x0012;
const COLOR_F_GAMMA = 0x0013;
const PCT_INT = 0x0030;
const PCT_FLOAT = 0x0031;
const OBJECT = 0x4000;
const TRIMESH = 0x4100;
const VERTICES = 0x4110;
const FACES = 0x4120;
const FACE_MATERIAL = 0x4130;
const TEX_VERTS = 0x4140;
const LIGHT = 0x4600;
const LIGHT_SPOT = 0x4610;
const LIGHT_OFF = 0x4620;
const LIGHT_MULTIPLIER = 0x465b;
const CAMERA = 0x4700;

/** the tiling flags of a map (assimp reads the same two): mirrored, or a decal (not repeated) */
const TILE_MIRROR = 0x2;
const TILE_DECAL = 0x10;

/** the camera's aspect (width over height) when the file gives none: 4:3, the usual still frame */
const CAMERA_ASPECT = 4 / 3;
/** the near plane of a camera read from a file, in millimetres (0.1 of a metre) */
const CAMERA_NEAR_MM = 100;

/** A 3DS material as far as the reader takes it: its name, diffuse colour, opacity and the picture it maps. */
interface Material3ds {
  colour?: { r: number; g: number; b: number };
  opacity?: number;
  map?: string;
  /** how the map's texture coordinates are scaled and offset (u' = u * su + ou, v' = v * sv + ov) */
  uv?: { su: number; sv: number; ou: number; ov: number };
  /** a mirrored or decal map, which Rodeo draws repeating */
  tiling?: "mirror" | "decal";
}

/** The image type of a file's first bytes, for the types a browser opens as they are. */
function picMime(b: Uint8Array): MeshTexture["mime"] | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return "image/bmp";
  return null;
}

/** A file's base name in lower case, its folder stripped from either slash (a 3DS map name may carry a Windows path). */
function picKey(path: string): string {
  return (path.split(/[\\/]/).pop() ?? "").toLowerCase();
}

/** Unit vector of `v`, or null when it has no length. */
function unitOf(v: readonly number[]): number[] | null {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : null;
}

/** Cross product a × b. */
function cross(a: readonly number[], b: readonly number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/**
 * A 3DS camera as a view, in millimetres, z up (3DS is z up too). The camera chunk gives its position,
 * its target, its bank angle in degrees and its lens: the field of view across is 2400 over the lens, as
 * lib3ds reads it (a lens of 53.333 is the 45 degrees of a default camera). The file keeps no picture
 * shape, so the frame is 4:3; the file's units are not known, so the view is in metres, as the import
 * first takes them. Null when the camera has no direction (its target is its position).
 */
function cameraView(name: string, p: readonly number[], target: readonly number[], roll: number, lens: number): MeshView | null {
  const dir = unitOf([target[0] - p[0], target[1] - p[1], target[2] - p[2]]);
  if (!dir) return null;
  // the up vector: world z, or y for a camera that looks straight up or down
  const base = Math.abs(dir[2]) < 0.999 ? [0, 0, 1] : [0, 1, 0];
  const d = dir[0] * base[0] + dir[1] * base[1] + dir[2] * base[2];
  let up = unitOf([base[0] - d * dir[0], base[1] - d * dir[1], base[2] - d * dir[2]]) ?? [0, 0, 1];
  // the bank angle turns the up and right vectors about the view direction
  const a = (roll * Math.PI) / 180;
  let right = cross(dir, up);
  up = [up[0] * Math.cos(a) + right[0] * Math.sin(a), up[1] * Math.cos(a) + right[1] * Math.sin(a), up[2] * Math.cos(a) + right[2] * Math.sin(a)];
  right = cross(dir, up);
  // a lens of 0, or one that gives no angle inside 0 to 180 degrees, is the default 45
  const fov = lens > 0 && 2400 / lens < 180 ? 2400 / lens : 45;
  const across = CAMERA_NEAR_MM * Math.tan((fov * Math.PI) / 360);
  const top = across / CAMERA_ASPECT;
  const mm = (v: readonly number[]): [number, number, number] => [v[0] * 1000, v[1] * 1000, v[2] * 1000];
  return {
    name,
    projection: "perspective",
    location: mm(p),
    direction: [dir[0], dir[1], dir[2]],
    up: [up[0], up[1], up[2]],
    right: [right[0], right[1], right[2]],
    frustum: { left: -across, right: across, bottom: -top, top, near: CAMERA_NEAR_MM },
    target: mm(target),
  };
}

/**
 * A 3D Studio file: each object's triangle mesh (its vertices are already placed in the file's own
 * axes), a part per material it uses. A material's diffuse colour, transparency and picture (its
 * MAT_TEXMAP file, found in `files`, keyed by path or base name, by base name without case) and the
 * object's texture coordinates place the picture on its faces; the picture's scale and offset move
 * those coordinates (u' = u * scale + offset). A TGA picture is decoded to a PNG (tga.ts). Each
 * object's camera (its position, target and lens) is a named view, in metres (see cameraView). The
 * master scale is reported, not applied; the object's local axes (MESH_MATRIX) are not applied,
 * because the vertices already carry them.
 */
export function parse3ds(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): MeshFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || dv.getUint16(0, true) !== MAIN) throw new Error("it isn't a 3DS file");
  /** the chunks from `start` to `end`: id, where the body starts and where the chunk ends */
  const chunks = (start: number, end: number): { id: number; body: number; end: number }[] => {
    const out: { id: number; body: number; end: number }[] = [];
    let at = start;
    while (at + 6 <= end) {
      const id = dv.getUint16(at, true);
      const length = dv.getUint32(at + 2, true);
      if (length < 6 || at + length > end) break;
      out.push({ id, body: at + 6, end: at + length });
      at += length;
    }
    return out;
  };
  const cstring = (at: number, end: number): { text: string; next: number } => {
    let z = at;
    while (z < end && bytes[z] !== 0) z++;
    return { text: decodeLatin1(bytes.subarray(at, z)), next: Math.min(z + 1, end) };
  };
  const top = chunks(0, Math.min(bytes.length, dv.getUint32(2, true)))[0];
  if (!top) throw new Error("it isn't a 3DS file");
  const warnings: string[] = [];
  const scale = chunks(top.body, top.end).find((c) => c.id === MASTER_SCALE);
  if (scale && scale.end - scale.body >= 4) {
    const m = dv.getFloat32(scale.body, true);
    if (m !== 1) warnings.push(`the file's master scale is ${m}, not applied: its vertices are read as the file has them`);
  }
  const editor = chunks(top.body, top.end).find((c) => c.id === EDITOR);
  const parts: MeshPart[] = [];
  const skipped: Record<string, number> = {};
  const views: MeshView[] = [];
  const lights: MeshLight[] = [];
  const count = (kind: string, n = 1): void => {
    if (n > 0) skipped[kind] = (skipped[kind] ?? 0) + n;
  };
  if (!editor) return { parts, skipped };

  const materials = new Map<string, Material3ds>();
  const inEditor = chunks(editor.body, editor.end);
  for (const m of inEditor.filter((c) => c.id === MATERIAL)) {
    let name = "";
    const mat: Material3ds = {};
    for (const c of chunks(m.body, m.end)) {
      if (c.id === MAT_NAME) name = cstring(c.body, c.end).text;
      else if (c.id === MAT_DIFFUSE) {
        for (const v of chunks(c.body, c.end)) {
          if ((v.id === COLOR_24 || v.id === COLOR_24_GAMMA) && v.end - v.body >= 3 && !mat.colour) mat.colour = { r: bytes[v.body] / 255, g: bytes[v.body + 1] / 255, b: bytes[v.body + 2] / 255 };
          else if ((v.id === COLOR_F || v.id === COLOR_F_GAMMA) && v.end - v.body >= 12 && !mat.colour) {
            mat.colour = { r: clamp01(dv.getFloat32(v.body, true)), g: clamp01(dv.getFloat32(v.body + 4, true)), b: clamp01(dv.getFloat32(v.body + 8, true)) };
          }
        }
      } else if (c.id === MAT_TRANSPARENCY) {
        // a percentage of transparency: opacity is what it leaves
        for (const v of chunks(c.body, c.end)) {
          if (v.id === PCT_INT && v.end - v.body >= 2 && mat.opacity === undefined) mat.opacity = 1 - dv.getUint16(v.body, true) / 100;
          else if (v.id === PCT_FLOAT && v.end - v.body >= 4 && mat.opacity === undefined) mat.opacity = 1 - dv.getFloat32(v.body, true) / 100;
        }
      } else if (c.id === MAT_TEXMAP) {
        // the diffuse map: its picture, its tiling and the scale and offset of its coordinates (a zero scale reads as 1, as assimp takes it)
        const uv = { su: 1, sv: 1, ou: 0, ov: 0 };
        for (const v of chunks(c.body, c.end)) {
          if (v.id === MAP_NAME) mat.map = cstring(v.body, v.end).text;
          else if (v.id === MAP_TILING && v.end - v.body >= 2) {
            const flags = dv.getUint16(v.body, true);
            if (flags & TILE_MIRROR) mat.tiling = "mirror";
            else if (flags & TILE_DECAL) mat.tiling = "decal";
          } else if (v.end - v.body >= 4 && (v.id === MAP_USCALE || v.id === MAP_VSCALE || v.id === MAP_UOFFSET || v.id === MAP_VOFFSET)) {
            const f = dv.getFloat32(v.body, true);
            if (v.id === MAP_USCALE) uv.su = f || 1;
            else if (v.id === MAP_VSCALE) uv.sv = f || 1;
            else if (v.id === MAP_UOFFSET) uv.ou = f;
            else uv.ov = f;
          }
        }
        mat.uv = uv;
      }
    }
    if (mat.opacity !== undefined) mat.opacity = Math.min(1, Math.max(0, mat.opacity));
    materials.set(name, mat);
  }

  // the pictures by base name, as parseObj finds its images: a file's folder and the case of its name do not matter
  const pictures = new Map<string, Uint8Array>();
  for (const [path, b] of files ?? []) pictures.set(picKey(path), b);
  // the pictures the materials map, made the first time a face of one asks; a picture not in `files` is said
  const textures: MeshTexture[] = [];
  const textureOf = new Map<string, number>();
  const textureFor = (matName: string): number => {
    const made = textureOf.get(matName);
    if (made !== undefined) return made;
    let index = -1;
    const mat = materials.get(matName);
    const map = mat?.map;
    if (map) {
      const who = matName || "its material";
      const bytes2 = pictures.get(picKey(map));
      let image: Uint8Array | null = null;
      let mime: MeshTexture["mime"] | null = null;
      if (!bytes2) warnings.push(`texture image ${picKey(map)} is not with the 3DS, so ${who} is drawn plain`);
      else if (picMime(bytes2)) {
        image = bytes2;
        mime = picMime(bytes2);
      } else if (/\.tga$/i.test(map)) {
        // a TGA is the usual 3DS picture: decoded to a PNG the browser shows
        try {
          image = tgaPng(bytes2);
          mime = "image/png";
        } catch (e) {
          warnings.push(`texture image ${picKey(map)} is a TGA Rodeo cannot read (${e instanceof Error ? e.message : String(e)}), so ${who} is drawn plain`);
        }
      } else warnings.push(`texture image ${picKey(map)} is not a PNG, JPEG, GIF or BMP, so ${who} is drawn plain`);
      if (image && mime) {
        if (mat?.tiling) warnings.push(`${who} maps a ${mat.tiling === "mirror" ? "mirrored" : "decal"} picture, which is drawn repeating`);
        textures.push({ name: matName || picKey(map), image, mime, size: 1 });
        index = textures.length - 1;
      }
    }
    textureOf.set(matName, index);
    return index;
  };
  let plainFaces = 0;
  /**
   * A LIGHT chunk as a light, named after its object: its position (three floats, in the file's units, z up), its
   * colour (a COLOR_F or COLOR_24 child, else white), its multiplier (a factor, 1 when absent), whether it is off
   * (LIGHT_OFF), and a SPOTLIGHT child (target, hotspot and falloff: the target's three floats, then the inner and the
   * outer cone in degrees, full angles), which makes it a spot aimed from its position to its target. Null when the
   * position is cut short.
   */
  const lightOf = (name: string, c: { body: number; end: number }): MeshLight | null => {
    if (c.end - c.body < 12) return null;
    const f = (at: number): number => dv.getFloat32(at, true);
    const at: [number, number, number] = [f(c.body), f(c.body + 4), f(c.body + 8)];
    let color: { r: number; g: number; b: number } | undefined;
    let multiplier = 1;
    let off = false;
    let spot: { target: [number, number, number]; hot: number; fall: number } | undefined;
    for (const v of chunks(c.body + 12, c.end)) {
      if ((v.id === COLOR_F || v.id === COLOR_F_GAMMA) && v.end - v.body >= 12 && !color) {
        color = { r: clamp01(f(v.body)), g: clamp01(f(v.body + 4)), b: clamp01(f(v.body + 8)) };
      } else if ((v.id === COLOR_24 || v.id === COLOR_24_GAMMA) && v.end - v.body >= 3 && !color) {
        color = { r: bytes[v.body] / 255, g: bytes[v.body + 1] / 255, b: bytes[v.body + 2] / 255 };
      } else if (v.id === LIGHT_SPOT && v.end - v.body >= 20) {
        spot = { target: [f(v.body), f(v.body + 4), f(v.body + 8)], hot: f(v.body + 12), fall: f(v.body + 16) };
      } else if (v.id === LIGHT_MULTIPLIER && v.end - v.body >= 4) {
        const m = f(v.body);
        multiplier = Number.isFinite(m) && m > 0 ? m : 1;
      } else if (v.id === LIGHT_OFF) off = true;
    }
    const toward = spot ? [spot.target[0] - at[0], spot.target[1] - at[1], spot.target[2] - at[2]] : undefined;
    const aim = toward ? unitOf(toward) : null;
    const degrees = (v: number): number => (Number.isFinite(v) && v > 0 ? (v * Math.PI) / 180 : 0);
    const fall = spot ? degrees(spot.fall) : 0;
    return {
      kind: spot && aim ? "spot" : "point",
      name,
      on: !off,
      brightness: multiplier,
      at,
      ...(spot && aim ? { direction: [aim[0], aim[1], aim[2]] as [number, number, number] } : {}),
      ...(color ? { color } : {}),
      ...(spot && aim && fall > 0 ? { spread: fall, beam: Math.min(degrees(spot.hot), fall) } : {}),
    };
  };

  for (const o of inEditor.filter((c) => c.id === OBJECT)) {
    const { text: name, next } = cstring(o.body, o.end);
    for (const c of chunks(next, o.end)) {
      if (c.id === LIGHT) {
        const made = lightOf(name, c);
        if (made) lights.push(made);
        else count("light");
      } else if (c.id === CAMERA) {
        // a camera: its position, target, bank angle and lens, as a view named for its object
        const f = (at: number): number => dv.getFloat32(c.body + 4 * at, true);
        // the position (3 floats), the target (3), the bank angle (1) and the lens (1, optional: 45 degrees without it)
        const view = c.end - c.body >= 28 ? cameraView(name || "Camera", [f(0), f(1), f(2)], [f(3), f(4), f(5)], f(6), c.end - c.body >= 32 ? f(7) : 0) : null;
        if (!view) count("camera");
        else {
          // each view a name of its own, as saved views need: a second "Camera" is "Camera 2"
          let shown = view.name;
          for (let n = 2; views.some((v) => v.name === shown); n++) shown = `${view.name} ${n}`;
          views.push({ ...view, name: shown });
        }
      }
    }
    for (const mesh of chunks(next, o.end).filter((c) => c.id === TRIMESH)) {
      const inMesh = chunks(mesh.body, mesh.end);
      const vc = inMesh.find((c) => c.id === VERTICES);
      const fc = inMesh.find((c) => c.id === FACES);
      if (!vc || !fc || vc.end - vc.body < 2 || fc.end - fc.body < 2) continue;
      const nv = Math.min(dv.getUint16(vc.body, true), Math.floor((vc.end - vc.body - 2) / 12));
      const p = new Float64Array(3 * nv);
      for (let i = 0; i < 3 * nv; i++) p[i] = dv.getFloat32(vc.body + 2 + 4 * i, true);
      // the texture coordinates, one (u, v) per vertex, when the mesh has them
      const tc = inMesh.find((c) => c.id === TEX_VERTS);
      const nuv = tc && tc.end - tc.body >= 2 ? Math.min(dv.getUint16(tc.body, true), Math.floor((tc.end - tc.body - 2) / 8)) : 0;
      const uv = new Float64Array(2 * nuv);
      for (let i = 0; i < 2 * nuv; i++) uv[i] = dv.getFloat32(tc!.body + 2 + 4 * i, true);
      const nf = Math.min(dv.getUint16(fc.body, true), Math.floor((fc.end - fc.body - 2) / 8));
      // each face's material, where a material group names it
      const material = new Array<string | undefined>(nf);
      for (const g of chunks(fc.body + 2 + 8 * nf, fc.end).filter((c) => c.id === FACE_MATERIAL)) {
        const { text, next: at } = cstring(g.body, g.end);
        if (at + 2 > g.end) continue;
        const n = Math.min(dv.getUint16(at, true), Math.floor((g.end - at - 2) / 2));
        for (let k = 0; k < n; k++) {
          const f = dv.getUint16(at + 2 + 2 * k, true);
          if (f < nf) material[f] = text;
        }
      }
      const byKey = new Map<string, MeshPartDraft>();
      for (let f = 0; f < nf; f++) {
        const at = fc.body + 2 + 8 * f;
        const [a, b, c] = [dv.getUint16(at, true), dv.getUint16(at + 2, true), dv.getUint16(at + 4, true)];
        if (a >= nv || b >= nv || c >= nv || a === b || b === c || a === c) {
          count("bad face");
          continue;
        }
        const matName = material[f] ?? "";
        const mat = materials.get(matName);
        // the face is textured when its material maps a picture and its corners have coordinates
        const hasUv = nuv > 0 && a < nuv && b < nuv && c < nuv;
        let texture = -1;
        if (mat?.map) {
          if (hasUv) texture = textureFor(matName);
          else plainFaces++;
        }
        const key = `${matName}\u0001${texture}`;
        let part = byKey.get(key);
        if (!part) {
          // the material's name as the file gives it, for a face that names a material the file declares (a face with none
          // is in no material, and so has no name to match)
          const named = matName !== "" && materials.has(matName);
          part = { name, faces: [], ...(named ? { material: matName } : {}) };
          if (texture >= 0) {
            part.texture = texture;
            part.uvs = [];
          } else if (mat?.colour) part.color = mat.colour;
          if (mat?.opacity !== undefined && mat.opacity < 1) part.opacity = mat.opacity;
          byKey.set(key, part);
        }
        part.faces.push([p[3 * a], p[3 * a + 1], p[3 * a + 2], p[3 * b], p[3 * b + 1], p[3 * b + 2], p[3 * c], p[3 * c + 1], p[3 * c + 2]]);
        if (part.uvs) {
          const t = mat?.uv ?? { su: 1, sv: 1, ou: 0, ov: 0 };
          const corner = (i: number): number[] => [uv[2 * i] * t.su + t.ou, uv[2 * i + 1] * t.sv + t.ov];
          part.uvs.push([...corner(a), ...corner(b), ...corner(c)]);
        }
      }
      parts.push(...[...byKey.values()].map(flatPart));
    }
  }
  if (plainFaces) warnings.push(`${plainFaces.toLocaleString("en")} ${plainFaces === 1 ? "face of a textured material has" : "faces of textured materials have"} no texture coordinates, so drawn plain`);
  return {
    parts,
    skipped,
    ...(textures.length ? { textures } : {}),
    ...(views.length ? { views: { named: views, model: [] } } : {}),
    ...(lights.length ? { lights } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

/** A zip of a .3ds with the pictures its materials map: the first .3ds read with the zip's other files beside it. */
export function parse3dsZip(bytes: Uint8Array): MeshFile {
  const files = new Map<string, Uint8Array>();
  const models: string[] = [];
  for (const [path, read] of unzip(bytes)) {
    if (path.endsWith("/")) continue;
    if (/\.3ds$/i.test(path)) models.push(path);
    files.set(path.split(/[\\/]/).pop() ?? path, read());
  }
  if (models.length === 0) throw new Error("the zip holds no 3DS file");
  const name = models[0].split(/[\\/]/).pop() ?? models[0];
  const file = parse3ds(files.get(name) ?? new Uint8Array(), files);
  if (models.length === 1) return file;
  return { ...file, warnings: [...(file.warnings ?? []), `${models.length - 1} more 3DS ${models.length === 2 ? "file" : "files"} in the zip ${models.length === 2 ? "is" : "are"} not read`] };
}
