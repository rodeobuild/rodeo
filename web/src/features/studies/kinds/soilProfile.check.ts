// Checks the Soil Profile under Node. Run from web/:
//   npx tsx src/features/studies/kinds/soilProfile.check.ts
// The boundaries between layers are shared and never cross, the column is fitted to 1.6 × Size or
// drawn at the layer's scale, the ground's text is read (garbage falls back to the first ground),
// the layers' names never overlap, and every ground and look draws sound items.

import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { PALETTES, LOOKS } from "@rodeo.build/site/style";
import { layersOr, layersText, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { boundaries, columnOf, depthStep, labelCentres, layerOutline, soilProfile } from "./soilProfile.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const twelve: GroundLayer[] = Array.from({ length: 12 }, (_, i) => ({ name: `Layer ${i + 1}`, material: ["sand", "clay", "silt", "gravel"][i % 4], thickness: 0.05 }));
const twelveText = layersText(twelve);

// the boundaries: shared by neighbours, never crossing, inside the column
for (const wavy of [0, 0.35, 1]) {
  for (const [name, layers] of [["the first ground", PRESETS[0].layers], ["12 thin layers", twelve]] as const) {
    const W = 35;
    const col = columnOf([...layers], 70, true, 1);
    const bs = boundaries([...layers], W, col.mmPerMetre, wavy, 400);
    let ordered = true;
    for (let j = 0; j + 1 < bs.length; j++) for (let i = 0; i < 400; i++) if (!(bs[j][i].y > bs[j + 1][i].y)) ordered = false;
    const inside = bs.every((row) => row.every((p) => p.x >= 0 && p.x <= W + 1e-9));
    let shared = true;
    for (let i = 0; i + 1 < layers.length; i++) {
      const top = layerOutline(bs, i + 1).slice(0, 400);
      const bottomOfAbove = layerOutline(bs, i).slice(400).reverse();
      if (top.some((p, q) => p.x !== bottomOfAbove[q].x || p.y !== bottomOfAbove[q].y)) shared = false;
    }
    check(ordered && inside && shared, `wavy ${wavy}, ${name}: at 400 points every boundary is strictly below the one above, inside the column, and shared exactly by neighbours`);
  }
}

// fit: the column is 1.6 × Size whatever the depth; each layer's left-edge height is proportional to its thickness
for (const preset of PRESETS) {
  const layers = [...preset.layers];
  const col = columnOf(layers, 70, true, 1);
  const bs = boundaries(layers, col.width, col.mmPerMetre, 0.35);
  const top = bs[0][0].y;
  const bottom = bs[bs.length - 1][0].y;
  const ratios = layers.map((l, i) => (bs[i][0].y - bs[i + 1][0].y) / l.thickness);
  const spread = Math.max(...ratios) / Math.min(...ratios) - 1;
  check(Math.abs(top - bottom - 112) < 1e-6 && spread < 0.01, `fit, ${preset.label}: column height ${(top - bottom).toFixed(3)} mm (112 = 1.6 × 70); layer heights per metre vary by ${(spread * 100).toFixed(4)}%`);
}

// at the layer's scale: a 1 m layer is 20 mm at 1:50 and 10 mm at 1:100
for (const scale of [50, 100]) {
  const items = renderStudy(soilProfile, { Layers: "A | sand | 1", Fit: "true" }, { scale, north: 0 });
  const first = items[0];
  let tall = NaN;
  if (first.kind === "path") {
    const ys = first.points.map((p) => p.y);
    tall = Math.max(...ys) - Math.min(...ys);
  }
  check(Math.abs(tall - 1000 / scale) < 1e-6, `at 1:${scale} a 1 m layer is ${tall.toFixed(3)} mm tall on paper (${1000 / scale} mm)`);
}

// the ground's text
const garbage = layersOr("hello");
check(garbage.length === PRESETS[0].layers.length && garbage.length === 6, `"hello" as Layers falls back to the first ground (${garbage.length} layers)`);
const custom = layersOr("A | sand | 1; B | clay | 2.5");
const customTotal = custom.reduce((a, l) => a + l.thickness, 0);
check(custom.length === 2 && Math.abs(customTotal - 3.5) < 1e-9, `"A | sand | 1; B | clay | 2.5" gives ${custom.length} layers with total depth ${customTotal}`);
check(columnOf(custom, 70, false, 50).height === 3.5 * 20, `at 1:50 the 3.5 m of that ground is ${columnOf(custom, 70, false, 50).height} mm`);

// the depth scale: nice steps, about 5 to 10 majors
const steps = [0.6, 2.69, 3.5, 12, 40].map((d) => ({ d, step: depthStep(d) }));
check(steps.every((s) => s.d / s.step <= 10 && s.d / s.step >= 3), `depth steps: ${steps.map((s) => `${s.d} m → ${s.step}`).join(", ")}`);

// labels: pairwise boxes never overlap, for 12 thin layers at two sizes in the scientific look
const overlaps = (items: readonly Item[]): number => {
  const boxes = items.filter((it) => it.kind === "text").map((it) => bounds([it])!);
  let n = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) n++;
    }
  return n;
};
for (const size of [70, 40]) {
  const items = renderStudy(soilProfile, { Layers: twelveText, Look: "scientific", Size: size, WaterTable: 0.2 }, { scale: 1, north: 0 });
  const texts = items.filter((it) => it.kind === "text").length;
  check(overlaps(items) === 0 && texts > 24, `12 thin layers at Size ${size}: ${texts} texts, ${overlaps(items)} overlapping pairs`);
}
// the water table's name sits in the same layout as the layers' names: London ground, water at 4.5 m
for (const size of [70, 40]) for (const look of ["scientific", "clean"]) {
  const items = renderStudy(soilProfile, { Layers: layersText(PRESETS[1].layers), WaterTable: 4.5, Look: look, Size: size }, { scale: 1, north: 0 });
  const water = items.filter((it) => it.kind === "text" && /^Water table \d/.test(it.text) && !it.text.includes("below"));
  check(water.length === 1 && overlaps(items) === 0, `London ground, water at 4.5 m, ${look}, Size ${size}: the water label is drawn (${water.length}), ${overlaps(items)} overlapping pairs`);
}
// labels that run past the column's base stay apart too
check(labelCentres([-1, -1.2, -1.4, -1.6, -1.8], 2, -10).every((y, i, a) => i === 0 || a[i - 1] - y >= 2 - 1e-9), "labels pushed apart stay apart");

