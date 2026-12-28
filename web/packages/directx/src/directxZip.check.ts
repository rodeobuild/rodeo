// Checks the compressed .x forms (tzip, MSZIP text) under Node: a made-up file in one block, and one in two blocks where the
// second inflates after the first's bytes. Run from web/: npx tsx packages/directx/src/directxZip.check.ts </dev/null

import { deflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { readDirectX } from "./read.ts";
import { readDirectX as readDirectXWasm } from "./index.ts";
import { wasm } from "./wasm.ts";
import { faceCount, facesOf } from "@rodeo.build/format";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const plain = "xof 0303txt 0032\nMesh {\n 4;\n0;0;0;,\n1;0;0;,\n1;1;0;,\n0;1;0;;\n 2;\n 3;0,1,2;,\n 3;0,2,3;;\n}\n";
const bytes = new TextEncoder().encode(plain);
const cut = Math.floor(bytes.length / 2);
const u16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
const u32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const header = (form: string) => [...new TextEncoder().encode(`xof 0303${form}0032`)];

// one block: the whole body
function block(part: Uint8Array, dictionary: Uint8Array): number[] {
  const z = deflateRawSync(part, { dictionary: dictionary.length ? dictionary : undefined });
  const takes = z.length + 2;
  return [...u16(part.length), ...u16(takes), 0x43, 0x4b, ...z];
}
const body = bytes.subarray(16);
const one = new Uint8Array([...header("tzip"), ...u32(bytes.length), ...block(body, new Uint8Array(0))]);
const two = new Uint8Array([
  ...header("tzip"),
  ...u32(bytes.length),
  ...block(bytes.subarray(16, cut), new Uint8Array(0)),
  ...block(bytes.subarray(cut), bytes.subarray(16, cut)),
]);

const triangles = (m: ReturnType<typeof readDirectX>) => m.parts.reduce((a, p) => a + faceCount(p), 0);
const reference = readDirectX(bytes, "plain");
check(triangles(reference) === 2, "the plain text file has its two triangles");
const one_ = readDirectX(one, "one");
check(triangles(one_) === 2, `a tzip file in one MSZIP block reads with its two triangles (${triangles(one_)})`);
check(JSON.stringify(facesOf(one_.parts[0]!)) === JSON.stringify(facesOf(reference.parts[0]!)), "its corners are the plain file's");
const two_ = readDirectX(two, "two");
check(triangles(two_) === 2, `a tzip file in two blocks, the second after the first, reads (${triangles(two_)})`);
check(JSON.stringify(facesOf(two_.parts[0]!)) === JSON.stringify(facesOf(reference.parts[0]!)), "the two-block corners are the plain file's");

// a block whose size is wrong is refused, not read
const bad = new Uint8Array(one);
bad[20] ^= 1;
let refused = false;
try { readDirectX(bad, "bad"); } catch { refused = true; }
check(refused, "a block that does not inflate to the size it names is refused");

// the same files through directx.wasm, which must give the same model to the bit
await wasm.use(readFileSync(new URL("../directx.wasm", import.meta.url)));
for (const [label, file] of [["one block", one], ["two blocks", two], ["damaged", bad]] as const) {
  let a: unknown;
  let b: unknown;
  try { a = readDirectX(file, "z"); } catch (e) { a = String(e); }
  try { b = readDirectXWasm(file, "z"); } catch (e) { b = String(e); }
  check(differ(a, b) === "", `directx.wasm gives the same result as the TypeScript (${label})`);
}

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
