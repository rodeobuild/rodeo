// The MilkShape 3D reader (.ms3d): the binary model file of Chumbalum Soft's MilkShape 3D, versions 3 and 4. Read from the
// public MilkShape 3D file format description (the ms3dspec.h layout: the header, the vertex, triangle, group and
// material records, and the animation header with its joints); no code is taken from another reader.
//
// Layout, little-endian: the 10 bytes "MS3D000000", an int32 version (3 or 4); uint16 vertex count, then 15-byte vertices
// (flags, x y z as floats, bone id, reference count); uint16 triangle count, then 70-byte triangles (flags, 3 vertex
// indices, 3 vertex normals, 3 s and 3 t floats, smoothing group, group index); uint16 group count, then groups (flags,
// a 32-byte name, a uint16 triangle count and its uint16 indices, an int8 material index, -1 for none); uint16 material
// count, then 361-byte materials (32-byte name, ambient, diffuse, specular and emissive as 4 floats each, shininess,
// transparency, a mode byte, a 128-byte texture path and a 128-byte alpha map path); then the animation header (fps,
// current time, total frames) and the joint count. Joints are counted in `skipped` and not read; anything after them
// (comments, model extras) is not read.
//
// One part per group: its triangles, coloured by the material's diffuse red, green and blue, with the material's texture
// (found by base name in `files`) placed by each triangle's s and t. The material's "transparency" field is read as the
// part's opacity: in twospheres_withmats.ms3d it equals the diffuse colour's alpha (1.0 and 0.84), so the field holds
// the opacity whatever its name says (docs/formats/ms3d.md).
//
// Axes: MilkShape is y up. A file does not say its units, so `frame` is left unset; the points come in as they are.
// The handedness is checked against the other Wuson models in the public samples (docs/formats/ms3d.md).

import { baseKey, decodeLatin1, type MeshModel, type MeshPart, type MeshTexture, type MeshPartDraft, flatPart } from "@rodeo.build/format";
import { pictureOf } from "@rodeo.build/codecs";

const HEADER = "MS3D000000";
const VERTEX_SIZE = 15;
const TRIANGLE_SIZE = 70;
const MATERIAL_SIZE = 361;

function cstring(bytes: Uint8Array, at: number, len: number): string {
  let end = at;
  while (end < at + len && bytes[end] !== 0) end++;
  return decodeLatin1(bytes.subarray(at, end));
}

