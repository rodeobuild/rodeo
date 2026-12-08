// Checks the Rodeo file container (rodeoFile.ts, docs/RODEO-FORMAT.md) under Node. Run from web/:
//   npx tsx packages/vwx/src/rodeoFile.check.ts
// CRC-32 of two runs joined matches the CRC of the whole; a Rodeo file written in memory with a model that
// patches its header, a source in bytes and one in a blob, and extras reads back entry for entry with its
// manifest; a real blank drawing written by its own writer (EditSession.doc.write) as the model opens again
// from the model's byte range; the file is sniffed by its first bytes; a newer version, a compressed entry and
// a plain ZIP are refused with a plain reason, and a damaged byte in a kept file or the manifest is refused by
// the entry's name (its CRC-32 differs), as is a path listed twice; Python's zipfile and unzip -t (when there) test it clean.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { crc32, crc32Update } from "./bytes.ts";
import { bytesSource } from "./container.ts";
import { openVwx } from "./index.ts";
import {
  checkEntry,
  crc32Combine,
  looksLikeRodeo,
  MemorySink,
  readEntry,
  readExtras,
  readRodeoIndex,
  RODEO_MIME,
  RODEO_MODEL_PATH,
  rodeoInMemory,
  sliceSource,
  writeRodeo,
} from "./rodeoFile.ts";
import { zipFiles } from "@rodeo.build/codecs";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);
function bytesOf(n: number, seed: number): Uint8Array {
  const b = new Uint8Array(n);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    b[i] = s >>> 24;
  }
  return b;
}

/** Writes `path`'s CRC-32 again in its local header and directory record, once its bytes (at `at`, `size` long) were edited in place. */
function restamp(file: Uint8Array, path: string, at: number, size: number): void {
  const crc = crc32(file.subarray(at, at + size));
  const name = new TextEncoder().encode(path);
  const dv = new DataView(file.buffer, file.byteOffset, file.byteLength);
  for (let p = 0; p + 46 <= file.length; p++) {
    const sig = dv.getUint32(p, true);
    const local = sig === 0x04034b50;
    if (!local && sig !== 0x02014b50) continue;
    const head = local ? 30 : 46;
    if (dv.getUint16(p + (local ? 26 : 28), true) !== name.length) continue;
    if (!name.every((b, k) => file[p + head + k] === b)) continue;
    dv.setUint32(p + (local ? 14 : 16), crc, true);
  }
}

// ---- CRC-32
{
  let ok = true;
  for (const [la, lb] of [[0, 0], [0, 5], [5, 0], [1, 1], [100, 3000], [70000, 12345], [3, 1 << 20]]) {
    const a = bytesOf(la, la + 7);
    const b = bytesOf(lb, lb + 11);
    const whole = new Uint8Array(la + lb);
    whole.set(a);
    whole.set(b, la);
    if (crc32Combine(crc32(a), crc32(b), lb) !== crc32(whole)) ok = false;
    if (crc32Update(crc32(a), b) !== crc32(whole)) ok = false;
  }
  check(ok, "crc32Combine and crc32Update give the CRC-32 of two runs joined");
  check(crc32(new TextEncoder().encode("123456789")) === 0xcbf43926, "crc32 of '123456789' is 0xCBF43926");
}

