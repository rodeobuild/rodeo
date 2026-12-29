// Checks that a polyline is as open or closed as Vectorworks has it (records.ts polylineClosed). Run from web/:
//   npx tsx packages/vwx/src/polylineClosed.check.ts
//   ROSETTA_DIR=<vwx-rosetta folder> npx tsx packages/vwx/src/polylineClosed.check.ts   also every public Rosetta file
// Every drawing here is made by the check itself.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { blankDrawing } from "./blank.ts";
import { readContainer, writeContainer } from "./container.ts";
import { decodeShape, hiddenEdges } from "./geometry.ts";
import { openVwx } from "./index.ts";
import { joinRecordBytes, maker, polylineClosed, Rec, setNewGuidBytes, splitRecords } from "./records.ts";
import type { EditSession, Pt, Shape } from "./types.ts";
import { wasm } from "./wasm.ts";

const MODULE = readFileSync(new URL("../vwx.wasm", import.meta.url));
let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const P = (x: number, y: number): Pt => ({ x, y });
const POINTS = [P(0, 0), P(1000, 0), P(1000, 800), P(0, 800)];
const recordsOf = (bytes: Uint8Array): Uint8Array[] => splitRecords(readContainer(bytes).raw).map((r) => r.data);
const layerOf = (s: EditSession): string => s.doc.layers().find((l) => l.kind === "design")!.id;
const lastSide = (d: Uint8Array): number => 0xa0 + 36 * (d[0x8e] - 1);

/** the bytes of a polyline as Vectorworks saves one: its own GUID, 0x11 at +0x2f, +0x8d at 0, and its last side drawn or not */
function genuine(d: Uint8Array, closed: boolean, who: "vectorworks" | "either" | "neither"): Uint8Array {
  const out = d.slice();
  crypto.getRandomValues(out.subarray(0x38, 0x48));
  out[0x3e] = (out[0x3e] & 15) | 0x40;
  out[0x3f] = (out[0x3f] & 15) | (who === "either" ? 0x40 : 0x10);
  out[0x40] = (out[0x40] & 0x3f) | (who === "neither" ? 0 : 0x80);
  out[0x2f] = 0x11;
  out[0x8d] = 0;
  if (closed) out[lastSide(out)] |= 0x80;
  else out[lastSide(out)] &= ~0x80;
  return out;
}
/** a drawing with one polyline, whose record `change` turns into another */
function drawingOf(change: (d: Uint8Array) => Uint8Array, closed = false): { s: EditSession; id: string } {
  const s = openVwx(blankDrawing("mm"), "check.vwx");
  s.addObject(layerOf(s), { kind: "polyline", points: POINTS, closed });
  const c = readContainer(s.doc.toBytes());
  const raw = joinRecordBytes(splitRecords(c.raw).map((r) => (r.data[0x19] === 21 ? change(r.data) : r.data)));
  const back = openVwx(writeContainer(c.header, raw), "check.vwx");
  return { s: back, id: back.doc.objects(layerOf(back))[0].id };
}
const shown = (s: EditSession, id?: string) => s.doc.objects(layerOf(s)).filter((o) => !id || o.id === id).map((o) => `${o.shape!.closed}${hiddenEdges(o.shape!) ? " hidden" : ""}`).join();

function all(where: string): void {
  for (const who of ["vectorworks", "either", "neither"] as const)
    for (const closed of [true, false]) {
      const { s, id } = drawingOf((d) => genuine(d, closed, who));
      check(shown(s) === String(closed), `${where}: ${closed ? "a closed" : "an open"} one of Vectorworks' (GUID: ${who}) is ${closed ? "closed" : "open"} (${shown(s)})`);
      // moved, copied and reshaped, it stays as it was
      s.duplicateObjects([id], 5000, 0);
      check(shown(s) === `${closed},${closed}`, `  and so is a copy (${shown(s)})`);
      const again = openVwx(s.doc.toBytes(), "again.vwx");
      check(shown(again) === `${closed},${closed}`, `  and both when opened again (${shown(again)})`);
      const saved = openVwx(s.doc.toVectorworksBytes(), "vw.vwx");
      check(shown(saved) === `${closed},${closed}`, `  and saved for Vectorworks (${shown(saved)})`);
    }
  // one Rodeo drew before 2026-12-29: open, with its last side marked as drawn
  const old = drawingOf((d) => {
    const out = d.slice();
    setNewGuidBytes(out);
    while (maker(out) !== "rodeo") setNewGuidBytes(out);
    out[0x8d] = 0;
    out[lastSide(out)] |= 0x80;
    return out;
  });
  check(shown(old.s) === "false", `${where}: an open one from an older Rodeo stays open (${shown(old.s)})`);
  // drawn now
  for (const closed of [true, false]) {
    const { s } = drawingOf((d) => d, closed);
    const d = recordsOf(s.doc.toBytes()).find((r) => r[0x19] === 21)!;
    check(shown(s) === String(closed) && ((d[lastSide(d)] & 0x80) !== 0) === closed, `${where}: ${closed ? "a closed" : "an open"} one drawn now says so both ways`);
  }
}
all("TypeScript");
await wasm.use(MODULE);
all("module");

const rosetta = process.env.ROSETTA_DIR;
if (!rosetta || !existsSync(rosetta)) console.log("skip Rosetta's files: set ROSETTA_DIR to a checkout of github.com/lkraider/vwx-rosetta");
else {
  let [closed, open, differ] = [0, 0, 0];
  const records = (readdirSync(rosetta, { recursive: true }) as string[]).filter((q) => q.endsWith(".vwx")).sort().flatMap((f) => recordsOf(new Uint8Array(readFileSync(join(rosetta, f)))).filter((d) => d[0x19] === 21));
  // the module's own reader (op 234) against the TypeScript's
  const told = (q: unknown): string => {
    const { points, closed, hidden } = q as Shape;
    return JSON.stringify([points, closed, hidden ?? null]);
  };
  for (const d of records) differ += Number(told(wasm.call(234, [{ type: 21, data: d }])) !== told(decodeShape(new Rec(d))));
  for (const d of records) polylineClosed(d) ? closed++ : open++;
  check(closed > 100 && open > 100 && differ === 0, `Rosetta's polylines: ${closed} closed, ${open} open, ${differ} read differently by the TypeScript`);
}
console.log(failures ? `${failures} polyline check(s) FAILED` : "polyline checks passed");
if (failures) process.exit(1);
