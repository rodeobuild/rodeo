// Checks how the DXF writer keeps a hidden design layer that a sheet's viewport shows. Run from web/:
//   npx tsx packages/dxf/src/hiddenLayers.check.ts
// A blank drawing gets three design layers: one visible, one hidden but shown through a sheet's viewport, and one hidden
// that no viewport shows. The sheet has a paper viewport of the shown ones. Written as R12 and as AutoCAD 2000: the
// shown layer is thawed (a frozen layer draws in no viewport), the unshown hidden layer is frozen, and in 2000 the
// viewport freezes the unshown layer in itself. R12 notes the viewport it cannot write. Nothing is drawn.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { exportDxf } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "hiddenLayers.vwx");
const shownVisible = s.doc.layers().find((l) => l.kind === "design")!.id;
const shownHidden = s.createLayer("Shown hidden", "design");
const unshown = s.createLayer("Not shown", "design");
s.setLayerVisibility(shownHidden, "hidden");
s.setLayerVisibility(unshown, "hidden");
s.addObject(shownVisible, { kind: "rect", x0: 0, y0: 0, x1: 4000, y1: 3000 });
s.addObject(shownHidden, { kind: "rect", x0: 500, y0: 500, x1: 3500, y1: 2500 });
s.addObject(unshown, { kind: "rect", x0: 100, y0: 100, x1: 900, y1: 900 });
const sheet = s.createLayer("Sheet 1", "sheet");
const none = s.doc.classes().find((c) => c.name === "None")!.index;
s.createViewport(sheet, {
  scale: 50,
  box: { x0: 100, y0: 100, x1: 200, y1: 180 },
  at: { x: 2000, y: 1500 },
  layers: [
    { id: shownVisible, visibility: "visible" },
    { id: shownHidden, visibility: "visible" },
  ],
  classes: [{ index: none, visibility: "visible" }],
});

/** The layer table as name -> { flags, handle } from DXF text (each LAYER entry's name, 70 flags and 5 handle). */
function layerTable(text: string): Map<string, { flags: number; handle: string }> {
  const out = new Map<string, { flags: number; handle: string }>();
  const pairs = text.split("\n");
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    if (pairs[i].trim() !== "0" || pairs[i + 1].trim() !== "LAYER") continue;
    let name = "", flags = 0, handle = "";
    for (let j = i + 2; j + 1 < pairs.length && !(pairs[j].trim() === "0"); j += 2) {
      const code = pairs[j].trim(), value = pairs[j + 1].trim();
      if (code === "2") name = value;
      if (code === "70") flags = Number(value);
      if (code === "5") handle = value;
    }
    out.set(name, { flags, handle });
  }
  return out;
}

/** The layer entry of a name as the file writes it: R12 takes underscores for spaces, a later version keeps them. */
const entry = (table: Map<string, { flags: number; handle: string }>, name: string) => table.get(name) ?? table.get(name.replace(/ /g, "_"));

/** The handles each VIEWPORT entity freezes (group 331), one list per viewport. */
function viewportFrozen(text: string): string[][] {
  const lines = text.split("\n").map((l) => l.trim());
  const out: string[][] = [];
  let current: string[] | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i] === "0") current = lines[i + 1] === "VIEWPORT" ? (out.push([]), out[out.length - 1]) : null;
    else if (current && lines[i] === "331") current.push(lines[i + 1]);
  }
  return out;
}

const r12 = exportDxf(s.doc, {});
const r12Table = layerTable(r12);
check((entry(r12Table, "0")?.flags ?? -1) === 0 && r12Table.size >= 4, "R12: the layer table names the layers it writes");
check(entry(r12Table, "Shown hidden")?.flags === 0, "R12: a hidden layer a viewport shows is thawed");
check(entry(r12Table, "Not shown")?.flags === 1, "R12: a hidden layer no viewport shows is frozen");
const r12Notes: Record<string, number> = {};
exportDxf(s.doc, { report: r12Notes });
check(Object.keys(r12Notes).some((k) => k.startsWith("sheet viewport left out")), "R12: the viewport it cannot write is noted");
check(Object.keys(r12Notes).some((k) => k.startsWith("hidden design layer written on")), "R12: the hidden layer written on is noted");

const y2000 = exportDxf(s.doc, { version: "2000" });
const table2000 = layerTable(y2000);
check(entry(table2000, "Shown hidden")?.flags === 0, "2000: a hidden layer a viewport shows is thawed");
check(entry(table2000, "Not shown")?.flags === 1, "2000: a hidden layer no viewport shows is frozen");
// the paper's own viewport (id 1) freezes nothing; the plan viewport freezes the layer it does not show, not the one it shows
const frozenLists = viewportFrozen(y2000);
const unshownHandle = entry(table2000, "Not shown")?.handle ?? "";
const shownHandle = entry(table2000, "Shown hidden")?.handle ?? "";
const plan = frozenLists.find((list) => list.includes(unshownHandle));
check(frozenLists.length === 2 && unshownHandle !== "" && plan !== undefined, `2000: the plan viewport freezes the layer it does not show (${frozenLists.length} viewports)`);
check(!!plan && !plan.includes(shownHandle), "2000: the plan viewport does not freeze the layer it shows");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
