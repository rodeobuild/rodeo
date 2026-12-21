// The plug-in host's mesh digest hash (features/plugins/meshes.ts hashWords): two 32-bit hashes of a list of words, a
// multiply-and-xor pass each, from a seed. Lives in psd because psd has no dependents, so the module can change without
// rebuilding another (rust/src/hash.rs, operation 16). The module gives the two numbers; the text form is made here.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** The two hashes of the words (each unsigned), in psd.wasm when in use (operation 16). */
export function hashPair(words: Uint32Array, seed: number): [number, number] {
  const got = wasm.call(16, [new Uint8Array(words.buffer, words.byteOffset, words.byteLength), seed]);
  if (got === NO_WASM) return hashPairTs(words, seed);
  const v = got as Float64Array;
  return [v[0]!, v[1]!];
}

/** hashPair in TypeScript (the fallback, and the reference the module is checked against). */
export function hashPairTs(words: Uint32Array, seed: number): [number, number] {
  let a = 0x811c9dc5 ^ seed;
  let b = Math.imul(0x9747b28c ^ words.length, 0x5bd1e995) ^ seed;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    a = Math.imul(a ^ w, 0x01000193);
    b = Math.imul(b ^ w, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return [a >>> 0, b >>> 0];
}

/** Two 32-bit hashes of `words`, as base-36 text ("a.b"): the digest the plug-in host keeps. */
export function hashWords(words: Uint32Array, seed: number): string {
  const [a, b] = hashPair(words, seed);
  return a.toString(36) + "." + b.toString(36);
}
