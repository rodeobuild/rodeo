// The four 32-bit hashes behind an MVR file's UUIDs (mvr.ts's uuidOf): FNV-1a over the text, from seeds 0 to 3. From
// stage.wasm when it is in use (module 64, op 6401), else the TypeScript body here, which gives the same numbers.

import { wasm } from "./wasm.ts";

/** The four hashes of `text`, seeds 0 to 3, each as an unsigned 32-bit number. */
// the fast lane's buffers, kept from call to call: the character codes in, the four hashes out
let codes = new Float64Array(64);
const hashes = new Float64Array(4);

export function uuidHashes(text: string): number[] {
  if (codes.length < text.length) codes = new Float64Array(2 * text.length);
  for (let i = 0; i < text.length; i++) codes[i] = text.charCodeAt(i);
  const n = wasm.fastInto(6401, codes.subarray(0, text.length), hashes);
  if (n < 0) return uuidHashesTs(text);
  return [hashes[0]!, hashes[1]!, hashes[2]!, hashes[3]!];
}

/** uuidHashes' TypeScript body (the one that runs without stage.wasm). */
export function uuidHashesTs(text: string): number[] {
  return [0, 1, 2, 3].map((seed) => hash32(text, seed));
}

/** FNV-1a over the text, from a seed, as 32 bits. */
function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ Math.imul(seed + 1, 0x9e3779b1)) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
