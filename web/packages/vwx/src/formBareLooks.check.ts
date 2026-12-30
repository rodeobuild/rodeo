// Checks that what Rodeo shows solid is saved so that Vectorworks shows it too (formBareLooks.ts, formWallLooks.ts): a solid
// without a fill gets the colour Rodeo draws it in, a door or window a fill of its own and the class its glass goes in, and
// a wall of layers is drawn layer by layer. A drawing Vectorworks began keeps its solids without one. Everything here is
// made by the check. Run from web/:
//   npx tsx packages/vwx/src/formBareLooks.check.ts

import { blankDrawing } from "./blank.ts";
import { i32 } from "./bytes.ts";
import { readContainer, writeContainer } from "./container.ts";
import { maker } from "./formParts.ts";
import { type Form, type FormNode, readForm, typeOf, writeForm } from "./formTree.ts";
import { openVwx } from "./index.ts";
import { VWX_EXPORT_YEARS } from "./info.ts";
import { exportForAnyYear } from "./oldYearExport.ts";
import { joinRecordBytes, splitRecords } from "./records.ts";
import type { EditSession, Pt } from "./types.ts";
import { lintVectorworks } from "./vectorworksLint.ts";
import { plainWallTemplate } from "./wallLayers.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const [EXTRUDE, CLASS_LIST, WALL, SOLID, PLUGIN] = [24, 57, 68, 84, 86];
const FILL = 0x64;
const BY_LAYER = 0x10a;
const GLASS = "Glazing-Clear";
const P = (x: number, y: number): Pt => ({ x, y });

const recordsOf = (bytes: Uint8Array): Uint8Array[] => splitRecords(readContainer(bytes).raw).map((r) => r.data);
const formOf = (bytes: Uint8Array): Form => readForm(recordsOf(bytes))!;
function all(form: Form, type: number): FormNode[] {
  const within = (nodes: readonly FormNode[]): FormNode[] => nodes.flatMap((n) => [...(typeOf(n.data) === type ? [n] : []), ...within(n.members)]);
  return [...within(form.document), ...within(form.layers)];
}
const faults = (bytes: Uint8Array): string => lintVectorworks(readContainer(bytes).header, recordsOf(bytes)).join("; ");
const clean = (bytes: Uint8Array): void => check(!faults(bytes), `  with nothing for Vectorworks to trip on (${faults(bytes) || "no faults"})`);
const saved = (s: EditSession): Uint8Array => s.doc.toVectorworksBytes(null, 2026);
const fresh = (): { s: EditSession; layer: string } => {
  const s = openVwx(blankDrawing("mm"), "looks.vwx");
  return { s, layer: s.doc.layers().find((l) => l.kind === "design")!.id };
};
const box = (s: EditSession, layer: string, x: number): string => s.extrudeObjects([s.addObject(layer, { kind: "rect", x0: x, y0: 0, x1: x + 1000, y1: 1000 })], 500)[0];

{
  const { s, layer } = fresh();
  const [plain, coloured] = [box(s, layer, 0), box(s, layer, 2000)];
  s.setAttributes([plain], { fillPattern: 0 });
  s.setAttributes([coloured], { fillPattern: 1, fillFore: 5, fillBack: 5 });
  const bytes = saved(s);
  const fills = all(formOf(bytes), EXTRUDE).map((n) => i32(n.data, FILL));
  check(fills.length === 2 && fills.every((f) => f === 1), `a solid without a fill is saved with one (${fills.join(", ")})`);
  const back = openVwx(bytes, "back.vwx").doc;
  check(back.color(back.object(plain)!.attrs!.fillBack).toLowerCase() === "#d8d4cc", `  in the colour Rodeo draws it in (${back.color(back.object(plain)!.attrs!.fillBack)})`);
  check(back.object(coloured)!.attrs!.fillBack === 5, "  and one with a colour keeps it");
  clean(bytes);
  check(s.doc.object(plain)!.attrs!.fillPattern === 0, "  the open drawing's own stays without one");

  // the same drawing with its class list's GUID of Vectorworks' kind, then of either's
  const c = readContainer(s.doc.toBytes());
  const records = splitRecords(c.raw).map((r) => r.data.slice());
  const list = records.find((d) => typeOf(d) === CLASS_LIST)!;
  const asIf = (theirs: number, ours: number): EditSession => {
    list[0x3e] = (list[0x3e] & 15) | (theirs << 4);
    list[0x3f] = (list[0x3f] & 15) | (ours << 4);
    return openVwx(writeContainer(c.header, joinRecordBytes(records)), "theirs.vwx");
  };
  const either = asIf(4, 4);
  check(maker(list) === "either" && all(formOf(saved(either)), EXTRUDE).every((n) => i32(n.data, FILL) === 1), "one whose class list may be either's is known by its classes and layers");
  const theirs = asIf(4, 0);
  check(all(formOf(saved(theirs)), EXTRUDE).map((n) => i32(n.data, FILL)).sort().join() === "0,1", "a drawing Vectorworks began keeps a solid without one");
}

