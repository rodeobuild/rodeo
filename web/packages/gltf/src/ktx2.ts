// KTX2 pictures (KHR_texture_basisu) unpacked before a glTF is read: each becomes a PNG inside the file, so both readers
// see an ordinary glTF 2.0. Basis Universal's transcoder (Apache-2.0) does the unpacking. It is not part of this package:
// the program gives it to loadBasis, once, when a file needs it (three.js ships it, in examples/jsm/libs/basis).

import { encodePng } from "@rodeo.build/codecs";
import { appender, dropExtension, type Json, mentions, openGltf } from "./container.ts";
import { bufferBytes } from "./read.ts";

const BASISU = "KHR_texture_basisu";

/** The transcoder's two files: basis_transcoder.js (its text's bytes) and basis_transcoder.wasm. */
export interface BasisFiles {
  script: Uint8Array;
  wasm: Uint8Array;
}

/** What is used of the transcoder. */
interface Ktx2File {
  isValid(): boolean;
  getImageLevelInfo(level: number, layer: number, face: number): { origWidth: number; origHeight: number };
  getLevels(): number;
  getHasAlpha(): boolean;
  startTranscoding(): boolean;
  getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
  transcodeImage(into: Uint8Array, level: number, layer: number, face: number, format: number, flags: number, channel0: number, channel1: number): boolean;
  close(): void;
  delete(): void;
}
interface BasisModule {
  initializeBasis(): void;
  KTX2File: new (bytes: Uint8Array) => Ktx2File;
}

/** the transcoder's number for plain 8-bit RGBA (its transcoder_texture_format) */
const RGBA32 = 13;
/** a picture wider or taller than this is taken at the first smaller size the file holds */
const MAX_SIDE = 4096;

let basis: BasisModule | null = null;

/** Starts the transcoder, once: files read after it have their KTX2 pictures. */
export async function loadBasis(files: BasisFiles): Promise<void> {
  if (basis) return;
  // the script is a plain one that declares BASIS; under Node it asks for require, __filename and __dirname
  const script = new TextDecoder().decode(files.script);
  const make = new Function("require", "__filename", "__dirname", `${script}\nreturn BASIS;`) as (...node: unknown[]) => (options: { wasmBinary: Uint8Array }) => Promise<BasisModule>;
  const node = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process?.getBuiltinModule;
  const loaded = await make((id: string) => node?.(id), "", "")({ wasmBinary: files.wasm });
  loaded.initializeBasis();
  basis = loaded;
}

/** Whether loadBasis has been. */
export const basisLoaded = (): boolean => basis !== null;

/** Whether a glTF's JSON names KTX2 pictures. */
export const hasKtx2 = (gltf: Uint8Array): boolean => mentions(gltf, BASISU);

/** A KTX2 picture as a PNG (loadBasis first): its first face and layer. Throws when it can't be unpacked. */
export function ktx2ToPng(bytes: Uint8Array): Uint8Array {
  if (!basis) throw new Error("the Basis transcoder has not been started (loadBasis)");
  const file = new basis.KTX2File(bytes);
  try {
    if (!file.isValid() || !file.startTranscoding()) throw new Error("not a KTX2 picture Basis Universal reads");
    let level = 0;
    let size = file.getImageLevelInfo(0, 0, 0);
    while (Math.max(size.origWidth, size.origHeight) > MAX_SIDE && level + 1 < file.getLevels()) size = file.getImageLevelInfo(++level, 0, 0);
    const { origWidth: width, origHeight: height } = size;
    const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, RGBA32));
    if (rgba.length < width * height * 4 || !file.transcodeImage(rgba, level, 0, 0, RGBA32, 0, -1, -1)) throw new Error("the KTX2 picture could not be unpacked");
    if (file.getHasAlpha()) return encodePng(width, height, 4, rgba);
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      rgb[3 * i] = rgba[4 * i];
      rgb[3 * i + 1] = rgba[4 * i + 1];
      rgb[3 * i + 2] = rgba[4 * i + 2];
    }
    return encodePng(width, height, 3, rgb);
  } finally {
    file.close();
    file.delete();
  }
}

/**
 * The glTF with the KTX2 pictures its materials show made PNGs (loadBasis first). A texture that has a picture of another type as well
 * keeps that one; a KTX2 that can't be unpacked stays, and the reader warns of it. `files` are those beside a .gltf,
 * by lower-case base name.
 */
export function unktx2(bytes: Uint8Array, files?: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const file = openGltf(bytes);
  if (!file) return bytes;
  const { json, bin } = file;
  const textures: Json[] = Array.isArray(json.textures) ? json.textures : [];
  const images: Json[] = Array.isArray(json.images) ? json.images : [];
  const room = appender(json, bin);
  const beside = (uri: unknown): Uint8Array | null => {
    if (typeof uri !== "string") return null;
    if (uri.startsWith("data:")) return bufferBytes(uri, files);
    let name = uri.split(/[\\/]/).pop()!;
    try {
      name = decodeURIComponent(name);
    } catch {
      // not percent-encoded after all
    }
    return files?.get(name.toLowerCase()) ?? null;
  };
  /** a KTX2 image's bytes: in the file, in its address, or beside it */
  const bytesOf = (image: Json): Uint8Array | null => {
    const view = json.bufferViews?.[image.bufferView];
    if (!view) return beside(image.uri);
    const from = view.buffer === 0 && room.own ? bin : bufferBytes(json.buffers?.[view.buffer]?.uri, files);
    const at = Number(view.byteOffset ?? 0);
    return from ? from.subarray(at, at + Number(view.byteLength)) : null;
  };
  const made = new Set<number>();
  let left = false;
  // only the pictures a reader shows: the materials' base colour (or diffuse) ones, not normal or roughness maps
  const shown = new Set<unknown>();
  for (const m of Array.isArray(json.materials) ? (json.materials as Json[]) : []) {
    shown.add(m?.pbrMetallicRoughness?.baseColorTexture?.index);
    shown.add(m?.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture?.index);
  }
  for (const [index, texture] of textures.entries()) {
    if (!shown.has(index)) continue;
    const source: unknown = texture?.extensions?.[BASISU]?.source;
    if (typeof source !== "number" || texture.source !== undefined || !images[source]) continue;
    const image = images[source];
    if (!made.has(source)) {
      try {
        const from = bytesOf(image);
        if (!from) throw new Error("not given");
        const png = ktx2ToPng(from);
        image.bufferView = room.put(png);
        image.mimeType = "image/png";
        delete image.uri;
        made.add(source);
      } catch {
        left = true;
        continue;
      }
    }
    texture.source = source;
    delete texture.extensions[BASISU];
  }
  if (!made.size) return bytes;
  if (!left && !textures.some((t) => t?.extensions?.[BASISU])) dropExtension(json, BASISU);
  return room.done();
}
