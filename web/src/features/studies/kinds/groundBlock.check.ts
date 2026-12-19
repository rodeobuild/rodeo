// Checks the Ground Block study under Node. Run from web/:
//   npx tsx src/features/studies/kinds/groundBlock.check.ts
// The block's isometric projection, the layers' drawn thicknesses, the gap of the pulled-apart
// layers, the 3D solids' stacking and size, the figure's width at several sizes and shapes, the
// labels' spacing, and that every preset, look, palette and make draws sound items.

import { renderStudy } from "../engine.ts";
import { bounds, sound, type Item } from "@rodeo.build/site/draw";
import { PALETTES } from "@rodeo.build/site/style";
import { LOOKS } from "@rodeo.build/site/style";
import { layersText, PRESETS, type GroundLayer } from "@rodeo.build/site/ground";
import { COS30, drawnThicknesses, gapOf, groundBlock, isoOf, slabsOf } from "./groundBlock.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number, tol = 1e-4): boolean => Math.abs(a - b) <= tol;
const COUNT_LIMIT = 250;

// the projection: x across goes right and up, y back goes left and up, z up
const o = isoOf(0, 0, 0);
const ex = isoOf(1, 0, 0);
const ey = isoOf(0, 1, 0);
const ez = isoOf(0, 0, 1);
check(near(o.x, 0) && near(o.y, 0), `isoOf(0, 0, 0) is (${o.x}, ${o.y})`);
check(near(ex.x, 0.8660) && near(ex.y, 0.5), `isoOf(1, 0, 0) is (${ex.x.toFixed(4)}, ${ex.y.toFixed(4)}) (0.8660, 0.5)`);
check(near(ey.x, -0.8660) && near(ey.y, 0.5), `isoOf(0, 1, 0) is (${ey.x.toFixed(4)}, ${ey.y.toFixed(4)}) (-0.8660, 0.5)`);
check(near(ez.x, 0) && near(ez.y, 1), `isoOf(0, 0, 1) is (${ez.x}, ${ez.y}) (0, 1)`);
check(near(COS30, 0.8660254), `cos 30 is ${COS30.toFixed(6)}`);

// drawn thicknesses
const thick = [0.06, 0.28, 0.9];
const d1 = drawnThicknesses(thick.map((t, i) => ({ name: String(i), material: "clay", thickness: t })), 0.12);
check(near(d1[0], 0.108) && near(d1[1], 0.28) && near(d1[2], 0.9), `drawn thicknesses with Thin 0.12 are ${d1.map((d) => d.toFixed(3)).join(", ")} (0.108, 0.28, 0.9)`);
const d0 = drawnThicknesses(thick.map((t, i) => ({ name: String(i), material: "clay", thickness: t })), 0);
check(d0.every((d, i) => near(d, thick[i])), `drawn thicknesses with Thin 0 are true: ${d0.join(", ")}`);

// layers touch when not pulled apart; a gap of 0.5 × 0.8 × the mean otherwise
const drawn = drawnThicknesses(thick.map((t, i) => ({ name: String(i), material: "clay", thickness: t })), 0.12);
const touching = slabsOf(drawn, gapOf(drawn, 0));
check(touching.every((_, k) => k === 0 || near(touching[k].top, touching[k - 1].bottom)), `with Explode 0 each layer's top meets the one above's bottom`);
check(near(touching[0].top, 0), `the top layer starts at the ground surface (z ${touching[0].top})`);
const mean = drawn.reduce((a, b) => a + b, 0) / drawn.length;
const apart = slabsOf(drawn, gapOf(drawn, 0.5));
const gaps = apart.slice(1).map((s, k) => apart[k].bottom - s.top);
check(gaps.every((g) => near(g, 0.5 * 0.8 * mean)), `with Explode 0.5 each gap is ${gaps[0].toFixed(4)} m (0.5 × 0.8 × mean ${mean.toFixed(4)} = ${(0.4 * mean).toFixed(4)})`);

