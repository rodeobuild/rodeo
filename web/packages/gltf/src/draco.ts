// Draco geometry (KHR_draco_mesh_compression) unpacked before a glTF is read: each packed primitive gets plain
// accessors over bytes added to the file, so both readers see an ordinary glTF 2.0. Google's decoder (draco3d,
// Apache-2.0) does the unpacking; it is a WebAssembly module that a program starts once, with loadDraco, when a file
// needs it. 3D Tiles hold glTF, and an I3S node can be a Draco mesh of its own: they use it from here.

import { type Json, makeGlb, mentions, openGltf } from "./container.ts";
import { bufferBytes } from "./read.ts";

const DRACO = "KHR_draco_mesh_compression";

/** What is used of draco3d's decoder (its draco_decoder.idl). */
interface Decoder {
  GetEncodedGeometryType(buffer: unknown): number;
  DecodeBufferToMesh(buffer: unknown, mesh: DracoMesh): { ok(): boolean; error_msg(): string };
  GetAttributeByUniqueId(mesh: DracoMesh, id: number): Attribute;
  GetAttributeId(mesh: DracoMesh, type: number): number;
  GetAttribute(mesh: DracoMesh, id: number): Attribute;
  GetAttributeMetadata(mesh: DracoMesh, id: number): { ptr: number };
  GetAttributeDataArrayForAllPoints(mesh: DracoMesh, a: Attribute, type: number, size: number, into: number): boolean;
  GetTrianglesUInt32Array(mesh: DracoMesh, size: number, into: number): boolean;
}
interface DracoMesh {
  ptr: number;
  num_points(): number;
  num_faces(): number;
}
interface Attribute {
  ptr: number;
  num_components(): number;
}
interface DracoModule {
  HEAPU8: Uint8Array;
  TRIANGULAR_MESH: number;
  POSITION: number;
  DT_INT8: number;
  DT_UINT8: number;
  DT_INT16: number;
  DT_UINT16: number;
  DT_UINT32: number;
  DT_FLOAT32: number;
  Decoder: new () => Decoder;
  DecoderBuffer: new () => { Init(bytes: Int8Array, length: number): void };
  MetadataQuerier: new () => { HasEntry(m: { ptr: number }, name: string): boolean; GetDoubleEntry(m: { ptr: number }, name: string): number };
  Mesh: new () => DracoMesh;
  destroy(it: unknown): void;
  _malloc(n: number): number;
  _free(at: number): void;
}

let draco: DracoModule | null = null;

/**
 * Starts the Draco decoder, once: files read after it have their Draco geometry. `wasm` is where a browser program
 * serves draco3d's draco_decoder.wasm (its URL); under Node leave it out, and draco3d finds its own.
 */
export async function loadDraco(wasm?: string): Promise<void> {
  if (draco) return;
  // @ts-expect-error draco3d has no types: DracoModule above has what is used of it
  const loaded = (await import("draco3d/draco_decoder_nodejs.js")) as unknown as { default: (options?: { locateFile?: () => string }) => Promise<DracoModule> };
  draco = await loaded.default(wasm === undefined ? {} : { locateFile: () => wasm });
}

/** Whether loadDraco has been. */
export const dracoLoaded = (): boolean => draco !== null;

/** Whether a glTF's JSON names Draco geometry. */
export const hasDraco = (gltf: Uint8Array): boolean => mentions(gltf, DRACO);

/** A Draco mesh: its corners' numbers for three vertices a face, and each attribute asked for, a number of values a point. */
export interface DracoGeometry {
  points: number;
  triangles: Uint32Array;
  attributes: (Uint8Array | null)[];
  /** values a point has in each */
  sizes: number[];
}

/** One attribute to take out: by its id in the Draco data (glTF), or as its positions, with the scale I3S notes on them. */
export type DracoWant = { id: number; componentType: number } | "position";

/** Unpacks a Draco mesh (loadDraco first); throws when the data is not a whole one. An attribute it hasn't is null. */
export function decodeDraco(bytes: Uint8Array, want: readonly DracoWant[]): DracoGeometry {
  if (!draco) throw new Error("the Draco decoder has not been started (loadDraco)");
  const m = draco;
  const TYPES: Readonly<Record<number, readonly [type: number, bytes: number]>> = { 5120: [m.DT_INT8, 1], 5121: [m.DT_UINT8, 1], 5122: [m.DT_INT16, 2], 5123: [m.DT_UINT16, 2], 5125: [m.DT_UINT32, 4], 5126: [m.DT_FLOAT32, 4] };
  const made: unknown[] = [];
  const keep = <T>(it: T): T => (made.push(it), it);
  /** what the decoder writes into its own memory, copied out of it */
  const taken = (length: number, write: (at: number) => boolean): Uint8Array => {
    const at = m._malloc(Math.max(length, 1));
    try {
      if (!write(at)) throw new Error("the Draco data is cut short");
      return m.HEAPU8.slice(at, at + length);
    } finally {
      m._free(at);
    }
  };
  try {
    const decoder = keep(new m.Decoder());
    const buffer = keep(new m.DecoderBuffer());
    buffer.Init(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), bytes.byteLength);
    if (decoder.GetEncodedGeometryType(buffer) !== m.TRIANGULAR_MESH) throw new Error("the Draco data holds no mesh");
    const mesh = keep(new m.Mesh());
    const status = decoder.DecodeBufferToMesh(buffer, mesh);
    if (!status.ok() || !mesh.ptr) throw new Error(`the Draco data could not be decoded (${status.error_msg()})`);
    const points = mesh.num_points();
    const corners = mesh.num_faces() * 3;
    const triangles = new Uint32Array(taken(corners * 4, (at) => decoder.GetTrianglesUInt32Array(mesh, corners * 4, at)).buffer);
    const sizes: number[] = [];
    const attributes = want.map((w, i): Uint8Array | null => {
      let a: Attribute;
      let id = -1;
      if (w === "position") {
        id = decoder.GetAttributeId(mesh, m.POSITION);
        if (id < 0) return null;
        a = decoder.GetAttribute(mesh, id);
      } else a = decoder.GetAttributeByUniqueId(mesh, w.id);
      const [type, width] = w === "position" ? TYPES[5126] : (TYPES[w.componentType] ?? TYPES[5126]);
      if (!a.ptr) return null;
      sizes[i] = a.num_components();
      const length = points * sizes[i] * width;
      const out = taken(length, (at) => decoder.GetAttributeDataArrayForAllPoints(mesh, a, type, length, at));
      if (w === "position") {
        // I3S packs a geographic layer's degrees scaled up to the size of its metres, and notes by how much
        const notes = decoder.GetAttributeMetadata(mesh, id);
        const ask = keep(new m.MetadataQuerier());
        const v = new Float32Array(out.buffer);
        ["i3s-scale_x", "i3s-scale_y"].forEach((name, axis) => {
          if (!notes.ptr || !ask.HasEntry(notes, name)) return;
          const scale = ask.GetDoubleEntry(notes, name);
          for (let k = axis; k < v.length; k += sizes[i]) v[k] *= scale;
        });
      }
      return out;
    });
    return { points, triangles, attributes, sizes };
  } finally {
    for (const it of made.reverse()) m.destroy(it);
  }
}

