// npx tsx packages/vwx/src/container-bounds.check.ts — generated data only.
//
// The header's bounds, through both readers (readContainer and readContainerStream): a settings block that starts inside the fixed
// header or runs past the end of the file is refused; one that ends exactly at the end is a drawing of no records; a source that
// gives fewer bytes than the fixed header or the settings block needs is refused. A file of 2 GB or more, whose header may not have
// its size, opens when its chunks and records end where it does.
import assert from "node:assert/strict";
import { blankDrawing } from "./blank.ts";
import { setU32, setU32be, u32be } from "./bytes.ts";
import { type ByteSource, bytesSource, readContainer, readContainerStream, readHead, writeContainer } from "./container.ts";
import { sizeField } from "./fileSize.ts";
import { legacyStop } from "./legacy.ts";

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

// ---- files of 2 GB and more ------------------------------------------------
//
// Vectorworks doesn't keep the size of a file that long in its header (fileSize.ts), so such a file is proved whole by its
// chunks and records. The one here is 3 GB: the blank drawing's records with 48 pictures of 64 MB put before them, each split
// between two chunks, made as it is read from one pair of chunks.

const { header, raw } = readContainer(blank);
const PICTURES = 48;
const PICTURE = 64 << 20;
/** a [u32le size][Snappy block] chunk of `data`, kept as it is (one literal) */
function chunkOf(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + 5 + 5 + data.length);
  let p = 4;
  for (let n = data.length; ; n = Math.floor(n / 128)) {
    out[p++] = n < 128 ? n : (n % 128) | 128;
    if (n < 128) break;
  }
  out[p++] = 63 << 2;
  for (let i = 0; i < 4; i++) out[p++] = ((data.length - 1) / 256 ** i) & 255;
  out.set(data, p);
  new DataView(out.buffer).setUint32(0, p + data.length - 4, true);
  return out.subarray(0, p + data.length);
}
const picture = new Uint8Array(PICTURE);
new DataView(picture.buffer).setBigUint64(0, BigInt(PICTURE), true);
picture[0x19] = 14;
const pair = [chunkOf(picture.subarray(0, PICTURE / 2)), chunkOf(picture.subarray(PICTURE / 2))];
const start = header.slice();
/** the pieces of the file, `halves` half pictures long, with `after` following its last chunk; its size field holds `declared` */
function bigFile(declared: number, halves: number, tail: Uint8Array = chunkOf(raw)): ByteSource {
  setU32be(start, 0x54, declared);
  const pieces = [start, ...Array.from({ length: halves }, (_, i) => pair[i % 2]), tail];
  const ends: number[] = [];
  for (const p of pieces) ends.push((ends.at(-1) ?? 0) + p.length);
  return {
    size: ends.at(-1)!,
    read: async (from, to) => {
      const first = ends.findIndex((e) => e > from);
      const at = ends[first] - pieces[first].length;
      if (to <= ends[first]) return pieces[first].subarray(from - at, to - at);
      const out = new Uint8Array(to - from);
      for (let i = first; i < pieces.length && ends[i] - pieces[i].length < to; i++) {
        const p = pieces[i];
        const pAt = ends[i] - p.length;
        out.set(p.subarray(Math.max(0, from - pAt), Math.min(p.length, to - pAt)), Math.max(0, pAt - from));
      }
      return out;
    },
  };
}
const hold = { hold: true, slice: 48 << 20 };
const blankRecords = (await readContainerStream(bytesSource(blank))).records.length;
const big = bigFile(0, PICTURES * 2);
assert.ok(big.size > 3 * 2 ** 30, `the made-up file is over 3 GB: ${big.size}`);
const bigRead = await readContainerStream(big, hold);
assert.equal(bigRead.records.length, blankRecords + PICTURES, "a file of 3 GB with no size in its header opens whole");
assert.equal(readHead(start, big.size).sized, false, "and is known not to name its size");

/** the message `src` fails with, "" when it opens */
const failure = (src: ByteSource): Promise<string> =>
  readContainerStream(src, hold).then(
    () => "",
    (err: Error) => err.message,
  );
