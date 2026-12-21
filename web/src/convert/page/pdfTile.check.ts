// The PDF of a model with only 3D, and its tile on the converter page. The PDF holds the model's plan at its layer's
// scale, as Export PDF writes it; the tile is that PDF read back (the worker's peek) and drawn from its plan SVG. The
// converter read a page at 1:1 onto the blank drawing's 1:100 layer, and a page's line weights are paper weights, so
// every line came back 100 times too thick: 25 mm strokes on a 110 mm page, a black tile for a PDF that was right.
// A made-up building in Collada (walls, a floor, a roof and a partition, metres, z up), read by the converter. Run
// from web/:
//   npx tsx src/convert/page/pdfTile.check.ts

import "../node.ts";
import { describe, readAny, writeAs } from "../index.ts";
import { openPdf } from "@rodeo.build/pdf/read";
import type { HeadlessDrawing } from "../types.ts";

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

const MM_PER_PT = 25.4 / 72;

/** A box's twelve triangles. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
    [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
  ];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return f.flatMap((t) => t.flatMap((k) => v[k]));
}

/** A geometry element of flat triangles (x, y, z each), one material symbol. */
function geometry(id: string, flat: number[], symbol: string): string {
  const pos = flat.map((v) => +v.toFixed(4)).join(" ");
  const p = Array.from({ length: flat.length / 3 }, (_, i) => i).join(" ");
  return (
    `<geometry id="${id}"><mesh><source id="${id}-pos"><float_array id="${id}-pos-a" count="${flat.length}">${pos}</float_array>` +
    `<technique_common><accessor source="#${id}-pos-a" count="${flat.length / 3}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>` +
    `<vertices id="${id}-v"><input semantic="POSITION" source="#${id}-pos"/></vertices>` +
    `<triangles count="${flat.length / 9}" material="${symbol}"><input semantic="VERTEX" source="#${id}-v" offset="0"/><p>${p}</p></triangles></mesh></geometry>`
  );
}

// metres: a 10 by 8 m building, 3 m walls 0.2 m thick, a floor under it, a roof over it with a 0.3 m overhang
const walls = [box(0, 0, 0, 10, 0.2, 3), box(0, 7.8, 0, 10, 8, 3), box(0, 0, 0, 0.2, 8, 3), box(9.8, 0, 0, 10, 8, 3), box(6, 0.2, 0, 6.1, 7.8, 3)].flat();
const slabs = [box(0, 0, -0.2, 10, 8, 0), box(-0.3, -0.3, 3, 10.3, 8.3, 3.3)].flat();
const dae = `<?xml version="1.0" encoding="UTF-8"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
<asset><unit meter="1" name="meter"/><up_axis>Z_UP</up_axis></asset>
<library_effects>
<effect id="wall-fx"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>0.85 0.8 0.72 1</color></diffuse></lambert></technique></profile_COMMON></effect>
<effect id="slab-fx"><profile_COMMON><technique sid="COMMON"><lambert><diffuse><color>0.5 0.5 0.55 1</color></diffuse></lambert></technique></profile_COMMON></effect>
</library_effects>
<library_materials><material id="wallm" name="wall"><instance_effect url="#wall-fx"/></material><material id="slabm" name="slab"><instance_effect url="#slab-fx"/></material></library_materials>
<library_geometries>${geometry("wallsg", walls, "m1")}${geometry("slabsg", slabs, "m2")}</library_geometries>
<library_visual_scenes><visual_scene id="vs"><node name="Building">
<node id="walls" name="Walls"><instance_geometry url="#wallsg"><bind_material><technique_common><instance_material symbol="m1" target="#wallm"/></technique_common></bind_material></instance_geometry></node>
<node id="slabs" name="Slabs"><instance_geometry url="#slabsg"><bind_material><technique_common><instance_material symbol="m2" target="#slabm"/></technique_common></bind_material></instance_geometry></node>
</node></visual_scene></library_visual_scenes>
<scene><instance_visual_scene url="#vs"/></scene>
</COLLADA>`;

/** The stroke widths of an SVG's paths, and the share of its view box their ink covers (width times length over area). */
function ink(svg: string): { widths: number[]; cover: number; box: number[] } {
  const box = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "0 0 1 1").split(/[\s,]+/).map(Number);
  const widths: number[] = [];
  let covered = 0;
  for (const [, d, w] of svg.matchAll(/<path d="([^"]*)"[^>]*?stroke-width="([^"]+)"/g)) {
    const width = Number(w);
    widths.push(width);
    let at: number[] | null = null;
    for (const [, op, x, y] of d.matchAll(/([ML])\s*(-?[\d.eE+-]+)[\s,]+(-?[\d.eE+-]+)/g)) {
      const p = [Number(x), Number(y)];
      if (op === "L" && at) covered += Math.hypot(p[0] - at[0], p[1] - at[1]) * width;
      at = p;
    }
  }
  return { widths, cover: covered / (box[2] * box[3]), box };
}

