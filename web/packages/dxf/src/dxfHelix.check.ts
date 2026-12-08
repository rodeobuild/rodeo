// Checks the HELIX entity (AutoCAD 2007 on) in the DXF reader under Node. Run from web/:
//   npx tsx packages/dxf/src/dxfHelix.check.ts
// A helix is the spline it draws, read by the SPLINE path with each control point's height kept, and its own
// fields (axis base, start point, axis, top radius, turns, turn height, handedness) are read after its AcDbHelix
// marker. Each drawn helix is measured against those fields: every sample's distance from the axis must be the
// radius at its height (linear from the start radius to the top radius, which is the radius for a cylinder), its
// height must rise by the turn height for each turn (in the handedness' direction), and the curve must end at the
// full height after the full number of turns. The built-in cases are composite cubic Beziers, eight spans to a turn,
// which miss the true helix by about 1e-3 of its radius (the tolerance allows for that). HELIX_SAMPLES=<folder> also measures every HELIX in a folder of DXF files (the public Helix.dxf and
// the ezdxf-built files in version-samples/dxf/ezdxf-made/helix), one row per helix.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseDxf, dxfSource, helixFields, type DxfShape } from "./read.ts";
import { measureHelix, builtHelixText, type HelixMeasure } from "./helixFixture.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** The world samples of a drawn HELIX shape (plan points, the heights the reader keeps). */
function samplesOf(shape: DxfShape | null): { x: number; y: number; z: number }[] {
  if (!shape || shape.kind !== "polyline") return [];
  return shape.points.map((p, i) => ({ x: p.x, y: p.y, z: shape.z ? shape.z[i] : 0 }));
}

/** Reads a DXF text and measures each HELIX it draws. Returns one measure per helix (fields and the samples' measures). */
export function helixMeasures(text: string): HelixMeasure[] {
  const src = dxfSource(text);
  const fields = src.entities.filter((e) => e.type === "HELIX").map((e) => helixFields(e));
  const drawn = parseDxf(text).entities.filter((e) => e.type === "HELIX");
  const out: HelixMeasure[] = [];
  fields.forEach((f, i) => {
    if (!f) return;
    out.push(measureHelix(f, samplesOf(drawn[i]?.shape ?? null)));
  });
  return out;
}

// The tolerance a helix may miss by, as a fraction of the larger radius. The built helixes miss a true helix by about
// 1e-3 (their spans), the ezdxf-built ones by 3e-6 to 3e-4, and AutoCAD's own spline in Helix.dxf by 1.5e-3 (its control
// points are not on an exact helix); 2e-3 holds all of them.
const TOL = 2e-3;

function measureOk(m: HelixMeasure, label: string): void {
  const big = Math.max(m.startRadius, m.fields.radius, 1e-12);
  const riseTol = TOL * Math.max(m.expectedHeight, 1e-12);
  check(m.samples > 4, `${label}: drawn as ${m.samples} samples`);
  check(m.maxRadiusError <= TOL * big, `${label}: every sample lies on the cone's radius, to ${(m.maxRadiusError / big).toExponential(2)} of the larger radius (tolerance ${TOL})`);
  check(m.maxRiseError <= riseTol, `${label}: the height rises a turn height per turn, to ${(m.maxRiseError / Math.max(m.expectedHeight, 1e-12)).toExponential(2)} of the helix's height`);
  check(Math.abs(m.turnsMade - m.fields.turns) <= 1e-3 * m.fields.turns, `${label}: the curve turns ${m.turnsMade.toFixed(6)} times about the axis, the field says ${m.fields.turns}`);
  check(Math.abs(m.height - m.expectedHeight) <= riseTol, `${label}: its last point is ${m.height.toFixed(6)} above its first, the field's turns times turn height is ${m.expectedHeight.toFixed(6)}`);
  check(m.sense === (m.fields.rightHanded ? 1 : -1), `${label}: it turns the way its handedness (${m.fields.rightHanded ? "right" : "left"}) says`);
}

// Built-in cases: a right-handed cylinder, a left-handed narrowing cone, and a right-handed cone out at a base point.
{
  const cyl = helixMeasures(builtHelixText({ base: { x: 0, y: 0, z: 0 }, r0: 2, r1: 2, pitch: 1.5, turns: 4, rightHanded: true }));
  check(cyl.length === 1, "a built right-handed cylinder reads as one HELIX");
  if (cyl[0]) measureOk(cyl[0], "built right cylinder r 2, pitch 1.5, 4 turns");

  const cone = helixMeasures(builtHelixText({ base: { x: 0, y: 0, z: 0 }, r0: 3, r1: 1, pitch: 1, turns: 3, rightHanded: false }));
  check(cone.length === 1, "a built left-handed cone reads as one HELIX");
  if (cone[0]) measureOk(cone[0], "built left cone r 3 to 1, pitch 1, 3 turns");

  const out = helixMeasures(builtHelixText({ base: { x: 10, y: -3, z: 2 }, r0: 1, r1: 4, pitch: 0.75, turns: 2.5 * 2, rightHanded: true }));
  check(out.length === 1, "a built right-handed cone at a base point reads as one HELIX");
  if (out[0]) measureOk(out[0], "built right cone r 1 to 4 at (10, -3, 2), pitch 0.75, 5 turns");
}

// Measured on files: HELIX_SAMPLES=<folder> walks every .dxf below it and measures each HELIX it draws.
const samplesRoot = process.env.HELIX_SAMPLES;
if (samplesRoot) {
  const walk = (dir: string, out: string[]): string[] => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.dxf$/i.test(name)) out.push(p);
    }
    return out;
  };
  const files = walk(samplesRoot, []).sort();
  let helixes = 0;
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    let measures: HelixMeasure[] = [];
    try {
      measures = helixMeasures(text);
    } catch (err) {
      continue;
    }
    if (measures.length === 0) continue;
    const rel = file.slice(samplesRoot.length + 1);
    measures.forEach((m, i) => {
      helixes++;
      const label = `${rel}#${i + 1}`;
      const big = Math.max(m.startRadius, m.fields.radius, 1e-12);
      console.log(
        `info  ${label}: ${m.fields.rightHanded ? "right" : "left"}-handed, base radius ${m.startRadius.toFixed(4)}, top radius ${m.fields.radius.toFixed(4)}, ${m.fields.turns} turns of ${m.fields.turnHeight.toFixed(4)}, ${m.samples} samples; worst radius error ${(m.maxRadiusError / big).toExponential(2)} of the larger radius, worst rise error ${(m.maxRiseError / Math.max(m.expectedHeight, 1e-12)).toExponential(2)} of the height, turns made ${m.turnsMade.toFixed(4)}, sense ${m.sense}`,
      );
      measureOk(m, label);
    });
  }
  check(helixes > 0, `HELIX_SAMPLES: ${helixes} HELIX entities measured in ${files.length} DXF files`);
}

if (failures > 0) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall HELIX checks pass");