// ---- a file in memory: a model that patches its first piece, sources in bytes and in a blob, extras
const header = bytesOf(64, 1);
const body = [bytesOf(1000, 2), bytesOf(70000, 3), bytesOf(5, 4)];
const finalModel = (() => {
  const m = new Uint8Array(64 + 1000 + 70000 + 5);
  m.set(header);
  m.set(body[0], 64);
  m.set(body[1], 1064);
  m.set(body[2], 71064);
  m.set([1, 2, 3, 4], 8);
  return m;
})();
const srcA = bytesOf(4321, 5);
const srcB = bytesOf(3 * (8 << 20) + 17, 6);
const now = new Date("2026-12-05T18:00:00Z");
const { sink, written } = await rodeoInMemory({
  app: "Rodeo check",
  now,
  model: async (s) => {
    await s.write(header);
    for (const b of body) await s.write(b);
    await s.patch(8, new Uint8Array([1, 2, 3, 4]));
    return "model written";
  },
  sources: [
    { id: "s1", name: "house.3dm", format: "3dm", role: "opened", at: "2026-12-05T17:00:00.000Z", edited: false, data: srcA, extras: { "rhino-prints": { objects: [{ id: "a" }], symbols: [] } } },
    { id: "s2", name: "../odd/name.pln", format: "pln", role: "imported", at: "2026-12-05T17:30:00.000Z", edited: true, data: new Blob([srcB as BlobPart]) },
  ],
});
const file = sink.bytes();
check(written.modelResult === "model written", "the model writer's result comes back");
check(looksLikeRodeo(file.subarray(0, 128)), "a Rodeo file is known by its first bytes");
check(new TextDecoder().decode(file.subarray(38, 38 + RODEO_MIME.length)) === RODEO_MIME, "mimetype's text is at offset 38, as ODF and EPUB keep theirs");
const index = await readRodeoIndex(bytesSource(file));
check(index.manifest.format === "rodeo" && index.manifest.version === 1 && index.manifest.app === "Rodeo check", "the manifest reads back");
check(index.manifest.saved === now.toISOString(), "the manifest's saved time is the plan's");
check(same(await readEntry(bytesSource(file), index.model), finalModel), "the model reads back as written, its patch in place");
check(index.model.crc32 === crc32(finalModel), "the model's CRC is the CRC of its patched bytes");
check(index.model.at === written.model.at && index.model.size === finalModel.length, "the model's range is where writeRodeo said it put it");
const [s1, s2] = index.manifest.sources;
check(s1?.name === "house.3dm" && s1.format === "3dm" && s1.role === "opened" && s1.edited === false, "a source's manifest entry keeps its name, format, role and edited");
check(same(await readEntry(bytesSource(file), index.entries.get(s1.path)!), srcA), "a source given as bytes reads back byte for byte");
check(s2?.path === "sources/s2/.._odd_name.pln" && s2.edited === true, "a source's name is made one safe path segment");
check(same(await readEntry(bytesSource(file), index.entries.get(s2.path)!), srcB), "a source given as a blob (over 3 pieces) reads back byte for byte");
check(s2.crc32 === crc32(srcB) && s2.size === srcB.length, "a source's size and CRC are its own");
const extras = await readExtras(bytesSource(file), index, s1);
check(JSON.stringify(extras["rhino-prints"]) === JSON.stringify({ objects: [{ id: "a" }], symbols: [] }), "a source's extras read back as the values written");
check(written.sources.get("s2")?.at === index.entries.get(s2.path)?.at, "each source's range is where writeRodeo said");

// ---- a real drawing as the model, written by its own writer
{
  const session = openVwx(blankDrawing("mm"), "Untitled 1.rodeo");
  const layer = session.doc.layers().find((l) => l.kind === "design") ?? session.doc.layers()[0];
  const before = session.doc.objects(layer.id).length;
  const real = await rodeoInMemory({ app: "Rodeo check", model: (s) => session.doc.write(s) });
  const bytes = real.sink.bytes();
  const idx = await readRodeoIndex(bytesSource(bytes));
  const model = await readEntry(bytesSource(bytes), idx.model);
  check(same(model, session.doc.toBytes()), "a drawing written as the model is its own file, byte for byte (writeVwx's size patch folded into the CRC)");
  check(idx.model.crc32 === crc32(model), "that model's CRC is right");
  const again = openVwx(model, "again");
  check(again.doc.layers().length === session.doc.layers().length && again.doc.objects(layer.id).length === before, "the model opens again with its layers and objects");
  const sliced = sliceSource(bytesSource(bytes), idx.model.at, idx.model.size);
  check(same(await sliced.read(0, 16), model.subarray(0, 16)) && sliced.size === model.length, "sliceSource reads the model's range as a file of its own");
}