/** What the worker's peek does with a converted file: reads it back and draws its plan, as planSvg does. */
async function peek(bytes: Uint8Array, name: string, scale?: number): Promise<{ back: HeadlessDrawing; svg: string }> {
  const back = await readAny(bytes, name, scale === undefined ? {} : { scale });
  return { back, svg: new TextDecoder().decode((await writeAs(back, "svg")).bytes) };
}

const drawing = await readAny(new TextEncoder().encode(dae), "building.dae");
const model = describe(drawing);
check(Object.keys(model.objects).join() === "mesh" && model.triangles === 84, `the building is 3D only (${JSON.stringify(model.objects)}, ${model.triangles} triangles)`);
const layerScale = model.layers[0].scale;

// ---- the PDF: the model's plan at its layer's scale -------------------------------------------------------------

const pdf = await writeAs(drawing, "pdf");
const pdfFile = await openPdf(pdf.bytes);
const page = await pdfFile.page(0);
const points = page.paths.flatMap((p) => p.subpaths.flatMap((s) => s.points));
const xs = points.map((p) => p.x);
const ys = points.map((p) => p.y);
const across = (Math.max(...xs) - Math.min(...xs)) * MM_PER_PT * layerScale;
const deep = (Math.max(...ys) - Math.min(...ys)) * MM_PER_PT * layerScale;
check(pdfFile.pages === 1 && page.paths.length >= 12, `the PDF is one page of the plan's lines (${pdfFile.pages} pages, ${page.paths.length} paths)`);
check(Math.abs(across - 10600) < 5 && Math.abs(deep - 8600) < 5, `its lines span the building and its roof at 1:${layerScale} (${across.toFixed(0)} by ${deep.toFixed(0)} mm)`);
check(page.paths.every((p) => p.stroke !== null && p.width > 0 && p.width < 2), "every line is stroked at a paper weight under 2 points");
// the partition's two faces, 0.1 m apart, are both drawn: a plan, not only the outline
const partition = [6000, 6100].map((x) => xs.some((v) => Math.abs((v - Math.min(...xs)) * MM_PER_PT * layerScale - (x + 300)) < 5));
check(partition.every(Boolean), "the partition inside is drawn too");

// ---- the tile: the PDF read back, drawn from its plan ------------------------------------------------------------

const paperMm = Math.max(...page.paths.map((p) => p.width)) * MM_PER_PT;
{
  const { back, svg } = await peek(pdf.bytes, pdf.name);
  const read = describe(back);
  check(read.bounds3d === null && read.bounds2d !== null && read.triangles === 0, "read back, the PDF is a plan with no 3D, so the tile draws its plan");
  check(read.layers.length === 1 && read.layers[0].scale === 1, `the page placed at 1:1 sits on a 1:1 layer (1:${read.layers[0]?.scale})`);
  const { widths, cover } = ink(svg);
  check(widths.length >= 12 && widths.every((w) => Math.abs(w - paperMm) < 0.01), `the plan's lines keep their paper weight, ${paperMm.toFixed(3)} mm (${[...new Set(widths)].join(", ")})`);
  check(cover < 0.15, `the lines cover little of the tile (${(cover * 100).toFixed(1)}%; at 100 times the weight they covered it all)`);

  // read at 1:50 the page is 50 times larger on a 1:50 layer: the same picture
  const at50 = await peek(pdf.bytes, pdf.name, 50);
  const scaled = describe(at50.back);
  const ink50 = ink(at50.svg);
  check(scaled.layers[0].scale === 50, `a page placed at 1:50 sits on a 1:50 layer (1:${scaled.layers[0].scale})`);
  const ratio = (scaled.bounds2d!.x1 - scaled.bounds2d!.x0) / (read.bounds2d!.x1 - read.bounds2d!.x0);
  check(Math.abs(ratio - 50) < 0.01 && Math.abs(ink50.cover - cover) < cover * 0.01, `and draws the same picture 50 times larger (${ratio.toFixed(2)}×, ${(ink50.cover * 100).toFixed(1)}% ink)`);
}

// ---- an EMF goes through the same page placing --------------------------------------------------------------------

{
  const emf = await writeAs(drawing, "emf");
  const { back, svg } = await peek(emf.bytes, emf.name);
  const { widths, cover } = ink(svg);
  check(describe(back).layers[0].scale === 1, "an EMF read back sits on a 1:1 layer");
  check(widths.length >= 12 && cover < 0.15, `and its lines cover little of the picture (${(cover * 100).toFixed(1)}%)`);
}

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
