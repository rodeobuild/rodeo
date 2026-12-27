// Checks Rodeo's own deflate against Node's zlib, the strict reader every other program agrees with.
// Run from web/: npx tsx packages/codecs/src/flate.check.ts
// Big skewed input makes Huffman trees deeper than deflate's 15-bit limit; the cut codes must still form a
// complete code, or zlib refuses the stream ("invalid literal/lengths set") while Rodeo's own inflate reads it.

import { deflateRawSync, inflateRawSync, inflateSync } from "node:zlib";
import { deflate, inflate, inflateRaw, inflateRawWithin, MAX_INFLATED_BYTES } from "./flate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether zlib reads the stream back to `data`; the error when it refuses. */
function zlibReads(z: Uint8Array, data: Uint8Array): true | string {
  try {
    return same(new Uint8Array(inflateSync(z)), data) ? true : "different bytes";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// Symbols with Fibonacci counts, shuffled so few repeat: the deepest Huffman tree for their number.
function fibonacci(symbols: number): Uint8Array {
  const out: number[] = [];
  let a = 1;
  let b = 1;
  for (let s = 0; s < symbols; s++) {
    for (let i = 0; i < a; i++) out.push(s * 6 + 1);
    [a, b] = [b, a + b];
  }
  let seed = 7;
  for (let i = out.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return Uint8Array.from(out);
}

for (const symbols of [12, 20, 26, 32]) {
  const data = fibonacci(symbols);
  const z = deflate(data);
  const read = zlibReads(z, data);
  check(read === true, `Fibonacci counts, ${symbols} symbols (${data.length.toLocaleString("en")} bytes): zlib reads it back${read === true ? "" : ` (${read})`}`);
  check(same(inflate(z), data), `Fibonacci counts, ${symbols} symbols: Rodeo's inflate reads it back`);
}

// Text that repeats with changes, as an XML model does, in sizes past one block.
const words = ["<vertex", ' x="', '" y="', '" z="', '"/>\n', "<triangle", ' v1="', '" v2="', '" v3="'];
const text: string[] = [];
let seed = 3;
while (text.length < 600_000) {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  text.push(words[seed % words.length], String((seed >> 8) % 100000));
}
const xml = new TextEncoder().encode(text.join(""));
for (const size of [1000, 100_000, 1_000_000, xml.length]) {
  const data = xml.subarray(0, size);
  const z = deflate(data);
  const read = zlibReads(z, data);
  check(read === true && z.length < data.length, `model-like text, ${size.toLocaleString("en")} bytes: zlib reads it back, ${z.length.toLocaleString("en")} bytes${read === true ? "" : ` (${read})`}`);
}
check(zlibReads(deflate(new Uint8Array(0)), new Uint8Array(0)) === true, "nothing: zlib reads an empty stream");
check(zlibReads(deflate(new Uint8Array(70_000).fill(65)), new Uint8Array(70_000).fill(65)) === true, "one byte repeated: zlib reads it back");

// Raw deflate (a Revit partition's gzip members): read after a dictionary, and refused where zlib refuses, since a
// false gzip start inside a partition must fail rather than inflate to garbage.
{
  const dict = new TextEncoder().encode("Grid Level Wall ".repeat(64));
  const body = new TextEncoder().encode("Grid A Grid B Level 1 Wall Wall Grid C ".repeat(40));
  const raw = new Uint8Array(deflateRawSync(body, { dictionary: dict }));
  check(same(inflateRaw(raw, dict), body), "raw deflate after a dictionary: Rodeo's inflate gives zlib's bytes");
  /** Bits packed least significant first, as deflate packs them. */
  const pack = (bits: number[]): Uint8Array => {
    const out = new Uint8Array(Math.ceil(bits.length / 8) + 4);
    bits.forEach((b, i) => (out[i >> 3] |= b << (i & 7)));
    return out;
  };
  const refused = (z: Uint8Array): [boolean, boolean] => {
    let ours = false;
    let zlib = false;
    try {
      inflateRaw(z);
    } catch {
      ours = true;
    }
    try {
      inflateRawSync(z);
    } catch {
      zlib = true;
    }
    return [ours, zlib];
  };
  // a stored block whose length's complement is wrong
  const [a1, a2] = refused(new Uint8Array([0x01, 0x04, 0x00, 0x00, 0x00, 0x67, 0x72, 0x69, 0x64]));
  check(a1 && a2, "a stored block with a bad length complement is refused, as zlib refuses it");
  // a dynamic block whose code-length code has four 1-bit codes (over-subscribed), then one with a lone 1-bit code
  const header = [1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const [b1, b2] = refused(pack([...header, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]));
  check(b1 && b2, "a code-length code with more codes than room is refused, as zlib refuses it");
  const [c1, c2] = refused(pack([...header, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  check(c1 && c2, "a code-length code with room left over is refused, as zlib refuses it");
}

// the output limit: a stream that inflates past it is refused with the reason, not inflated until memory runs out.
// Zeros (matches, a zip bomb's shape) and random bytes (stored blocks) each give a stream far smaller than its output.
{
  const zeros = new Uint8Array(deflateRawSync(new Uint8Array(4 << 20)));
  const noise = new Uint8Array(1 << 20);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24 ^ (i >>> 7);
  const stored = new Uint8Array(deflateRawSync(noise, { level: 0 }));
  const refused = (f: () => unknown): string => {
    try {
      f();
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  check(refused(() => inflateRawWithin(zeros, new Uint8Array(0), 1 << 20)) === "it inflates to more than 1 GB", "zeros past the limit: refused with the reason");
  check(same(inflateRawWithin(zeros, new Uint8Array(0), 8 << 20), new Uint8Array(4 << 20)), "zeros under the limit: all four MB come back");
  check(refused(() => inflateRawWithin(stored, new Uint8Array(0), 512 << 10)) === "it inflates to more than 1 GB", "stored blocks past the limit: refused");
  check(same(inflateRawWithin(stored, new Uint8Array(0), 2 << 20), noise), "stored blocks under the limit: the same bytes");
  check(MAX_INFLATED_BYTES === 1 << 30, "the limit a file gets is 1 GB");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