// ---- refusals
{
  const plain = zipFiles([["readme.txt", new TextEncoder().encode("hi")]], true);
  const why = await readRodeoIndex(bytesSource(plain)).then(() => "", (e: unknown) => String(e));
  check(/has no rodeo\.json/.test(why), `a plain ZIP is refused: ${why}`);
  check(!looksLikeRodeo(plain), "a plain ZIP isn't sniffed as a Rodeo file");
  const deflated = zipFiles([["mimetype", new TextEncoder().encode(RODEO_MIME)], ["rodeo.json", new TextEncoder().encode("{}")]]);
  const why2 = await readRodeoIndex(bytesSource(deflated)).then(() => "", (e: unknown) => String(e));
  check(/compressed in it/.test(why2), `a Rodeo file zipped again with compression is refused: ${why2}`);
  // a newer version: rewrite the manifest's version in place (same length)
  const newer = file.slice();
  const m = index.entries.get("rodeo.json")!;
  const text = new TextDecoder().decode(newer.subarray(m.at, m.at + m.size)).replace('"version": 1', '"version": 9');
  newer.set(new TextEncoder().encode(text), m.at);
  restamp(newer, "rodeo.json", m.at, m.size);
  const why3 = await readRodeoIndex(bytesSource(newer)).then(() => "", (e: unknown) => String(e));
  check(/newer Rodeo/.test(why3), `a file from a newer Rodeo is refused: ${why3}`);
  const why4 = await readRodeoIndex(bytesSource(bytesOf(5000, 9))).then(() => "", (e: unknown) => String(e));
  check(/isn't a ZIP/.test(why4), `random bytes are refused: ${why4}`);
  // a damaged byte in a kept file: its index still reads, but reading or checking it is refused with its name
  const hurt = file.slice();
  const e2 = index.entries.get(s2.path)!;
  hurt[e2.at + 1234] ^= 0x40;
  const hurtIndex = await readRodeoIndex(bytesSource(hurt));
  const why5 = await readEntry(bytesSource(hurt), hurtIndex.entries.get(s2.path)!).then(() => "", (e: unknown) => String(e));
  check(why5.includes(s2.path) && /damaged/.test(why5), `a kept file with a damaged byte is refused by name: ${why5}`);
  const why6 = await checkEntry(bytesSource(hurt), hurtIndex.entries.get(s2.path)!).then(() => "", (e: unknown) => String(e));
  check(why6.includes(s2.path) && /damaged/.test(why6), "checkEntry, reading it a piece at a time, refuses it by name too");
  const fine = await checkEntry(bytesSource(file), index.entries.get(s2.path)!).then(() => "ok", (e: unknown) => String(e));
  check(fine === "ok", "checkEntry passes the same kept file undamaged (over 3 pieces)");
  // a path listed twice is refused, not read as whichever comes last
  const twice = zipFiles([["mimetype", new TextEncoder().encode(RODEO_MIME)], ["sources/s1/a.txt", new TextEncoder().encode("one")], ["sources/s1/a.txt", new TextEncoder().encode("two")]], true);
  const why8 = await readRodeoIndex(bytesSource(twice)).then(() => "", (e: unknown) => String(e));
  check(/sources\/s1\/a\.txt is in it twice/.test(why8), `a path listed twice is refused: ${why8}`);
  // a damaged manifest is refused as damaged, not as something that isn't JSON
  const hurtManifest = file.slice();
  hurtManifest[m.at + 3] ^= 0x01;
  const why7 = await readRodeoIndex(bytesSource(hurtManifest)).then(() => "", (e: unknown) => String(e));
  check(/rodeo\.json in this Rodeo file is damaged/.test(why7), `a damaged rodeo.json is refused as damaged: ${why7}`);
}

// ---- MemorySink patches across pieces
{
  const s = new MemorySink();
  await s.write(new Uint8Array([0, 0, 0]));
  await s.write(new Uint8Array([0, 0]));
  await s.write(new Uint8Array([0, 0, 0, 0]));
  await s.patch(2, new Uint8Array([1, 2, 3, 4]));
  check(same(s.bytes(), new Uint8Array([0, 0, 1, 2, 3, 4, 0, 0, 0])), "MemorySink patches across the pieces written");
}

// ---- a sink that refuses a patch past the model's first piece
{
  const err = await writeRodeo(new MemorySink(), {
    app: "x",
    model: async (s) => {
      await s.write(new Uint8Array(4));
      await s.write(new Uint8Array(4));
      await s.patch(5, new Uint8Array(1));
    },
  }).then(() => "", (e: unknown) => String(e));
  check(/past its first piece/.test(err), "a model patch past its first piece is refused (its CRC couldn't be kept right)");
}

// ---- outside tools
{
  const dir = mkdtempSync(join(tmpdir(), "rodeo-check-"));
  const path = join(dir, "check.rodeo");
  writeFileSync(path, file);
  try {
    const out = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print(','.join(z.namelist()))", path], { encoding: "utf8" });
    const [bad, names] = out.trim().split("\n");
    check(bad === "None", "Python's zipfile tests every entry's CRC clean");
    check(names === `mimetype,${RODEO_MODEL_PATH},sources/s1/house.3dm,extras/s1/rhino-prints.json,sources/s2/.._odd_name.pln,rodeo.json`, `Python lists the entries in order: ${names}`);
  } catch (err) {
    console.log(`skip Python's zipfile (${String(err).split("\n")[0]})`);
  }
  try {
    const out = execFileSync("unzip", ["-t", path], { encoding: "utf8" });
    check(/No errors detected/.test(out), "unzip -t tests it clean");
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    if (e.status === undefined) console.log("skip unzip (not found)");
    else check(false, `unzip -t: ${e.stdout ?? err}`);
  }
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