// the drawing has no solids; the solids stack from 0 to the total depth at true size
const london = "Made ground | fill | 1; Chalk | chalk | 1";
const drawing = renderStudy(groundBlock, { Layers: london });
check(!drawing.some((i) => i.kind === "solid"), "the drawing make has no solid items");
const solidItems = renderStudy(groundBlock, { Layers: london, Make: "solids" }, { scale: 50, north: 0 });
const solids = solidItems.filter((i): i is Extract<Item, { kind: "solid" }> => i.kind === "solid");
check(solids.length === 2, `the solids make has one solid per layer (${solids.length} of 2)`);
const zs = solids.map((s) => {
  const z = s.faces.flat().map((v) => v[2]);
  return { lo: Math.min(...z), hi: Math.max(...z) };
});
check(near(zs[0].hi, 0) && near(zs[0].lo, -20) && near(zs[1].hi, -20) && near(zs[1].lo, -40), `solids stack without gaps: top layer z ${zs[0].hi}..${zs[0].lo}, next ${zs[1].hi}..${zs[1].lo} (0..-20..-40 at 1:50, 1 m = 20 mm)`);
check(solids.every((s) => s.faces.length === 6), "each solid has six faces");
const xs = solids[0].faces.flat().map((v) => v[0]);
const ys = solids[0].faces.flat().map((v) => v[1]);
check(near(Math.max(...xs) - Math.min(...xs), 6 * 1000 / 50) && near(Math.max(...ys) - Math.min(...ys), 6 * 1000 / 50), `x and y extents are the block's width and breadth (${Math.max(...xs)} and ${Math.max(...ys)} mm at 1:50)`);
const plan = solidItems.filter((i) => i.kind === "path" && i.closed && i.pen !== undefined && i.fill === undefined);
check(plan.length === 1, "the make has one plan outline");

// the figure's width (its block faces only, not the labels) is the Size, for several shapes
for (const size of [110, 300]) {
  for (const [w, b] of [[6, 6], [20, 4], [2, 9]] as const) {
    const items = renderStudy(groundBlock, { Width: w, Breadth: b, Size: size, Look: "scientific", Palette: "ink", Explode: 0.3 }, { scale: 1, north: 0 }).filter((i) => i.kind === "path");
    const box = bounds(items);
    const width = box ? box.x1 - box.x0 : 0;
    check(box !== null && Math.abs(width - size) / size <= 0.02, `Size ${size}, block ${w} × ${b}: figure ${width.toFixed(2)} mm wide`);
  }
}

// labels of 12 layers of 0.05 m never overlap, at two sizes
const twelve = Array.from({ length: 12 }, (_, i) => ({ name: `Layer ${i + 1}`, material: ["clay", "sand", "gravel", "chalk"][i % 4], thickness: 0.05 }));
const twelveText = layersText(twelve as GroundLayer[]);
for (const size of [110, 60]) {
  const texts = renderStudy(groundBlock, { Layers: twelveText, Look: "scientific", Size: size }, { scale: 1, north: 0 }).filter((i) => i.kind === "text");
  const boxes = texts.map((t) => bounds([t])!);
  let clash = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i];
    const b = boxes[j];
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) clash++;
  }
  check(texts.length >= 24 && clash === 0, `12 layers at Size ${size}: ${texts.length} texts, ${clash} overlapping pairs`);
}

// the abstract look has no text; the scientific one has some; the notes say when layers are thickened
const abstract = renderStudy(groundBlock, { Look: "abstract", Layers: london });
check(!abstract.some((i) => i.kind === "text"), "the abstract look has no text");
const sci = renderStudy(groundBlock, { Look: "scientific", Layers: london });
check(sci.some((i) => i.kind === "text"), `the scientific look has ${sci.filter((i) => i.kind === "text").length} texts`);
const thickNote = (items: readonly Item[]): boolean => items.some((i) => i.kind === "text" && i.text.startsWith("Thin layers are drawn thicker"));
check(thickNote(renderStudy(groundBlock, { Layers: "A | clay | 0.06; B | clay | 1", Thin: 0.12 })), "a thin layer gets the thin note");
check(!thickNote(renderStudy(groundBlock, { Layers: "A | clay | 0.06; B | clay | 1", Thin: 0 })), "with Thin 0 no thin note");

// every preset, look, palette and make: sound and not too many objects
const hard: Record<string, string | number | boolean>[] = [
  {},
  { Width: 0.5, Breadth: 500, Explode: 1, Thin: 1 },
  { Width: 500, Breadth: 0.5, Explode: 0, Thin: 0 },
  { Size: 20, HandDrawn: true },
  { Size: 2000, Surface: "bare" },
];
let runs = 0;
for (const p of PRESETS) {
  for (const look of LOOKS) for (const pal of PALETTES) for (const make of ["drawing", "solids"]) for (const extra of hard) {
    const items = renderStudy(groundBlock, { ...extra, Layers: layersText(p.layers), Look: look.value, Palette: pal.key, Make: make }, { scale: 50, north: 0 });
    const bad = sound(items);
    runs++;
    if (bad) check(false, `${p.key} ${look.value} ${pal.key} ${make}: ${bad}`);
    if (items.length >= COUNT_LIMIT) check(false, `${p.key} ${look.value} ${pal.key} ${make}: ${items.length} items`);
  }
}
check(runs > 0 && failures === 0, `${runs} renders of every preset, look, palette and make, and the extreme settings, are sound and under ${COUNT_LIMIT} items`);

if (failures) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all checks passed");
process.exit(0);
