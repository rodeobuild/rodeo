// Checks an Archicad import end to end under Node, as the worker runs it. Run from web/:
//   npx tsx src/app/archicadImport.check.ts
// A file that isn't an Archicad 17 or later file is refused, one from before 17 saying which Archicad
// saved it. With PLN_SAMPLES set to a folder of Archicad files, each is read by ranges as the browser
// reads it, made into a drawing, and that drawing is opened again (a file from before 17 is expected to
// be refused, naming its version); only counts and times are printed, never the files' contents.

import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { isRof } from "@rodeo.build/archicad/pln";
import { archicadDrawing, olderArchicadVersion } from "./archicadImport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const junk = new Uint8Array(64).fill(7);
const refused = await archicadDrawing(async (o, n) => junk.slice(o, o + n), junk.length, "junk.pln").then(
  () => null,
  (err: unknown) => String(err),
);
check(refused !== null && /isn't an Archicad/.test(refused), "a file that isn't an Archicad 17+ file is refused");

// an Archicad 12 project's header: "WW", a u16, its version times 1000
const old = new Uint8Array(256);
old.set([0x57, 0x57, 0x18, 0x01]);
new DataView(old.buffer).setUint32(4, 12001, true);
const tooOld = await archicadDrawing(async (o, n) => old.slice(o, o + n), old.length, "old.pla").then(
  () => null,
  (err: unknown) => String(err),
);
check(tooOld !== null && /Saved by Archicad 12\. Rodeo reads Archicad 17 and later/.test(tooOld), "a file from before Archicad 17 is refused, saying which Archicad saved it");

// an Archicad 13 project with its section directory (legacy.ts): its floor plan's section enciphered, as a trial copy saves it, or zipped
const legacyFile = (plan: string): Uint8Array => {
  const b = new Uint8Array(0x240);
  const at = (o: number, text: string) => b.set(Array.from(text, (c) => c.charCodeAt(0)), o);
  at(0, "mm");
  new DataView(b.buffer).setUint32(4, 13003, true);
  at(0x100, "lTlM");
  new DataView(b.buffer).setUint32(0x104, 1, true);
  at(0x114, "NALP");
  new DataView(b.buffer).setUint32(0x118, 0x200, true);
  new DataView(b.buffer).setUint32(0x11c, 0x40, true);
  at(0x200, "gBlMNALP");
  at(0x210, plan);
  return b;
};
const refusal = (b: Uint8Array) => archicadDrawing(async (o, n) => b.slice(o, o + n), b.length, "old.pln").then(() => "", (err: unknown) => String(err));
const locked = await refusal(legacyFile("\x3e\x9acrypt\x01"));
check(/Saved by a trial copy of Archicad 13, which locks its projects to the computer that saved them/.test(locked), "a trial copy's Archicad 13 project is refused, saying only that copy opens it");
const zipped = await refusal(legacyFile("\x3e\x9a\x9b\x93zip\x01"));
check(/Saved by Archicad 13\. Rodeo reads Archicad 17 and later/.test(zipped), "an Archicad 13 project whose plan isn't enciphered is refused as an older file, not a trial one");

// a project with nothing drawn in it opens, with what the file holds for its report; one cut off in its last block is refused saying so
{
  const block = (payload: number[]): number[] => {
    const b = [0x42, 0x4c, 0, 0, 0, 0, 0x30, 0, 1, 0xb3, 0x80, ...new Array<number>(16).fill(7), payload.length & 0xff, payload.length >> 8, 0, 0, ...payload];
    while (b.length % 16) b.push(0);
    b[2] = b.length / 16;
    return b;
  };
  const unknown = Array.from({ length: 80 }, (_, i) => (i < 16 ? 0xc0 + i : 1));
  const bare = Uint8Array.from([..."ROF FDB "].map((c) => c.charCodeAt(0)).concat(new Array<number>(24).fill(0), block(unknown), block(unknown)));
  const from = (b: Uint8Array) => archicadDrawing(async (o, n) => b.slice(o, o + n), b.length, "bare.pln");
  const d = await from(bare);
  check(d.reader?.objects === 2 && d.reader.elements === "none" && d.reader.unread === "c0c1c2c3 2", `a project with nothing in it says what the file holds (${JSON.stringify(d.reader)})`);
  const err = (await from(bare.slice(0, bare.length - 32)).then(() => null, (e: unknown) => e)) as (Error & { details?: Record<string, unknown> }) | null;
  check(!!err && /cut short\. Copy or download it again/.test(err.message) && err.details?.missingBytes === 32, `a project cut off partway is refused saying so (${err?.message})`);
}

const folder = process.env.PLN_SAMPLES?.replace(/^~/, process.env.HOME ?? "~");
if (folder) {
  const names = (await readdir(folder)).filter((n) => /\.(pln|pla|tpl)$/i.test(n)).sort();
  check(names.length > 0, `Archicad files in PLN_SAMPLES (${names.length})`);
  for (const [i, name] of names.entries()) {
    const fh = await open(join(folder, name));
    const size = (await fh.stat()).size;
    const read = async (o: number, n: number): Promise<Uint8Array> => {
      const b = new Uint8Array(Math.max(0, Math.min(n, size - o)));
      await fh.read(b, 0, b.length, o);
      return b;
    };
    const head = await read(0, 0x10000);
    if (!isRof(head)) {
      // from before Archicad 17: refused, naming the version its header gives
      const version = olderArchicadVersion(head);
      const message = await archicadDrawing(read, size, `sample-${i + 1}.pla`).then(
        () => "",
        (err: unknown) => String(err),
      );
      await fh.close();
      check(version !== null && new RegExp(`(saved by|trial copy of) Archicad ${version}[.,]`, "i").test(message), `sample ${i + 1}: from before Archicad 17 (Archicad ${version}), refused saying so`);
      continue;
    }
    const t0 = Date.now();
    const d = await archicadDrawing(read, size, `sample-${i + 1}.pla`);
    await fh.close();
    const t1 = Date.now();
    const again = openVwx(d.bytes, "again.vwx");
    const layers = again.doc.layers().filter((l) => l.kind === "design");
    const objects = layers.reduce((n, l) => n + again.doc.objects(l.id).length, 0);
    const w = d.written;
    check(
      layers.length >= w.layers.length && objects > 0,
      `sample ${i + 1}: ${t1 - t0} ms, ${(d.bytes.length / 1e6).toFixed(1)} MB; ${w.layers.length} stories, ${w.walls} walls, ${w.slabs} slabs, ${w.openings} openings, ${w.objects} other, ${w.drawing} 2D; reopened with ${objects} objects on ${layers.length} layers`,
    );
    // the classification each element is filed under comes back as its own record (classifications.ts)
    const classed = layers.reduce((n, l) => n + again.doc.objects(l.id).filter((o) => again.doc.records(o.id).some((r) => r.name === "Archicad Classification")).length, 0);
    console.log(`     ${classed} objects carry an Archicad Classification record`);
    // the dashed line types the file's lines made (lineTypes.ts, archicadImport.ts): new ones, and the shapes that take them
    const dashedTypes = (doc: typeof again.doc) => doc.lineTypes().filter((t) => t.dashes.length > 0);
    const made = dashedTypes(again.doc).length - dashedTypes(openVwx(blankDrawing("mm")).doc).length;
    const styles = new Set(dashedTypes(again.doc).map((t) => t.style));
    const dashed = again.doc.layers().reduce((n, l) => n + again.doc.objects(l.id).filter((o) => o.attrs !== null && styles.has(o.attrs.lineStyle)).length, 0);
    console.log(`     line types made ${made}; shapes given a dashed style ${dashed}; symbol lines drawn as dashes ${d.lines.symbols}, drawn solid ${d.lines.solidSymbols}; lines with their symbols laid along them ${d.lines.symbolLines}, in ${d.lines.symbolPieces} pieces`);
    const failed = Object.entries(w.failed);
    if (failed.length) console.log(`     couldn't make: ${failed.map(([k, n]) => `${k} ${n}`).join(", ")}`);
    const skipped = Object.entries(d.skipped);
    if (skipped.length) console.log(`     left out: ${skipped.map(([k, n]) => `${k} ${n}`).join(", ")}`);
    if (d.notes.length) console.log(`     notes: ${d.notes.join("; ")}`);
  }
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