export function readMs3d(bytes: Uint8Array, _name: string, files?: ReadonlyMap<string, Uint8Array>): MeshModel {
  if (bytes.byteLength < 14 || cstring(bytes, 0, 10) !== HEADER) throw new Error("not a MilkShape 3D file: it does not start MS3D000000");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = dv.getInt32(10, true);
  if (version !== 3 && version !== 4) throw new Error(`MilkShape 3D version ${version} is not read: 3 and 4`);
  let p = 14;
  const need = (n: number) => {
    if (p + n > bytes.byteLength) throw new Error("the MilkShape 3D file is cut short");
  };
  const u16 = (): number => {
    need(2);
    const v = dv.getUint16(p, true);
    p += 2;
    return v;
  };
  const f32 = (): number => {
    need(4);
    const v = dv.getFloat32(p, true);
    p += 4;
    return v;
  };

  const nv = u16();
  const verts: [number, number, number][] = [];
  need(nv * VERTEX_SIZE);
  for (let i = 0; i < nv; i++) {
    p += 1; // flags
    verts.push([f32(), f32(), f32()]);
    p += 2; // bone id, reference count
  }

  const nt = u16();
  need(nt * TRIANGLE_SIZE);
  const tris: { v: [number, number, number]; s: [number, number, number]; t: [number, number, number] }[] = [];
  for (let i = 0; i < nt; i++) {
    p += 2; // flags
    const v: [number, number, number] = [u16(), u16(), u16()];
    p += 36; // vertex normals
    const s: [number, number, number] = [f32(), f32(), f32()];
    const t: [number, number, number] = [f32(), f32(), f32()];
    p += 2; // smoothing group, group index
    tris.push({ v, s, t });
  }

  const ng = u16();
  const groups: { name: string; tris: number[]; material: number }[] = [];
  for (let g = 0; g < ng; g++) {
    p += 1; // flags
    need(32);
    const gname = cstring(bytes, p, 32);
    p += 32;
    const n = u16();
    need(n * 2 + 1);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) idx.push(u16());
    const material = dv.getInt8(p);
    p += 1;
    groups.push({ name: gname, tris: idx, material });
  }

  const nm = u16();
  const materials: { diffuse: [number, number, number, number]; transparency: number; texture: string }[] = [];
  need(nm * MATERIAL_SIZE);
  for (let m = 0; m < nm; m++) {
    p += 32; // name
    p += 16; // ambient
    const diffuse: [number, number, number, number] = [f32(), f32(), f32(), f32()];
    p += 16 + 16; // specular, emissive
    p += 4; // shininess
    const transparency = f32();
    p += 1; // mode
    const texture = cstring(bytes, p, 128);
    p += 128 + 128; // texture, alpha map
    materials.push({ diffuse, transparency, texture });
  }

  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  // animation header: fps, current time, total frames, then the joint count
  p += 12;
  let joints = 0;
  if (p + 2 <= bytes.byteLength) joints = u16();
  if (joints) skipped.joint = joints;

  const textures: MeshTexture[] = [];
  const textureIndex = new Map<string, number>();
  const loadTexture = (path: string): number | undefined => {
    const hit = textureIndex.get(path);
    if (hit !== undefined) return hit;
    const base = baseKey(path);
    let found: Uint8Array | undefined;
    for (const [k, v] of files ?? []) if (baseKey(k) === base) found = v;
    if (!found) {
      warnings.push(`texture "${path}" is not among the picked files`);
      return undefined;
    }
    const pic = pictureOf(found, path);
    if (!pic) {
      warnings.push(`texture "${path}" is not a PNG, JPEG, WebP, GIF, BMP or readable TGA`);
      return undefined;
    }
    const leaf = path.split(/[\\/]/).pop() ?? path;
    const dot = leaf.lastIndexOf(".");
    textures.push({ name: dot > 0 ? leaf.slice(0, dot) : leaf, image: pic.image, mime: pic.mime, size: 1 });
    textureIndex.set(path, textures.length - 1);
    return textures.length - 1;
  };

  const parts: MeshPart[] = [];
  groups.forEach((g, gi) => {
    const part: MeshPartDraft = { name: g.name || `group ${gi + 1}`, faces: [] };
    const mat = g.material >= 0 && g.material < materials.length ? materials[g.material] : undefined;
    if (mat) {
      part.color = { r: mat.diffuse[0], g: mat.diffuse[1], b: mat.diffuse[2] };
      if (mat.transparency > 0 && mat.transparency < 1) part.opacity = mat.transparency;
      if (mat.texture) {
        const ti = loadTexture(mat.texture);
        if (ti !== undefined) {
          part.texture = ti;
          part.uvs = [];
        }
      }
    }
    for (const ti of g.tris) {
      const t = tris[ti];
      if (!t) throw new Error(`group "${g.name}" uses triangle ${ti}, but the file has ${nt}`);
      const pts = t.v.map((vi) => {
        const v = verts[vi];
        if (!v) throw new Error(`a triangle uses vertex ${vi}, but the file has ${nv}`);
        return v;
      });
      part.faces.push([...pts[0]!, ...pts[1]!, ...pts[2]!]);
      if (part.uvs) part.uvs.push([t.s[0], t.t[0], t.s[1], t.t[1], t.s[2], t.t[2]]);
    }
    if (part.faces.length) parts.push(flatPart(part));
  });

  if (parts.length === 0) throw new Error("the MilkShape 3D file has no triangles to draw");
  return {
    parts,
    skipped,
    ...(textures.length ? { textures } : {}),
    ...(warnings.length ? { warnings } : {}),
  };
}
