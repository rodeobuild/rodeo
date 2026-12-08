// The byte setters write what a DataView writes, for every kind of number (negative, fractional,
// too big, not a number) at every offset inside the bytes, and throw where a DataView throws.
// Run: npx tsx packages/codecs/src/bytes.check.ts (from web/)

import { setI16, setI32, setU16, setU32, setU64 } from "./bytes.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const NUMBERS = [0, 1, -1, 255, 256, 0x7fff, 0x8000, -0x8000, 0xffff, 0x10000, 0x7fffffff, 0x80000000, -0x80000000, 0xffffffff, 2 ** 32, 2 ** 40 + 5, -(2 ** 40) - 5, 1.5, -1.5, 0.999, 1e20, -1e20, NaN, Infinity, -Infinity, -0];
const BIGS = [0n, 1n, 0xffn, 0x1_0000_0000n, 0xffff_ffff_ffff_ffffn, 0x1_0000_0000_0000_0000n + 3n, -1n, -(2n ** 63n), 123456789012345678n];

const pairs: [string, (b: Uint8Array, o: number, v: number) => void, (d: DataView, o: number, v: number) => void, number][] = [
  ["setU16", setU16, (d, o, v) => d.setUint16(o, v, true), 2],
  ["setI16", setI16, (d, o, v) => d.setInt16(o, v, true), 2],
  ["setU32", setU32, (d, o, v) => d.setUint32(o, v, true), 4],
  ["setI32", setI32, (d, o, v) => d.setInt32(o, v, true), 4],
];
const thrown = (f: () => void): string | null => {
  try {
    f();
    return null;
  } catch (err) {
    return err instanceof Error ? err.constructor.name : "?";
  }
};
for (const [name, set, viaView, size] of pairs) {
  let alike = 0;
  let tried = 0;
  for (const v of NUMBERS)
    for (let off = 0; off <= 10 - size; off++) {
      const a = new Uint8Array(12).fill(0xaa);
      const b = new Uint8Array(12).fill(0xaa);
      set(a.subarray(1, 11), off, v);
      viaView(new DataView(b.buffer, 1, 10), off, v);
      tried++;
      if (a.every((x, i) => x === b[i])) alike++;
    }
  const outside = [-1, 11 - size, 1.5, 100].every((off) => thrown(() => set(new Uint8Array(10), off, 1)) === thrown(() => viaView(new DataView(new ArrayBuffer(10)), off, 1)));
  check(alike === tried && outside, `${name} writes what a DataView writes (${alike}/${tried}) and throws where it throws`);
}
{
  let alike = 0;
  let tried = 0;
  for (const v of BIGS)
    for (let off = 0; off <= 4; off++) {
      const a = new Uint8Array(12).fill(0xaa);
      const b = new Uint8Array(12).fill(0xaa);
      setU64(a, off, v);
      new DataView(b.buffer).setBigUint64(off, v, true);
      tried++;
      if (a.every((x, i) => x === b[i])) alike++;
    }
  const outside = [-1, 5, 100].every((off) => thrown(() => setU64(new Uint8Array(12), off, 1n)) === thrown(() => new DataView(new ArrayBuffer(12)).setBigUint64(off, 1n, true)));
  check(alike === tried && outside, `setU64 writes what a DataView writes (${alike}/${tried}) and throws where it throws`);
}

if (failures) {
  console.log(`\n${failures} bytes check(s) failed`);
  process.exit(1);
}
console.log("\nall bytes checks passed");