const cutShort = /^this file is cut short: it has 3\d{3}\.\d MB and stops partway through the drawing\. Copy or download it again\.$/;
// bytes missing: partway through a chunk, partway through a chunk's length, and between two chunks of one record
assert.match(await failure({ size: big.size - 1000, read: big.read }), cutShort, "cut inside its last chunk");
assert.match(await failure({ size: header.length + 2 + PICTURES * (pair[0].length + pair[1].length), read: big.read }), cutShort, "cut inside a chunk's length");
assert.match(await failure(bigFile(0, PICTURES * 2 - 1, new Uint8Array(0))), cutShort, "cut between the two chunks of a record");
// bytes added after the last chunk: zeros, a line of text, and half a chunk
const last = chunkOf(raw);
for (const added of [new Uint8Array(512), new TextEncoder().encode("<html>added by a server</html>"), pair[0].subarray(0, 5000)]) {
  const tail = new Uint8Array(last.length + added.length);
  tail.set(last);
  tail.set(added, last.length);
  assert.match(await failure(bigFile(0, PICTURES * 2, tail)), new RegExp(`^this file is longer than it should be: it has ${added.length} bytes after the end of the drawing\\. Copy or download it again\\.$`), `${added.length} bytes added`);
}

// the same rule in the header alone, and in its Rust twin when the module is in use (vwxContainerWasm.check.ts compares them)
const sizedAs = (declared: number, size: number): boolean => {
  setU32be(start, 0x54, declared);
  return readHead(start, size).sized;
};
assert.equal(sizedAs(3_000_000_000, 3_000_000_000), true, "a size over 2 GB kept as an unsigned number is one");
assert.equal(sizedAs(5000, 2 ** 32 + 5000), true, "so are the low 32 bits of one over 4 GB");
assert.equal(sizedAs(0, 2 ** 31), false, "from 2 GB up, no size is no reason to refuse");
assert.throws(() => sizedAs(2 ** 31 - 2, 2 ** 31 - 1), /this file is longer than it should be: it should be 2048\.0 MB but has 2048\.0 MB/, "under 2 GB the size must be right");
assert.throws(() => sizedAs(0, 900 << 20), /this file looks cut short: it starts as one of over 2 GB does, but has 900\.0 MB\. Copy or download it again\./, "the first part of a big file");
assert.deepEqual([0, 5000, 2 ** 31 - 1, 2 ** 31, 2 ** 32 + 5].map(sizeField), [0, 5000, 2 ** 31 - 1, 0, 0], "what is written for a file's size");

// a record of older kinds that the file ends partway through is told from one that is spoilt
const older = new Uint8Array(400);
for (const at of [0, 200]) setU32(older, at, 200);
const stopOf = (body: Uint8Array): boolean | undefined => legacyStop("long", body)?.cut;
assert.deepEqual([stopOf(older), stopOf(older.subarray(0, 300))], [undefined, true], "older records cut short");
const spoilt = older.slice();
setU32(spoilt, 204, 9);
assert.equal(stopOf(spoilt), false, "older records spoilt");

// a browser with no room for a big drawing says so, however it words it, also from a worker; a small file is never too big for one
for (const said of ["Array buffer allocation failed", "Invalid typed array length: 4294967296", "Out of memory"]) {
  const full = { ...hold, inflate: () => Promise.reject(new Error(said)) };
  await assert.rejects(readContainerStream(big, full), /^Error: this browser hasn't the memory for this file \(3\d{3}\.\d MB\)\. Close other drawings and tabs, then open it again\.$/, said);
  await assert.rejects(readContainerStream(bytesSource(blank), full), { message: said });
}
// a spoilt record size is said to be one, not a drawing too big for the browser
const wrong = raw.slice();
new DataView(wrong.buffer).setBigUint64(0, 2n ** 45n, true);
await assert.rejects(readContainerStream(bytesSource(writeContainer(header, wrong))), /bad record size 35184372088832/);
console.log(`container bounds: a made-up file of ${(big.size / 2 ** 30).toFixed(1)} GB with no size in its header opens; cut short and added to, it says so`);
