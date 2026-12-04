// Checks the batching of big STEP files (stepSplit.ts, and readStep's batches in step.ts). Run from web/:
//   npx tsx src/import/stepSplit.check.ts
// A model of 24 boxes in two colours is written by export/step.ts and read whole; the same text is split
// into batches of a quarter its size, each read by a fresh OpenCascade instance, and the two reads must give
// the same triangles (within 1%) and the same part names and colours. Every batch is valid STEP: occt reads
// each one whole. A hand-written file checks the rules for references: a STYLED_ITEM that points at a solid
// in another batch goes with it, and a list loses the reference to that solid, its other entries kept.

import "../convert/node.ts";
import { exportStep } from "../export/step.ts";
import type { Model3D } from "../export/scene3d.ts";
import type { MeshFile, MeshPart, MeshTreeNode } from "./mesh.ts";
import { loadOcct } from "./occt.ts";
import { readStep } from "./step.ts";
import { splitStep } from "./stepSplit.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type V3 = [number, number, number];

/** A box's 12 triangles, counter-clockwise from outside, in millimetres. */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): V3 => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, d, e]) => [...c(a), ...c(b), ...c(d), ...c(a), ...c(d), ...c(e)]);
}

/** `n` boxes along x, each named and coloured, the even ones red and the odd ones blue. */
const boxes = (n: number): Model3D => ({
  layers: [
    {
      id: "L",
      name: "Design Layer-1",
      elevation: 0,
      objects: Array.from({ length: n }, (_, i) => ({
        id: `o${i}`,
        name: `Box ${i}`,
        className: "None",
        pieces: [{ color: i % 2 ? "#0000ff" : "#ff0000", opacity: 1, triangles: new Float32Array(box(i * 2000, 0, 0, i * 2000 + 1000, 1000 + (i % 3) * 100, 1000)) }],
      })),
    },
  ],
});

function partsOf(node: MeshTreeNode): MeshPart[] {
  return [...node.parts, ...node.groups.flatMap(partsOf)];
}
const triangles = (f: MeshFile): number => partsOf(f.tree?.top as MeshTreeNode).reduce((n, p) => n + p.faces.length, 0);
const signature = (f: MeshFile): string[] =>
  partsOf(f.tree?.top as MeshTreeNode)
    .map((p) => `${p.name} ${p.color ? `${p.color.r.toFixed(2)},${p.color.g.toFixed(2)},${p.color.b.toFixed(2)}` : "-"}`)
    .sort();

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const fresh = () => loadOcct();
const progressed: string[] = [];

// a model of 24 boxes, read whole and read in batches of a quarter its size
{
  const text = exportStep(boxes(24), false, "Boxes.vwx", new Date("2026-11-08T12:00:00Z")).text;
  const target = Math.floor(text.length / 4);
  const batches = splitStep(text, target);
  check(batches !== null && batches.length >= 3, `split: 24 boxes in a quarter-size target make ${batches?.length ?? 0} batches`);
  const whole = await readStep(bytesOf(text), fresh);
  const t0 = performance.now();
  const split = await readStep(bytesOf(text), fresh, { batch: target, progress: (t) => progressed.push(t) });
  console.log(`  split read in ${Math.round(performance.now() - t0)} ms`);
  const wholeTris = triangles(whole);
  const splitTris = triangles(split);
  check(wholeTris === 24 * 12 && Math.abs(splitTris - wholeTris) <= wholeTris * 0.01, `split: the triangles match the whole read (${splitTris} against ${wholeTris})`);
  check(JSON.stringify(signature(split)) === JSON.stringify(signature(whole)), `split: the same part names and colours (${signature(split).length} parts)`);
  check(progressed.length === batches?.length && progressed[0] === `Reading part 1 of ${batches?.length} of the STEP file`, `split: progress says each part (${progressed.length} messages)`);
  for (const [i, b] of (batches ?? []).entries()) {
    let ok = true;
    try {
      const f = await readStep(bytesOf(b), fresh, { batch: Number.MAX_SAFE_INTEGER });
      ok = f.parts.length + partsOf(f.tree?.top as MeshTreeNode).length > 0;
    } catch {
      ok = false;
    }
    check(ok, `split: batch ${i + 1} is valid STEP that occt reads whole`);
  }
  // a small file is not split at all
  check(splitStep(exportStep(boxes(2), false, "Two.vwx").text, 1_000_000) === null, "split: a file within the target is not split");
}

// the rules for references, on a hand-written file of two solids that share a point and a representation
{
  const text = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('check'),'2;1');",
    "FILE_NAME('rules.stp','2026-11-08T00:00:00',(''),(''),'','','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    "#10=CARTESIAN_POINT('origin',(0.,0.,0.));",
    "#11=MANIFOLD_SOLID_BREP('first',#10);",
    "#12=MANIFOLD_SOLID_BREP('second',#10);",
    "#20=SHAPE_REPRESENTATION('rep',(#11,#12,#10),#30);",
    "#21=STYLED_ITEM('',(#40),#12);",
    "#22=PRESENTATION_STYLE_ASSIGNMENT((#41));",
    "#30=GEOMETRIC_REPRESENTATION_CONTEXT(3);",
    "#40=PRESENTATION_STYLE_ASSIGNMENT((#41));",
    "#41=SURFACE_STYLE_USAGE(.BOTH.,#42);",
    "#42=SURFACE_SIDE_STYLE('',(#43));",
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  const batches = splitStep(text, 1) ?? [];
  check(batches.length === 2, `rules: two solids in two batches (${batches.length})`);
  const withFirst = batches.find((b) => b.includes("#11=MANIFOLD_SOLID_BREP")) ?? "";
  const withSecond = batches.find((b) => b.includes("#12=MANIFOLD_SOLID_BREP")) ?? "";
  check(withFirst.includes("#20=SHAPE_REPRESENTATION('rep',(#11,#10),#30);"), "rules: the list keeps its other entries (#20 holds #11 and #10)");
  check(!withFirst.includes("#21=STYLED_ITEM"), "rules: the STYLED_ITEM on the second solid is dropped from the first batch");
  check(withSecond.includes("#21=STYLED_ITEM('',(#40),#12);"), "rules: the STYLED_ITEM stays with its solid");
  check(withSecond.includes("#20=SHAPE_REPRESENTATION('rep',(#12,#10),#30);"), "rules: the second batch's list loses #11 and keeps #12 and #10");
  check(withFirst.includes("#10=CARTESIAN_POINT") && withSecond.includes("#10=CARTESIAN_POINT"), "rules: a shared point goes with both solids");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