const TYPE_OF: readonly string[] = ["", "SCALAR", "VEC2", "VEC3", "VEC4"];

/**
 * The glTF with its Draco primitives unpacked (loadDraco first). One whose data doesn't decode stays as it is, and the
 * reader counts it as left out. `files` are those beside a .gltf, by lower-case base name.
 */
export function undraco(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const file = openGltf(bytes);
  if (!file) return bytes;
  const { json, bin } = file;
  const list = (part: string): Json[] => (Array.isArray(json[part]) ? json[part] : (json[part] = []));
  const buffers = list("buffers");
  const views = list("bufferViews");
  const accessors = list("accessors");
  // the unpacked bytes go in the .glb's own buffer, after what it has; a .gltf gets one, before its others
  const own = bin !== null && buffers[0] !== undefined && buffers[0].uri === undefined;
  const moved = own ? 0 : 1;
  const chunks: Uint8Array[] = own ? [bin] : [];
  let length = own ? bin.length : 0;
  const pad = (): void => {
    const by = -length & 3;
    if (by) chunks.push(new Uint8Array(by));
    length += by;
  };
  const added: Json[] = [];
  const put = (data: Uint8Array, accessor: Json): number => {
    pad();
    added.push({ buffer: 0, byteOffset: length, byteLength: data.length });
    chunks.push(data);
    length += data.length;
    return accessors.push({ ...accessor, bufferView: views.length + added.length - 1, byteOffset: 0 }) - 1;
  };
  const sources = new Map<number, Uint8Array | null>();
  const source = (i: number): Uint8Array | null => {
    if (!sources.has(i)) sources.set(i, i === 0 && own ? bin : bufferBytes(buffers[i]?.uri, files));
    return sources.get(i)!;
  };

  let unpacked = 0;
  for (const mesh of list("meshes")) {
    for (const prim of Array.isArray(mesh?.primitives) ? (mesh.primitives as Json[]) : []) {
      const packed = prim?.extensions?.[DRACO] as { bufferView?: number; attributes?: Record<string, number> } | undefined;
      if (!packed || typeof packed.attributes !== "object" || packed.attributes === null) continue;
      const view = views[packed.bufferView ?? -1];
      const from = view && source(view.buffer);
      if (!view || !from) continue;
      const names = Object.keys(packed.attributes).filter((n) => accessors[prim.attributes?.[n]] !== undefined);
      try {
        const at = Number(view.byteOffset ?? 0);
        const got = decodeDraco(from.subarray(at, at + Number(view.byteLength)), names.map((n) => ({ id: packed.attributes![n], componentType: Number(accessors[prim.attributes[n]].componentType) })));
        const attributes: Json = { ...prim.attributes };
        names.forEach((n, i) => {
          const data = got.attributes[i];
          const { componentType, normalized } = accessors[prim.attributes[n]];
          if (data) attributes[n] = put(data, { componentType, ...(normalized === undefined ? {} : { normalized }), count: got.points, type: TYPE_OF[got.sizes[i]] ?? "VEC4" });
        });
        prim.indices = put(new Uint8Array(got.triangles.buffer), { componentType: 5125, count: got.triangles.length, type: "SCALAR" });
        prim.attributes = attributes;
        // the decoder gives a strip's triangles one by one
        prim.mode = 4;
        delete prim.extensions[DRACO];
        unpacked++;
      } catch {
        // left packed
      }
    }
  }
  const without = (part: string): void => {
    if (Array.isArray(json[part])) json[part] = json[part].filter((e: unknown) => e !== DRACO);
  };
  without("extensionsRequired");
  without("extensionsUsed");
  if (!unpacked) return bin ? makeGlb(json, [bin]) : new TextEncoder().encode(JSON.stringify(json));
  if (moved) {
    for (const v of views) {
      if (typeof v?.buffer === "number") v.buffer += moved;
      for (const e of Object.values((v?.extensions ?? {}) as Record<string, Json>)) if (typeof e?.buffer === "number") e.buffer += moved;
    }
    buffers.unshift({});
  }
  views.push(...added);
  buffers[0].byteLength = length;
  return makeGlb(json, chunks);
}
