// Checks the Ground Section under Node. Run from web/:
//   npx tsx src/features/studies/kinds/groundSection.check.ts
// The strata never cross for any seed and dip, a flat ground lies exactly at its depths, the section
// is the width the scale says, each layer is one polygon sharing its boundary points with its
// neighbours, the foundation's bearing layer is the one its toe lies in, the layer names never
// overlap, and every ground, look, palette and building draws sound items.

import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { renderStudy } from "../engine.ts";
import { PALETTES, LOOKS } from "@rodeo.build/site/style";
import { layersText, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { layerOutline } from "./soilProfile.ts";
import { boundaryPoints, bearingName, groundSection, type Geo } from "./groundSection.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const tenThin: GroundLayer[] = Array.from({ length: 10 }, (_, i) => ({ name: `Layer ${i + 1}`, material: ["sand", "clay", "silt", "gravel"][i % 4], thickness: 0.2 }));
const first = [...PRESETS[0].layers];

// the boundaries never cross, at every sample, for seeds 1 to 25 and three dips
{
  let bad = 0;
  let worst = Infinity;
  for (const layers of [first, tenThin])
    for (const dip of [-20, 0, 20])
      for (let seed = 1; seed <= 25; seed++) {
        const g: Geo = { layers, width: 30, relief: 3, dip, wavy: 1, seed };
        const rows = boundaryPoints(g, 1, 300);
        for (let j = 0; j + 1 < rows.length; j++)
          for (let i = 0; i < 300; i++) {
            const gap = rows[j][i].y - rows[j + 1][i].y;
            worst = Math.min(worst, gap);
            if (!(gap > 0)) bad++;
          }
      }
  check(bad === 0, `seeds 1 to 25, dips -20, 0 and 20, the first ground and 10 layers of 0.2 m: strata strictly in order at every sample (smallest gap ${worst.toFixed(4)} m)`);
}

// flat ground: straight boundaries at the cumulative depths
{
  const g: Geo = { layers: first, width: 30, relief: 0, dip: 0, wavy: 0, seed: 1 };
  const k = 200 / 30;
  const rows = boundaryPoints(g, k, 60);
  let cum = 0;
  let worst = 0;
  rows.forEach((row, j) => {
    if (j > 0 && j < first.length) cum += first[j - 1].thickness;
    const want = j === rows.length - 1 ? -(first.reduce((a, l) => a + l.thickness, 0)) * k : -cum * k;
    for (const p of row) worst = Math.max(worst, Math.abs(p.y - want));
  });
  check(worst < 0.01, `relief, wave and dip 0: every boundary is straight at its depth, within ${worst.toFixed(6)} mm`);
}

// the section's width: the Size at fit, the width times the scale at the layer's scale
{
  const fit = renderStudy(groundSection, { Layers: layersText(first), Relief: 3, Dip: 10 }, { scale: 1, north: 0 });
  const surf = fit.find((it) => it.kind === "path" && it.pen?.width !== undefined && it.points.length === 60 && !it.closed && it.pen.width > 0.4);
  if (surf && surf.kind === "path") {
    const xs = surf.points.map((p) => p.x);
    const w = Math.max(...xs) - Math.min(...xs);
    check(Math.abs(w - 200) < 0.5, `fit: the surface spans ${w.toFixed(3)} mm for 30 m (Size 200)`);
  } else check(false, "fit: the surface line was not found");
  const tr = renderStudy(groundSection, { Layers: "A | sand | 2; B | clay | 3", Fit: "true", Relief: 0, Dip: 0, Wavy: 0, Width: 30 }, { scale: 100, north: 0 });
  const b = bounds(tr.filter((it) => it.kind === "path" && it.fill !== undefined && !it.pen));
  check(b !== null && Math.abs(b.x1 - b.x0 - 300) < 0.5, `at 1:100 a 30 m section is ${b ? (b.x1 - b.x0).toFixed(3) : "missing"} mm wide (300)`);
  const layer = tr.find((it) => it.kind === "path" && it.fill !== undefined && !it.pen);
  if (layer && layer.kind === "path") {
    const ys = layer.points.map((p) => p.y);
    const tall = Math.max(...ys) - Math.min(...ys);
    check(Math.abs(tall - 20) < 1e-6, `at 1:100 the 2 m layer is ${tall.toFixed(3)} mm tall (20)`);
  }
}

// one polygon per layer, and neighbours share their boundary points exactly
{
  const g: Geo = { layers: first, width: 30, relief: 2, dip: 6, wavy: 0.6, seed: 4 };
  const bs = boundaryPoints(g, 6.7);
  let shared = true;
  for (let i = 0; i + 1 < first.length; i++) {
    const a = layerOutline(bs, i);
    const b = layerOutline(bs, i + 1);
    const m = bs[0].length;
    const bottomA = a.slice(m).reverse();
    const topB = b.slice(0, m);
    if (bottomA.some((p, q) => p.x !== topB[q].x || p.y !== topB[q].y)) shared = false;
  }
  const items = renderStudy(groundSection, { Layers: layersText(first), Relief: 2, Dip: 6, Wavy: 0.6, Seed: 4, Building: "none", Tree: false }, { scale: 1, north: 0 });
  const fills = items.filter((it) => it.kind === "path" && it.closed && it.fill !== undefined && it.pen === undefined).length;
  check(shared && fills === first.length, `${first.length} layer polygons, neighbours sharing their boundary points exactly: ${shared} (${fills} filled outlines drawn)`);
}

// the foundation's bearing layer
{
  const top: GroundLayer[] = [{ name: "Top", material: "topsoil", thickness: 1 }, { name: "Clay", material: "clay", thickness: 4 }, { name: "Rock", material: "bedrock", thickness: 5 }];
  const g: Geo = { layers: top, width: 30, relief: 0, dip: 0, wavy: 0, seed: 1 };
  const a = bearingName(g, 3);
  const b = bearingName(g, 6.5);
  const c = bearingName(g, 40);
  check(a === "Clay" && b === "Rock" && c === "Rock", `bearing layer: 3 m → ${a}, 6.5 m → ${b}, 40 m → ${c} (Clay, Rock, Rock)`);
  const toe = renderStudy(groundSection, { Layers: "Top | topsoil | 1; Clay | clay | 4; Rock | bedrock | 5", Relief: 0, Dip: 0, Wavy: 0, Building: "piles", FoundDepth: 3, Tree: false }, { scale: 1, north: 0 });
  check(toe.some((it) => it.kind === "text" && it.text.includes("Bears on Clay at 3.0 m")), `the drawing says "Bears on Clay at 3.0 m"`);
}

// the right-edge layer names never overlap, for 10 thin layers in the scientific look
{
  const items = renderStudy(groundSection, { Layers: layersText(tenThin), Look: "scientific" }, { scale: 1, north: 0 });
  const boxes = items.filter((it) => it.kind === "text").map((it) => bounds([it])!);
  let overlapping = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const c = boxes[j];
      if (a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1) overlapping++;
    }
  check(overlapping === 0, `10 thin layers, scientific: ${boxes.length} texts, ${overlapping} overlapping pairs`);
}

