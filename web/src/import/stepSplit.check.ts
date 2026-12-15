// Checks the batching of big STEP files (stepSplit.ts, and readStep's batches in step.ts). Run from web/:
//   npx tsx src/import/stepSplit.check.ts
// A model of 24 boxes in two colours is written by packages/step/src/write.ts and read whole; the same text is split
// into batches of a quarter its size, each read by a fresh OpenCascade instance, and the two reads must give
// the same triangles (within 1%) and the same part names and colours. Every batch is valid STEP: occt reads
// each one whole. A hand-written file checks the rules for references: a STYLED_ITEM that points at a solid
// in another batch goes with it, and a list loses the reference to that solid, its other entries kept.

import "../convert/node.ts";
import { exportStep } from "@rodeo.build/step/write";
import type { Model3D } from "@rodeo.build/vwx/scene3d";
import type { MeshFile, MeshTreeNode } from "@rodeo.build/vwx/meshFile";
import type { MeshPart } from "@rodeo.build/format";
import { loadOcct } from "@rodeo.build/brep";
import { readStep } from "@rodeo.build/step/read";
import { splitStep, withoutFaceUsages } from "@rodeo.build/step/stepSplit";
import { faceCount } from "@rodeo.build/format";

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
const triangles = (f: MeshFile): number => partsOf(f.tree?.top as MeshTreeNode).reduce((n, p) => n + faceCount(p), 0);
const signature = (f: MeshFile): string[] =>
  partsOf(f.tree?.top as MeshTreeNode)
    .map((p) => `${p.name} ${p.color ? `${p.color.r.toFixed(2)},${p.color.g.toFixed(2)},${p.color.b.toFixed(2)}` : "-"}`)
    .sort();

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const fresh = () => loadOcct();
const progressed: string[] = [];

// a model of 24 boxes, read whole and read in batches of a quarter its size
{
  const text = exportStep(boxes(24), false, "Boxes", new Date("2026-11-08T12:00:00Z")).text;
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
  check(splitStep(exportStep(boxes(2), false, "Two").text, 1_000_000) === null, "split: a file within the target is not split");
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

// an empty list left by a batch: an INVISIBILITY whose only item is in the other batch goes from this batch, and stays in its own
{
  const text = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('check'),'2;1');",
    "FILE_NAME('empty.stp','2026-12-07T00:00:00',(''),(''),'','','');",
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));",
    "ENDSEC;",
    "DATA;",
    "#10=CARTESIAN_POINT('origin',(0.,0.,0.));",
    "#11=MANIFOLD_SOLID_BREP('first',#10);",
    "#12=MANIFOLD_SOLID_BREP('second',#10);",
    "#20=SHAPE_REPRESENTATION('rep',(#11,#12),#30);",
    "#30=GEOMETRIC_REPRESENTATION_CONTEXT(3);",
    "#23=INVISIBILITY((#12));",
    "#24=INVISIBILITY((#11,#12));",
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  const batches = splitStep(text, 1) ?? [];
  const first = batches.find((b) => b.includes("#11=MANIFOLD_SOLID_BREP")) ?? "";
  const second = batches.find((b) => b.includes("#12=MANIFOLD_SOLID_BREP")) ?? "";
  check(!first.includes("#23=INVISIBILITY") && !first.includes("INVISIBILITY(())"), "empty list: an INVISIBILITY whose only item is in the other batch is left out of this one, with no INVISIBILITY(()) left");
  check(second.includes("#23=INVISIBILITY((#12));"), "empty list: the INVISIBILITY stays with its item");
  check(first.includes("#24=INVISIBILITY((#11));") && second.includes("#24=INVISIBILITY((#12));"), "empty list: a list of two loses the other batch's item and keeps its own");
}

// a usage that names an ADVANCED_FACE as its definition is left out of the text OpenCascade reads, and only that one
{
  const text = [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('check'),'2;1');",
    "FILE_NAME('usage.stp','2026-12-07T00:00:00',(''),(''),'','','');",
    "FILE_SCHEMA(('AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }'));",
    "ENDSEC;",
    "DATA;",
    "#10=CARTESIAN_POINT('origin',(0.,0.,0.));",
    "#11=SHAPE_ASPECT('face',' ',#12,.T.);",
    "#12=PRODUCT_DEFINITION_SHAPE(' ',' ',#13);",
    "#13=SHAPE_REPRESENTATION('rep',(#14),#15);",
    "#14=ADVANCED_FACE('face',(),#16,.T.);",
    "#15=GEOMETRIC_REPRESENTATION_CONTEXT(3);",
    "#16=PLANE('plane',#17);",
    "#17=AXIS2_PLACEMENT_3D('',#10,$,$);",
    "#30=GEOMETRIC_ITEM_SPECIFIC_USAGE('Geometric Component.1','GDT',#11,#13,#14);",
    "#31=GEOMETRIC_ITEM_SPECIFIC_USAGE('Kept.1','GDT',#11,#13,#11);",
    "#32=GEOMETRIC_ITEM_SPECIFIC_USAGE('Referred.1','GDT',#11,#13,#14);",
    "#33=DATUM_SYSTEM('frame',$,#12,.F.,(#32));",
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  const cut = new TextDecoder().decode(withoutFaceUsages(bytesOf(text)));
  check(!cut.includes("#30=GEOMETRIC_ITEM_SPECIFIC_USAGE"), "face usage: a usage whose definition is an ADVANCED_FACE is left out of the text OpenCascade reads");
  check(cut.includes("#31=GEOMETRIC_ITEM_SPECIFIC_USAGE('Kept.1'") && cut.includes("#32=GEOMETRIC_ITEM_SPECIFIC_USAGE('Referred.1'"), "face usage: a usage with another definition, and one something refers to, stay");
  check(cut.includes("#14=ADVANCED_FACE") && cut.includes("#33=DATUM_SYSTEM"), "face usage: the face and what the usage was on stay");
  const plain = bytesOf(text.replace(/^#3[012]=.*\n/gm, ""));
  check(withoutFaceUsages(plain) === plain, "face usage: text with no such usage is handed back as it is");
  const noFrame = bytesOf(text.replace(/^#33=.*\n/m, ""));
  check(withoutFaceUsages(noFrame) === noFrame, "face usage: a file with no DATUM_SYSTEM is handed back as it is, not parsed");
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
