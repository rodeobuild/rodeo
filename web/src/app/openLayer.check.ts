// Checks the layer a drawing opens on: the one a Vectorworks file was saved on (the flag on its record), and what is
// opened when no layer, or several, hold the flag. Run from web/:
//   npx tsx src/app/openLayer.check.ts

import type { LayerInfo } from "../../packages/vwx/src/types.ts";
import { blankDrawing } from "../../packages/vwx/src/blank.ts";
import { openVwx } from "../../packages/vwx/src/index.ts";
import { LAYER_ACTIVE, LAYER_FLAGS } from "../../packages/vwx/src/model.ts";
import { readContainer, writeContainer } from "../../packages/vwx/src/container.ts";
import { joinRecords, splitRecords, type Rec } from "../../packages/vwx/src/records.ts";
import { defaultLayer, modelLayersOnSheet } from "./openLayer.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

const layer = (name: string, more: Partial<LayerInfo> = {}): LayerInfo => ({ id: name, name, title: "", kind: "design", scale: 1, visibility: "visible", objectCount: 1, ...more });
const opens = (...layers: LayerInfo[]): string | undefined => defaultLayer(layers)?.name;

const hidden = { visibility: "hidden", objectCount: 0 } as const;
check(opens(layer("a"), layer("b", { active: true })) === "b", "the design layer a file was saved on");
check(opens(layer("a", hidden), layer("b", { ...hidden, objectCount: 3 }), layer("1", { kind: "sheet", active: true })) === "1", "the sheet a file was saved on, its design layers all hidden");
check(opens(layer("a"), layer("1", { kind: "sheet", active: true, objectCount: 0 })) === "a", "an empty sheet gives way to a layer with objects");
check(opens(layer("a"), layer("b", { active: true, objectCount: 0 })) === "b", "an empty layer among shown ones is kept");
check(opens(layer("a", hidden), layer("b", { ...hidden, objectCount: 3 }), layer("c", { active: true, objectCount: 0 })) === "b", "an empty layer with nothing shown around it gives way");
check(opens(layer("a", hidden), layer("b", { active: true }), layer("c", { active: true })) === "b", "several marked layers say nothing: the first shown one with objects");
check(opens(layer("a"), layer("b", { visibility: "hidden", active: true })) === "b", "a hidden layer a file was saved on, which is drawn while active");
check(opens(layer("a", hidden), layer("b")) === "b", "no marked layer: the first shown one with objects");

// the model shown in 3D while a sheet is active
const sheet = layer("1", { kind: "sheet" });
const off = { visibility: "hidden" } as const;
const views = (...ids: string[]) => [{ layers: ["a", "b", "c"].map((id) => ({ id, name: id, visibility: ids.includes(id) ? ("visible" as const) : ("hidden" as const) })) }];
const model = (layers: LayerInfo[], solid: string[], ...ids: string[]): string => [...modelLayersOnSheet(layers, () => views(...ids), () => new Set(solid))].join(",");
check(model([layer("a"), layer("b", off), sheet], ["b"], "b") === "a", "a sheet's model is the shown design layers");
check(model([layer("a", off), layer("b", off), sheet], ["a", "b"], "b") === "b", "with every design layer hidden, those the sheet's viewports show");
check(model([layer("a", off), layer("b", off), layer("c", { objectCount: 0 }), sheet], ["a", "b"], "a") === "a", "a shown layer that holds nothing does not count");
check(model([layer("a", off), layer("b", off), layer("c", off), sheet], ["a", "b"], "c") === "a,b", "with only flat layers in the viewports, every layer that holds a model");
check(model([layer("a", off), sheet], []) === "", "a drawing with no model shows none");

// the flag on the record is what LayerInfo.active reads
const s = openVwx(blankDrawing("mm"), "layers.vwx");
s.createLayer("Second", "design", 50);
s.createLayer("1", "sheet");
const marked = (on: readonly number[]): Uint8Array => {
  const c = readContainer(s.doc.toBytes());
  let i = 0;
  const recs = splitRecords(c.raw).map((r): Rec => {
    if (r.type !== 31) return r;
    const data = r.data.slice();
    data[LAYER_FLAGS] = on.includes(i++) ? data[LAYER_FLAGS] | LAYER_ACTIVE : data[LAYER_FLAGS] & ~LAYER_ACTIVE;
    return { ...r, data } as Rec;
  });
  return writeContainer(c.header, joinRecords(recs));
};
// one flagged layer is kept; where none or several are, the first visible design layer is made the one (activeLayer.ts)
for (const [on, one] of [[[1], 1], [[2], 2], [[], 0], [[0, 1, 2], 0], [[1, 2], 1]] as const) {
  const got = openVwx(marked(on), "marked.vwx").doc.layers().map((l) => l.active === true);
  check(got.length === 3 && got.every((a, i) => a === (i === one)), `flags on ${JSON.stringify(on)} open with layer ${one} alone marked (${got.join(", ")})`);
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