// the foundation's name beside its toe does not overlap the layers' names, for the London ground
for (const building of ["piles", "basement", "pad"]) {
  const items = renderStudy(groundSection, { Building: building, FoundDepth: 8, Look: "scientific" }, { scale: 1, north: 0 });
  const boxes = items.filter((it) => it.kind === "text").map((it) => bounds([it])!);
  let overlapping = 0;
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const c = boxes[j];
      if (a.x0 < c.x1 && c.x0 < a.x1 && a.y0 < c.y1 && c.y0 < a.y1) overlapping++;
    }
  check(overlapping === 0, `London ground, ${building} at 8 m, scientific: ${boxes.length} texts, ${overlapping} overlapping pairs`);
}

// every ground, look, palette and foundation draws sound items
{
  let bad = "";
  let worst = 0;
  for (const preset of PRESETS)
    for (const building of ["none", "pad", "basement", "piles"])
      for (const look of LOOKS)
        for (const pal of PALETTES) {
          const given = { Layers: layersText([...preset.layers]), Building: building, Look: look.value, Palette: pal.key, FoundDepth: 2.5, Width: 30 };
          const items = renderStudy(groundSection, given, { scale: 1, north: 0 });
          const problem = sound(items);
          if (problem && !bad) bad = `${preset.label} ${building} ${look.value} ${pal.key}: ${problem}`;
          worst = Math.max(worst, items.length);
          if (look.value === "abstract" && items.some((it: Item) => it.kind === "text")) bad ||= "text in the abstract look";
        }
  check(bad === "", `every ground, look, palette and foundation draws sound items${bad ? `: ${bad}` : ""}`);
  check(worst < 250, `the most items any of them draws is ${worst} (limit 250)`);
}

// the hard settings: the smallest and largest widths, the deepest foundations, arctic-like flat ground
{
  const extremes: Record<string, string | number | boolean>[] = [
    { Width: 2, Building: "basement", FoundDepth: 60 },
    { Width: 2000, Building: "piles", FoundDepth: 0.3, Size: 20 },
    { Width: 2000, Building: "pad", Size: 2000, Fit: "true" },
    { Width: 8, Building: "piles", WaterTable: 200 },
    { Width: 150, Tree: true, Relief: 30, Dip: -20, Wavy: 1 },
    { Relief: 0, Dip: 0, Wavy: 0, Tree: false, Building: "none" },
    { Seed: 999, Dip: 20, Wavy: 1, Relief: 30 },
  ];
  let bad = "";
  for (const extra of extremes) for (const look of LOOKS) {
    const items = renderStudy(groundSection, { ...extra, Look: look.value }, { scale: 1, north: 0 });
    const problem = sound(items);
    if (problem && !bad) bad = `${JSON.stringify(extra)}: ${problem}`;
  }
  check(bad === "", `the hard settings draw sound items${bad ? `: ${bad}` : ""}`);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exit(failures ? 1 : 0);
