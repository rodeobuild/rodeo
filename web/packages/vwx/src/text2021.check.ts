// Checks that the texts of Vectorworks 2021 files read and are written as 2021 has them (text2021.ts). Run from web/:
//   npx tsx packages/vwx/src/text2021.check.ts
//   VWX_2021=<folder of drawings Vectorworks saved as 2021> npx tsx packages/vwx/src/text2021.check.ts   also those
// Every other drawing here is made by the check itself.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { u16 } from "./bytes.ts";
import { bytesSource, inflateChunks, readContainer, readContainerStream, readContainerTs, writeContainer, writeContainerTs, writeVwx } from "./container.ts";
import { openVwx } from "./index.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import { joinRecordBytes, splitRecords } from "./records.ts";
import { eachRecord, is2021, oldStyles, opened2021, saved2021 } from "./text2021.ts";
import type { EditSession } from "./types.ts";
import { wasm } from "./wasm.ts";
import { fileYear } from "./yearExport.ts";

const MODULE = readFileSync(new URL("../vwx.wasm", import.meta.url));
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;
const textsOf = (raw: Uint8Array): Uint8Array[] => splitRecords(raw).map((r) => r.data).filter((d) => d[0x19] === 10);
/** a file's record stream just as the file has it */
function rawOf(bytes: Uint8Array): Uint8Array {
  const body = readContainer(bytes).header.length;
  return inflateChunks(bytes.subarray(body), 0, body);
}
const sizes = (s: EditSession): string => s.doc.layers().flatMap((l) => s.doc.objects(l.id)).filter((o) => o.shape?.kind === "text").map((o) => `${o.shape!.text} ${o.shape!.textSize!.toFixed(3)}`).join();

/** writeVwx's file, in memory */
async function streamed(header: Uint8Array, records: readonly Uint8Array[]): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let out = new Uint8Array();
  await writeVwx(header, records, {
    write: async (b) => void parts.push(b.slice()),
    patch: async (at, b) => {
      out = new Uint8Array(Buffer.concat(parts));
      out.set(b, at);
    },
  });
  return out;
}

async function made(where: string): Promise<void> {
  const s = openVwx(blankDrawing("mm"), "check.vwx");
  const layer = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.addObject(layer, { kind: "text", at: { x: 0, y: 0 }, text: "Ground floor", height: 250 });
  s.addObject(layer, { kind: "text", at: { x: 0, y: 900 }, text: "Two\nlines", height: 120 });
  const out = exportForAnyYear(s.doc.toVectorworksBytes(), 2021).bytes;
  const texts = textsOf(rawOf(out));
  check(fileYear(out) === 2021 && texts.length === 2 && texts.every(oldStyles), `${where}: a drawing saved for 2021 has its texts as 2021 has them`);
  const back = openVwx(out, "2021.vwx");
  check(sizes(back) === sizes(s) && sizes(s).includes("Ground floor 250.000"), `  and they are the size they were when it is opened (${JSON.stringify(sizes(back))})`);
  check(same(rawOf(back.doc.toBytes()), rawOf(out)), "  and saved again as they were");
  for (const year of [2018, 2016, 2013]) {
    const older = exportForAnyYear(s.doc.toVectorworksBytes(), year).bytes;
    check(sizes(openVwx(older, "older.vwx")) === sizes(s), `  and so they are saved for ${year}`);
  }
}
await made("TypeScript");
await wasm.use(MODULE);
await made("module");

const folder = process.env.VWX_2021;
if (!folder || !existsSync(folder)) console.log("skip genuine files: set VWX_2021 to a folder of drawings Vectorworks saved as 2021");
else {
  for (const f of (readdirSync(folder, { recursive: true }) as string[]).filter((q) => q.endsWith(".vwx")).sort()) {
    const bytes = new Uint8Array(readFileSync(join(folder, f)));
    if (fileYear(bytes) !== 2021) continue;
    const raw = rawOf(bytes);
    const was = textsOf(raw);
    const c = readContainer(bytes);
    const ts = readContainerTs(bytes);
    const now = textsOf(c.raw);
    check(is2021(c.header) && was.length > 0 && was.every((d) => u16(d, 0xf6) === 0 || oldStyles(d)) && now.every((d) => !oldStyles(d)), `${f}: ${was.length} texts, read as Rodeo keeps them`);
    check(same(c.raw, ts.raw) && same(eachRecord(raw, opened2021), c.raw) && same(eachRecord(c.raw, saved2021), raw), "  the same by the module and the TypeScript, and back to the byte");
    const read = await readContainerStream(bytesSource(bytes));
    check(same(joinRecordBytes(read.records), c.raw), "  and when the file is read a slice at a time");
    const whole = writeContainer(c.header, c.raw);
    check(same(rawOf(whole), raw) && same(whole, writeContainerTs(c.header, c.raw)) && same(await streamed(c.header, read.records), whole), "  written back as it was, whole or a run at a time");
    const doc = openVwx(bytes, "2021.vwx").doc;
    const drawn = doc.layers().flatMap((l) => doc.objects(l.id)).filter((o) => o.shape?.kind === "text");
    check(drawn.every((o) => o.shape!.textSize! > 1e-3), `  ${drawn.length} on its layers, all of a size that shows`);
  }
}
console.log(failures ? `${failures} 2021 text check(s) FAILED` : "2021 text checks passed");
if (failures) process.exit(1);
