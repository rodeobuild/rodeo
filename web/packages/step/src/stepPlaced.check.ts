// Checks which placed solid a mesh is (stepAssembly.ts `placedOnOf`): the solid whose extreme vertices lie on the mesh's
// points, the nearest box centre among several. Run from web/:
//   npx tsx packages/step/src/stepPlaced.check.ts
// Built solids and meshes prove the rule; with STEP_PMI_SAMPLES naming the folder of NIST's public PMI files, every mesh
// occt gives is matched both ways, the vertex rule and the box centre (`placedHitOf`), and the two must never name
// different solids.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { placedHitOf, placedOnOf, placedSolidsOf, type PlacedSolid } from "./stepAssembly.ts";
import { boxOfPositions, layersOfStep } from "./stepLayers.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type P3 = [number, number, number];
const solid = (shape: number, lo: P3, hi: P3, extremes: P3[]): PlacedSolid => ({ box: { lo, hi }, shape, layer: null, kind: "brep", definition: shape, product: `p${shape}`, path: [], extremes });

// 1. a solid whose round end reaches past its vertices: its vertex box is 10..100 in x, its mesh 0..100, so the box centres
// are 5 mm apart (past the centre test's 0.5 mm), but its six extreme vertices are points of the mesh
{
  const vertices: P3[] = [[10, 0, 0], [100, 20, 0], [10, 20, 10], [100, 0, 10], [10, 10, 0], [100, 10, 10]];
  const s = solid(1, [10, 0, 0], [100, 20, 10], vertices);
  const mesh = [0, 10, 5, ...vertices.flat(), 50, 10, 5];
  check(placedHitOf([s], boxOfPositions(mesh)) === undefined, "built: the box centre test misses a solid whose curved end reaches past its vertices");
  check(placedOnOf([s], mesh) === s, "built: the solid's vertices on the mesh name it");
}

// 2. a pin in a plate's hole: the pin's vertices are points of the plate's mesh too, so the nearest centre decides
{
  const plate = solid(1, [0, 0, 0], [100, 100, 10], [[0, 0, 0], [100, 100, 10], [0, 100, 10], [100, 0, 0]]);
  const pin = solid(2, [70, 70, 0], [80, 80, 10], [[70, 75, 0], [80, 75, 10], [75, 70, 0], [75, 80, 10]]);
  const plateMesh = [...plate.extremes!.flat(), ...pin.extremes!.flat(), 30, 30, 5];
  const pinMesh = pin.extremes!.flat();
  check(placedOnOf([plate, pin], plateMesh) === plate, "built: a plate whose mesh also holds a pin's vertices is the plate (nearest centre)");
  check(placedOnOf([plate, pin], pinMesh) === pin, "built: the pin's own mesh is the pin");
  check(placedOnOf([plate, pin], [200, 200, 200, 210, 210, 210]) === undefined, "built: a mesh holding no solid's vertices names none");
}

// 3. two solids at one place (a copy): neither is clearly nearer, so none is named
{
  const v: P3[] = [[0, 0, 0], [10, 10, 10]];
  check(placedOnOf([solid(1, [0, 0, 0], [10, 10, 10], v), solid(2, [0, 0, 0], [10, 10, 10], v)], v.flat()) === undefined, "built: two solids in one place name none");
}

const folder = process.env.STEP_PMI_SAMPLES;
if (folder && existsSync(folder)) {
  const { loadOcct } = await import("@rodeo.build/brep");
  const occt = (await loadOcct()) as unknown as { ReadStepFile(b: Uint8Array, p: object): { success: boolean; meshes: { attributes: { position: { array: number[] } } }[] } };
  const tally = { meshes: 0, vertex: 0, centre: 0, both: 0, differ: 0 };
  for (const name of readdirSync(folder).filter((n) => /\.(stp|step)$/i.test(n)).sort()) {
    const bytes = new Uint8Array(readFileSync(join(folder, name)));
    let r: ReturnType<typeof occt.ReadStepFile> | null = null;
    try {
      r = occt.ReadStepFile(bytes, { linearUnit: "millimeter", linearDeflectionType: "bounding_box_ratio", linearDeflection: 0.001, angularDeflection: 0.25 });
    } catch {
      r = null;
    }
    const placed = r?.success ? placedSolidsOf(layersOfStep(new TextDecoder("latin1").decode(bytes))) : null;
    if (!r || !placed) continue;
    const breps = placed.solids.filter((s) => s.kind === "brep");
    let vertex = 0;
    let centre = 0;
    for (const m of r.meshes) {
      const pos = m.attributes.position.array;
      const o = placedOnOf(breps, pos);
      const h = placedHitOf(breps, boxOfPositions(pos));
      tally.meshes++;
      if (o) vertex++;
      if (h) centre++;
      if (o && h) tally.both++;
      if (o && h && o !== h) tally.differ++;
    }
    tally.vertex += vertex;
    tally.centre += centre;
    console.log(`     ${name}: ${r.meshes.length} meshes, ${breps.length} solids, by vertices ${vertex}, by centre ${centre}`);
  }
  check(tally.meshes > 0 && tally.differ === 0, `public files: the vertex rule and the box centre never name different solids (${tally.both} named by both)`);
  check(tally.vertex >= tally.centre, `public files: the vertex rule names at least as many meshes as the box centre (${tally.vertex} against ${tally.centre} of ${tally.meshes})`);
}

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all placed-solid checks passed");
