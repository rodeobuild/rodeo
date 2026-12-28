// A glTF as its JSON and its binary chunk, and back, for the steps that rewrite a file before it is read: glTF 1.0
// brought up to 2.0 (gltf1.ts) and Draco geometry unpacked (draco.ts). Both readers, read.ts and the Rust, then see an
// ordinary glTF 2.0.

/** the parts of a glTF's JSON that are rewritten: whatever the file has, not yet checked (read.ts checks it after) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

const MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

const viewOf = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The version in a .glb's header, or 0 for a file that is not one. */
export const glbVersion = (bytes: Uint8Array): number => (bytes.length >= 12 && viewOf(bytes).getUint32(0, true) === MAGIC ? viewOf(bytes).getUint32(4, true) : 0);

/** The bytes of the JSON of a .gltf, or of a .glb of either version. */
export function jsonBytes(bytes: Uint8Array): Uint8Array {
  const version = glbVersion(bytes);
  if (version === 0) return bytes;
  if (bytes.length < 20) return bytes.subarray(0, 0);
  // both begin with the JSON's length: a 1.0 header's fourth word, a 2.0 file's first chunk
  return bytes.subarray(20, 20 + viewOf(bytes).getUint32(12, true));
}

/** Whether the file's JSON has this text in it. */
export function mentions(bytes: Uint8Array, text: string): boolean {
  const json = jsonBytes(bytes);
  const want = new TextEncoder().encode(text);
  const last = json.length - want.length;
  for (let at = json.indexOf(want[0]); at >= 0 && at <= last; at = json.indexOf(want[0], at + 1)) {
    let k = 1;
    while (k < want.length && json[at + k] === want[k]) k++;
    if (k === want.length) return true;
  }
  return false;
}

/** The file's JSON and its binary: a .glb's first BIN chunk (2.0) or all that follows the JSON (1.0); null when it can't be told. */
export function openGltf(bytes: Uint8Array): { json: Json; bin: Uint8Array | null } | null {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(jsonBytes(bytes)));
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const version = glbVersion(bytes);
  if (version === 0) return { json, bin: null };
  let at = 20 + viewOf(bytes).getUint32(12, true);
  if (version === 1) return { json, bin: bytes.subarray(at) };
  while (at + 8 <= bytes.length) {
    const length = viewOf(bytes).getUint32(at, true);
    if (viewOf(bytes).getUint32(at + 4, true) === CHUNK_BIN) return { json, bin: bytes.subarray(at + 8, at + 8 + length) };
    at += 8 + length;
  }
  return { json, bin: null };
}

/**
 * Room for new bytes in an opened glTF: put() adds a bufferView over `data` and gives its number, and done() is the file
 * rebuilt as a .glb with them. The bytes go in the .glb's own buffer, after what it has; a .gltf gets one, before its others.
 */
export function appender(json: Json, bin: Uint8Array | null): { own: boolean; put(data: Uint8Array): number; done(): Uint8Array } {
  const list = (part: string): Json[] => (Array.isArray(json[part]) ? json[part] : (json[part] = []));
  const buffers = list("buffers");
  const views = list("bufferViews");
  const own = bin !== null && buffers[0] !== undefined && buffers[0].uri === undefined;
  const moved = own ? 0 : 1;
  const chunks: Uint8Array[] = own ? [bin] : [];
  let length = own ? bin.length : 0;
  const added: Json[] = [];
  return {
    own,
    put(data) {
      const by = -length & 3;
      if (by) chunks.push(new Uint8Array(by));
      length += by;
      added.push({ buffer: 0, byteOffset: length, byteLength: data.length });
      chunks.push(data);
      length += data.length;
      return views.length + added.length - 1;
    },
    done() {
      if (!added.length) return bin ? makeGlb(json, [bin]) : new TextEncoder().encode(JSON.stringify(json));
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
    },
  };
}

/** Takes an extension out of the lists of those a file uses and requires, once what it held has been unpacked. */
export function dropExtension(json: Json, name: string): void {
  for (const part of ["extensionsRequired", "extensionsUsed"]) if (Array.isArray(json[part])) json[part] = json[part].filter((e: unknown) => e !== name);
}

/** A 2.0 .glb of this JSON and these runs of binary, one after another (each a whole number of 4 bytes long but the last). */
export function makeGlb(json: Json, bin: readonly Uint8Array[]): Uint8Array {
  const pad = (n: number): number => (n + 3) & ~3;
  const text = new TextEncoder().encode(JSON.stringify(json));
  const binLength = pad(bin.reduce((n, b) => n + b.length, 0));
  const out = new Uint8Array(20 + pad(text.length) + (binLength ? 8 + binLength : 0));
  const v = viewOf(out);
  v.setUint32(0, MAGIC, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, pad(text.length), true);
  v.setUint32(16, CHUNK_JSON, true);
  out.set(text, 20);
  out.fill(0x20, 20 + text.length, 20 + pad(text.length));
  let at = 20 + pad(text.length);
  if (binLength) {
    v.setUint32(at, binLength, true);
    v.setUint32(at + 4, CHUNK_BIN, true);
    at += 8;
    for (const b of bin) {
      out.set(b, at);
      at += b.length;
    }
  }
  return out;
}
