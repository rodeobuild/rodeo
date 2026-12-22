// How long everyday edits take on a big drawing, with the reads the editor makes after each: the layer's objects, the
// layers list and, for the slower half, the 3D. Each step is timed in a fresh drawing opened once, the modules started
// first as the editor's page starts them, and each is done `ROUNDS` times: the first (cold) and the median are printed.
//
//   npx tsx scripts/edit-bench.ts              every drawing
//   npx tsx scripts/edit-bench.ts vwx rvt      the drawings whose name has one of these words
//   npx tsx scripts/edit-bench.ts --top 8 ...  with the functions each step spends most in
//
// The samples are public files kept outside the repository (SAMPLES, as for flow-bench.ts).

import { readFileSync } from "node:fs";
import { Session as Inspector, type Profiler } from "node:inspector/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { shapeBBox } from "@rodeo.build/geom/appShapes";
import type { ObjectInfo } from "@rodeo.build/vwx";
import "../src/convert/node.ts";
import { readAny } from "../src/convert/index.ts";
import { drawingModules } from "../src/convert/modules.ts";

const SAMPLES = process.env.SAMPLES ?? join(homedir(), "Desktop/openvwx-scratch/version-samples");
const DRAWINGS: readonly (readonly [string, string])[] = [
  ["vwx symbols", "vwx/found-2026-12-21/onokennote-VectorworksTools/コンセントスイッチ照明サンプル.vwx"],
  ["vwx house", "vwx/found-2026-12-08/bedlam-floor-plan/floor-plan.vwx"],
  ["dgn plan", "dgn/V7/tika-dgn7/1264t.dgn"],
  ["dwg blocks", "dwg/found-2026-12-08/libredwg-2018-Dynblocks.dwg"],
  ["ifc house", "ifc/IFC4/ifc4rac_basic_sample_project.ifc"],
  ["rhino wheel", "3dm/V4/v4_Wheel_PG.3dm"],
  ["sweet home flat", "sh3d/gallery_Loft_Apartment-compressed.sh3d"],
  ["skp theatre", "skp/SU2017/skpwright_theater-2017.skp"],
  ["rvt house", "rvt/2014/rac_basic_sample_project.rvt"],
];
const ROUNDS = 5;

const args = process.argv.slice(2);
const at = args.indexOf("--top");
const top = at < 0 ? 0 : Number(args.splice(at, 2)[1]);
const wanted = DRAWINGS.filter(([name]) => !args.length || args.some((a) => name.includes(a)));

/** The functions a step spent most of its own time in. */
function busiest(profile: Profiler.Profile, n: number): string[] {
  const names = new Map(profile.nodes.map((x) => [x.id, `${x.callFrame.functionName || "(anonymous)"} ${x.callFrame.url.split("/web/").pop() ?? ""}`]));
  const time = new Map<string, number>();
  (profile.samples ?? []).forEach((id, i) => time.set(names.get(id)!, (time.get(names.get(id)!) ?? 0) + (profile.timeDeltas?.[i] ?? 0)));
  return [...time].filter(([k]) => !k.startsWith("(idle)") && !k.startsWith("(program)")).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, us]) => `${(us / 1000).toFixed(1).padStart(9)} ms  ${k}`);
}

/** The middle x of the objects' boxes and their y range, for a cut across the drawing; null with nothing drawn. */
function extent(objects: readonly ObjectInfo[]): { x: number; y0: number; y1: number } | null {
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const o of objects) {
    if (!o.shape) continue;
    const b = shapeBBox(o.shape);
    if (!b) continue;
    [x0, x1, y0, y1] = [Math.min(x0, b.x0), Math.max(x1, b.x1), Math.min(y0, b.y0), Math.max(y1, b.y1)];
  }
  return x0 <= x1 ? { x: (x0 + x1) / 2, y0, y1 } : null;
}

await drawingModules(0);
const inspector = new Inspector();
inspector.connect();
await inspector.post("Profiler.enable");
await inspector.post("Profiler.setSamplingInterval", { interval: 200 });

