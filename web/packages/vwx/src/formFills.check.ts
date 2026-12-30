// Checks that a hatch, tile or gradient fill is written as the whole 32-bit number Vectorworks reads (formFills.ts): on an
// object, on a class and when a saved drawing holds half of one. Nothing is read from a drawing. Run from web/:
//   npx tsx packages/vwx/src/formFills.check.ts

import { blankDrawing } from "./blank.ts";
import { i16, i32, setU16 } from "./bytes.ts";
import { readContainer } from "./container.ts";
import { openVwx } from "./index.ts";
import { type Rec, splitRecords } from "./records.ts";
import type { EditSession, HatchFill } from "./types.ts";
import { lintVectorworks } from "./vectorworksLint.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const HATCH: HatchFill = { page: true, background: 0, lines: [{ base: { x: 0, y: 0 }, period: { x: 10, y: 0 }, offset: { x: 0, y: 4 }, dash: 1, color: 1, weight: 10 }] };
const raw = (s: EditSession, id: string): Rec => (s.doc as unknown as { rec(id: string): Rec }).rec(id);
const saved = (s: EditSession): Uint8Array[] => splitRecords(readContainer(s.doc.toVectorworksBytes(null, 2026)).raw).map((r) => r.data);
const lint = (s: EditSession): string[] => lintVectorworks(readContainer(s.doc.toVectorworksBytes(null, 2026)).header, saved(s));

const s = openVwx(blankDrawing("mm"), "fills.vwx");
const layer = s.doc.layers()[0].id;
const n = s.createHatch("Lines", HATCH, new Map());
const id = s.addObject(layer, { kind: "polygon", points: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 500 }, { x: 0, y: 500 }], closed: true });
s.setAttributes([id], { fillPattern: -n });
check(i32(raw(s, id).data, 0x64) === -n, `an object's hatch fill is a whole number (${i32(raw(s, id).data, 0x64)})`);
s.setAttributes([id], { fillPattern: 1 });
check(i32(raw(s, id).data, 0x64) === 1, "and nothing of it is left behind by a solid one");

const cls = s.doc.classes()[0].index;
s.setClassAttributes(cls, { fillPattern: -n });
const classRec = saved(s).find((d) => d[0x19] === 94 && i16(d, 0x60) === -n);
check(!!classRec && i32(classRec, 0x60) === -n, "a class's hatch fill is one too");

// a drawing Rodeo saved before, with half the number
s.setAttributes([id], { fillPattern: -n });
setU16(raw(s, id).data, 0x66, 0);
check(i32(raw(s, id).data, 0x64) !== -n && s.doc.object(id)!.attrs!.fillPattern === -n, "half a number still reads as the hatch");
const rect = saved(s).find((d) => d[0x19] === 5 && i16(d, 0x64) === -n);
check(!!rect && i32(rect, 0x64) === -n, "and is made whole as the drawing is saved");
check(!lint(s).some((x) => x.includes("fill")), `with nothing for Vectorworks to trip on (${lint(s).join("; ") || "no faults"})`);

console.log(failures ? `${failures} failed` : "all ok");
process.exitCode = failures ? 1 : 0;