for (const kind of ["Door", "Window"]) {
  const { s, layer } = fresh();
  const wall = s.addWall(layer, P(0, 0), P(5000, 0), "plain-wall:200:2700");
  const id = s.addWallInsert(wall, kind, [{ name: "Width", type: 7, value: 900 }, { name: "GlazingClass", type: 18, value: GLASS }], {}, P(2500, 0), { x0: -450, x1: 450, z0: 0, z1: 2100 });
  const pane = [[-400, 0, 100, 400, 0, 100, 400, 0, 2000, -400, 0, 2000], [-400, 10, 100, -400, 10, 2000, 400, 10, 2000, 400, 10, 100]];
  s.setPluginDrawing(id, s.addMeshes(layer, [pane]));
  const bytes = saved(s);
  const [object] = all(formOf(bytes), PLUGIN);
  check(!!object && i32(object.data, FILL) === 1, `a ${kind.toLowerCase()} is saved with a fill of its own`);
  const back = openVwx(bytes, "back.vwx");
  const glass = back.doc.classes().filter((k) => k.name === GLASS);
  check(glass.length === 1 && glass[0].attrs?.fillOpacity === 30, `  and with the class its glass goes in, see-through (${glass.map((k) => `${k.attrs?.fillOpacity}%`).join(", ") || "none"})`);
  // (one made up of two parameters lacks the rest of them, as it says)
  const wrong = faults(bytes).split("; ").filter((f) => f && !f.includes("without the parameters of 2026"));
  check(!wrong.length, `  with nothing for Vectorworks to trip on (${wrong.join("; ") || "no faults"})`);
  check(openVwx(saved(back), "again.vwx").doc.classes().filter((k) => k.name === GLASS).length === 1, "  which is there once when it is saved again");
}

{
  const { s, layer } = fresh();
  s.addWall(layer, P(0, 0), P(4000, 0), plainWallTemplate(2700, [{ color: "#b06040", thickness: 100 }, { color: "#e0d080", thickness: 100 }]));
  s.addWall(layer, P(0, 3000), P(4000, 3000), "plain-wall:200:2700");
  const bytes = saved(s);
  const how = all(formOf(bytes), WALL).map((n) => [n.members.filter((m) => typeOf(m.data) === SOLID).length, n.data[BY_LAYER]].join(":")).sort();
  check(how.join() === "1:0,2:1", `a wall of two layers is drawn layer by layer, one of a single layer whole (${how.join(", ")})`);
  clean(bytes);
  const form = formOf(bytes);
  for (const w of all(form, WALL)) w.data[BY_LAYER] = 0;
  const c = readContainer(bytes);
  check(faults(writeContainer(c.header, joinRecordBytes(writeForm(form)))).includes("drawn whole"), "  and one of two drawn whole is found out");
}

// every year with solids of its own; one before 2016 is given a group of their outlines (write2016.ts)
{
  const { s, layer } = fresh();
  s.setAttributes([box(s, layer, 0)], { fillPattern: 0 });
  s.addWall(layer, P(0, 3000), P(4000, 3000), plainWallTemplate(2700, [{ color: "#b06040", thickness: 100 }, { color: "#e0d080", thickness: 100 }]));
  const wrong = VWX_EXPORT_YEARS.filter((year) => year >= 2016).filter((year) => {
    const doc = openVwx(exportForAnyYear(s.doc.toVectorworksBytes(null, year), year).bytes, "year.vwx").doc;
    return !doc.layers().flatMap((l) => doc.objects(l.id)).some((o) => o.type === EXTRUDE && o.attrs?.fillPattern === 1);
  });
  check(!wrong.length, `the solid has its fill in each year it is saved for${wrong.length ? ` (not ${wrong.join(", ")})` : ""}`);
}

console.log(failures ? `${failures} failed` : "all ok");
process.exitCode = failures ? 1 : 0;