for (const [name, file] of wanted) {
  const { session } = await readAny(new Uint8Array(readFileSync(join(SAMPLES, file))), file.split("/").pop()!);
  const { doc } = session;
  const layers = doc.layers();
  // the layer with the most objects is the one worked on
  const layer = layers.map((l) => ({ id: l.id, n: doc.objects(l.id).length })).sort((a, b) => b.n - a.n)[0]!;
  const ids = doc.objects(layer.id).filter((o) => o.shape && !o.id.includes("/")).map((o) => o.id);
  console.log(`\n${name}: ${ids.length} objects on the layer, ${layers.length} layers`);
  const reads = (): void => {
    doc.layers();
    doc.objects(layer.id);
  };
  const one = ids[ids.length >> 1] ?? doc.objects(layer.id).find((o) => !o.id.includes("/"))!.id;
  const many = ids.slice(0, 2000);
  // the 3D commands take the objects of that layer that draw nothing in plan by themselves, meshes and solids among them
  const solids = doc.objects(layer.id).filter((o) => !o.shape && !o.id.includes("/")).map((o) => o.id).slice(0, 2000);
  const undone = (run: () => void) => (): void => {
    const before = doc.revision();
    try {
      run();
    } catch (e) {
      refused = e instanceof Error ? e.message : String(e);
    }
    if (doc.revision() !== before) session.undo();
  };
  let refused = "";
  // an object in the middle of a group: what an imported model's parts are (null when the layer has no groups)
  const inside = doc.objects(layer.id).filter((o) => o.parentId !== null && !o.id.includes("/"));
  const part = inside.length ? inside[inside.length >> 1]!.id : null;
  const steps: readonly (readonly [string, () => void])[] = [
    ...(part
      ? ([
          ["move one part", () => session.moveObjects([part], 10, 5)],
          ["3D after that", () => {
            session.moveObjects([part], 1, 0);
            doc.model3d?.();
          }],
        ] as const)
      : []),
    ["move one object", () => session.moveObjects([one], 10, 5)],
    ["move many", () => session.moveObjects(many, 10, 5)],
    ["duplicate one", () => void session.duplicateObjects([one], 50, 50)],
    ["duplicate many", () => void session.duplicateObjects(many, 50, 50)],
    ["undo", () => session.undo()],
    ["redo", () => session.redo()],
    ["3D after an edit", () => {
      session.moveObjects([one], 1, 0);
      doc.model3d?.();
    }],
    // the heavier commands, each undone so the next round starts from the same drawing
    ["cut a 3D section", undone(() => {
      const box = extent(doc.objects(layer.id));
      if (box) session.cut3DSection(solids, { x: box.x, y: box.y0 }, { x: box.x, y: box.y1 }, true, layer.id);
    })],
    ["to meshes", undone(() => void session.convertToMeshes(solids))],
    ["simplify meshes", undone(() => void session.simplifyMeshes(solids, 0.5))],
    ["to 3D polygons", undone(() => void session.convertTo3DPolygons(solids))],
    ["to groups", undone(() => void session.convertToGroups(solids))],
    ["group and ungroup", undone(() => void session.ungroupObjects([session.groupObjects(many)]))],
    ["delete ten", () => session.deleteObjects(session.doc.objects(layer.id).filter((o) => o.shape && !o.id.includes("/")).slice(-10).map((o) => o.id))],
  ];
  for (const [step, run] of steps) {
    refused = "";
    const times: number[] = [];
    if (top) await inspector.post("Profiler.start");
    for (let i = 0; i < ROUNDS; i++) {
      const t = performance.now();
      run();
      reads();
      times.push(performance.now() - t);
    }
    const profile = top ? (await inspector.post("Profiler.stop")).profile : null;
    const middle = [...times].sort((a, b) => a - b)[ROUNDS >> 1]!;
    console.log(`  ${step.padEnd(18)} first ${times[0]!.toFixed(1).padStart(8)} ms   median ${middle.toFixed(1).padStart(8)} ms${refused ? `   (refused: ${refused.slice(0, 60)})` : ""}`);
    if (profile) for (const line of busiest(profile, top)) console.log(line);
  }
}
inspector.disconnect();