// every ground, look and palette, hand-drawn and at the extremes of the settings
const extremes: Record<string, string | number | boolean>[] = [{}, { Size: 20 }, { Size: 2000 }, { WaterTable: 200 }, { WaterTable: 1.8, Wavy: 1, Surface: "paving" }, { Surface: "bare", Depths: false }, { Fit: "true", Size: 2000 }, { Fit: "true", Size: 20 }];
let worst = 0;
let bad = "";
for (const preset of PRESETS) {
  for (const extra of extremes) {
    for (const look of LOOKS) {
      for (const pal of PALETTES) {
        for (const hand of [false, true]) {
          const given = { ...extra, Layers: layersText(preset.layers), Look: look.value, Palette: pal.key, HandDrawn: hand };
          const items = renderStudy(soilProfile, given, { scale: 1, north: 0 });
          const problem = sound(items);
          if (problem && !bad) bad = `${preset.label} ${JSON.stringify(given)}: ${problem}`;
          worst = Math.max(worst, items.length);
          if (look.value === "abstract" && items.some((it) => it.kind === "text")) bad ||= `text in abstract for ${preset.label}`;
        }
      }
    }
  }
}
check(bad === "", `every ground, look, palette, hand-drawn and extreme setting draws sound items${bad ? `: ${bad}` : ""}`);
check(worst < 150, `the most items any of them draws is ${worst} (limit 150)`);
const sci = renderStudy(soilProfile, {}, { scale: 1, north: 0 });
check(sci.some((it) => it.kind === "text") && renderStudy(soilProfile, { Look: "abstract" }).every((it) => it.kind !== "text"), "scientific has text; abstract has none");

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
