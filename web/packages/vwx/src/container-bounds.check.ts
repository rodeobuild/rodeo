// npx tsx packages/vwx/src/container-bounds.check.ts — generated data only.
//
// The header's bounds, through both readers (readContainer and readContainerStream): a settings block that starts inside the fixed
// header or runs past the end of the file is refused; one that ends exactly at the end is a drawing of no records; a source that
// gives fewer bytes than the fixed header or the settings block needs is refused.
import assert from "node:assert/strict";
import { blankDrawing } from "./blank.ts";
import { setU32be, u32be } from "./bytes.ts";
import { bytesSource, readContainer, readContainerStream } from "./container.ts";

const blank = blankDrawing("mm");
const settingsLength = u32be(blank, 0);
const settingsOffset = u32be(blank, 8);

/** the blank drawing with the big-endian u32 at `at` set to `value` */
function withU32(at: number, value: number): Uint8Array {
  const out = blank.slice();
  setU32be(out, at, value);
  return out;
}

const outside: [string, Uint8Array][] = [
  ["settings block starting inside the fixed header", withU32(8, 0x40)],
  ["settings block starting past the end", withU32(8, blank.length + 16)],
  ["settings block as long as the file", withU32(0, blank.length)],
  ["settings block near 4 GB long", withU32(0, 0xfffffff0)],
];
for (const [what, bytes] of outside) {
  assert.throws(() => readContainer(bytes), /settings block is outside the file/, what);
  await assert.rejects(readContainerStream(bytesSource(bytes)), /settings block is outside the file/, what);
}

// only the header and its settings block, with the file size it holds made to match: read, with no records
const bare = blank.slice(0, settingsOffset + settingsLength);
setU32be(bare, 0x54, bare.length);
assert.equal(readContainer(bare).raw.length, 0, "a bare header has no records");
assert.equal((await readContainerStream(bytesSource(bare))).records.length, 0, "a bare header streams no records");

// a source that hands back fewer bytes than asked for: first not even the fixed header, then the header without its settings
const shortSource = (n: number) => ({ size: blank.length, read: async () => blank.subarray(0, n) });
await assert.rejects(readContainerStream(shortSource(0x40)), /too small/);
await assert.rejects(readContainerStream(shortSource(0x94)), /truncated settings block/);

// and the drawing as written reads both ways, with records
const whole = [readContainer(blank).raw.length, (await readContainerStream(bytesSource(blank))).records.length];
assert.ok(whole.every((n) => n > 0), `the blank drawing reads with records both ways: ${whole.join(", ")}`);
console.log(`container bounds: ${outside.length} settings blocks outside the file refused by both readers, a bare header read, short sources refused`);

assert.throws(() => readContainer(new Uint8Array(0x94)), /it isn't a Vectorworks file; it doesn't start the way one does/);
// a copy cut short by a download or email limit says how big it should be, and how big it is
const cut = blank.slice(0, blank.length - 1000);
assert.throws(() => readContainer(cut), (err: Error) => err.message === `this file is cut short: it should be ${(blank.length / 1048576).toFixed(1)} MB but has ${((blank.length - 1000) / 1048576).toFixed(1)} MB. Copy or download it again.`, "cut short");
await assert.rejects(readContainerStream(bytesSource(cut)), /this file is cut short/);
const extra = blank.slice();
setU32be(extra, 0x54, blank.length - 1000);
assert.throws(() => readContainer(extra), /this file is longer than it should be: it should be [\d.]+ MB but has [\d.]+ MB\. Copy or download it again\./);
