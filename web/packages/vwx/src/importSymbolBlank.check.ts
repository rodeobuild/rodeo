// A drawing with no symbol of its own takes a symbol definition from another (Import Resources into a
// new drawing). Run from web/: npx tsx packages/vwx/src/importSymbolBlank.check.ts
import { flatFaces } from "@rodeo.build/format";
import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const from = openVwx(blankDrawing("mm"), "from.vwx");
const layer = from.doc.layers()[0];
const id = from.addObject(layer.id, { kind: "rect", x0: 0, y0: 0, x1: 500, y1: 300 });
const data = from.copyObjects([id]);

const to = openVwx(blankDrawing("mm"), "to.vwx");
check(to.doc.symbolDefs().length === 0, "the new drawing has no symbol");
const index = to.importSymbol("Box", data);
check(to.doc.symbolDefs().some((d) => d.name === "Box" && d.index === index), "the symbol definition Box came in");
const back = openVwx(to.doc.toBytes(), "to-saved.vwx");
check(back.doc.symbolDefs().some((d) => d.name === "Box"), "it saves and reopens");

// a definition that is only 3D (a SketchUp component) has a plan: its faces seen from above
const m = openVwx(blankDrawing("mm"), "m.vwx");
const ground = m.doc.layers()[0];
const top = [0, 0, 500, 400, 0, 500, 400, 300, 500, 0, 300, 500];
const made = m.addMeshModel(ground.id, {
  symbols: [{ name: "Block", content: { parts: [flatFaces([top])], attrs: [undefined], names: ["top"], groups: [], instances: [] } }],
  top: { parts: [], groups: [], instances: [{ symbol: 0, matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }] },
} as never);
const def = m.doc.symbolDefs().find((d) => d.name === "Block");
check(!!def && made.symbols.length === 1, "a 3D-only symbol came in");
const plan = def ? m.doc.symbolPlan(def.index) : [];
const wide = plan.reduce((w, s) => Math.max(w, (s.bbox?.x1 ?? 0) - (s.bbox?.x0 ?? 0)), 0);
check(def !== undefined && m.doc.symbolShapes(def.index).length === 0 && plan.length > 0 && Math.abs(wide - 400) < 1e-6, `its plan is drawn (${plan.length} faces, ${wide} wide)`);
if (failures) process.exit(1);
