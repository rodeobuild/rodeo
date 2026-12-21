// Checks the LAS writer under Node, by reading what it writes. Run from web/:
//   npx tsx packages/las/src/lasWrite.check.ts
// Made-up point clouds (Model3D objects with points, as Rodeo's point-cloud objects export) are written and read back
// with the package's own reader: every point's position to the millimetre, far from the origin too, its colour, intensity
// and class; a cloud with no colour next to one with (white), format 0 when none has colour; the header's counts and
// bounds; and the refusals (no points, a version it doesn't write). Then the round trip a survey makes: a LAS 530 km
// out read, moved near the origin and placed as point-cloud objects, saved and reopened as a drawing, and exported as
// LAS again must give back every point at its survey coordinates, with its colour, intensity and class.

import type { Model3D, ModelPoints } from "@rodeo.build/format";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { cloudNode, nearOrigin } from "@rodeo.build/vwx/meshFile";
import { cloudToMeshFile } from "@rodeo.build/vwx/pointcloud";
import { modelOf } from "@rodeo.build/vwx/scene3d";
import { parseLas } from "./read.ts";
import { exportLas } from "./write.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

let seed = 2026;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;

/** A model of one layer holding the clouds, each an object of its own. */
const modelOf2 = (clouds: ModelPoints[]): Model3D => ({
  layers: [{ id: "L", name: "Scan", elevation: 0, objects: clouds.map((points, i) => ({ id: `c${i}`, name: `Cloud ${i}`, className: "None", pieces: [], points })) }],
});

/** A made-up cloud of `n` points round `origin` (mm), its points on whole millimetres. */
function cloud(n: number, origin: [number, number, number], channels: { rgb?: boolean; intensity?: boolean; classes?: boolean }): ModelPoints {
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < xyz.length; i++) xyz[i] = Math.round((rand() - 0.5) * 200_000);
  return {
    origin,
    xyz,
    ...(channels.rgb ? { rgb: Uint8Array.from({ length: n * 3 }, () => Math.floor(rand() * 256)) } : {}),
    ...(channels.intensity ? { intensity: Uint16Array.from({ length: n }, () => Math.floor(rand() * 65536)) } : {}),
    ...(channels.classes ? { classification: Uint8Array.from({ length: n }, () => Math.floor(rand() * 19)) } : {}),
  };
}

// a coloured survey 530 km from the origin, with intensity and classes, and a plain cloud beside it
{
  const a = cloud(5000, [530_099_000, 180_098_000, 20_000], { rgb: true, intensity: true, classes: true });
  const b = cloud(1000, [530_000_000, 180_000_000, 0], {});
  const bytes = exportLas(modelOf2([a, b]));
  const back = parseLas(bytes);
  check(back.count === 6000 && back.version === "LAS 1.2", `6,000 points read back as LAS 1.2 (got ${back.count}, ${back.version})`);
  check(bytes[104] === 2 && bytes.length === 227 + 6000 * 26, "point format 2, 26 bytes a point, no records");
  let worst = 0;
  const all = [a, b];
  let k = 0;
  for (const c of all) {
    for (let i = 0; i < c.xyz.length; i++, k++) {
      const want = c.origin[i % 3] + c.xyz[i];
      worst = Math.max(worst, Math.abs(back.xyz[k] * back.mm - want));
    }
  }
  check(worst < 1e-6, `every position to the millimetre, 530 km out (worst ${worst} mm)`);
  check(back.rgb !== undefined && [...back.rgb.subarray(0, 300)].join() === [...a.rgb!.subarray(0, 300)].join(), "the coloured cloud's colours");
  check(back.rgb !== undefined && [...back.rgb.subarray(15000, 15006)].join() === "255,255,255,255,255,255", "the plain cloud's points white");
  check(back.intensity !== undefined && back.intensity[17] === a.intensity![17] && back.intensity[5001] === 0, "intensity kept, 0 where the cloud has none");
  check(back.classification !== undefined && back.classification[42] === a.classification![42] && back.classification[5500] === 1, "classes kept, 1 (unclassified) where the cloud has none");
  const [maxX, minX] = back.header.declaredBounds;
  let mx = -Infinity;
  let mn = Infinity;
  for (const c of all) for (let i = 0; i < c.xyz.length; i += 3) {
    mx = Math.max(mx, (c.origin[0] + c.xyz[i]) / 1000);
    mn = Math.min(mn, (c.origin[0] + c.xyz[i]) / 1000);
  }
  check(Math.abs(maxX - mx) < 1e-9 && Math.abs(minX - mn) < 1e-9, `the header's x bounds (${minX} to ${maxX} m)`);
  check(back.header.pointsByReturn[0] === 6000, "every point a first return");
}

// no colour anywhere: format 0
{
  const bytes = exportLas(modelOf2([cloud(10, [0, 0, 0], { intensity: true })]));
  const back = parseLas(bytes);
  check(bytes[104] === 0 && bytes.length === 227 + 10 * 20 && back.count === 10 && !back.rgb, "no colours: point format 0, 20 bytes a point");
}

// a survey's round trip: LAS → drawing (moved near the origin) → saved → reopened → LAS
{
  const survey = cloud(20_000, [530_099_000, 180_098_000, 20_000], { rgb: true, intensity: true, classes: true });
  const source = parseLas(exportLas(modelOf2([survey])));
  const file = nearOrigin(cloudToMeshFile(source));
  check(file.moved !== undefined && file.moved[0] > 500_000, `the survey is moved near the origin (by ${file.moved?.join(", ")} m)`);
  const session = openVwx(blankDrawing("mm"), "survey.vwx");
  const layer = session.doc.layers()[0]!;
  const mm = file.frame?.mm ?? 1;
  const made = session.addMeshModel(layer.id, { symbols: [], top: { clouds: file.tree!.top.clouds!.map((q) => cloudNode(q, mm, undefined, "survey.las", file.moved)) } }, undefined, { loose: true });
  const again = openVwx(session.doc.toBytes(), "survey.vwx");
  const placed = again.doc.pointClouds();
  check(made.cloudPoints === 20_000 && placed.reduce((a, c) => a + c.points.count, 0) === 20_000, `placed, saved and reopened: ${placed.length} clouds of ${made.cloudPoints.toLocaleString("en")} points`);
  check(placed.every((c) => c.points.moved?.[0] === file.moved![0] && c.points.moved?.[1] === file.moved![1]), "every reopened cloud keeps the survey's move");
  const back = parseLas(exportLas(modelOf(again.doc, new Set([layer.id]), false, true)));
  // the points come back a cloud a class, so in another order: compared as sorted rows
  const rows = (c: typeof back): string[] => {
    const out: string[] = [];
    for (let i = 0; i < c.count; i++) {
      const at = [0, 1, 2].map((k) => Math.round(c.xyz[3 * i + k]! * c.mm));
      out.push(`${at.join(",")}|${c.rgb ? [...c.rgb.subarray(3 * i, 3 * i + 3)].join(",") : ""}|${c.intensity?.[i] ?? ""}|${c.classification?.[i] ?? ""}`);
    }
    return out.sort();
  };
  const a = rows(source);
  const b = rows(back);
  const same = a.length === b.length && a.every((r, i) => r === b[i]);
  check(same, `exported again, every point at its survey coordinates (mm), colour, intensity and class (first: ${b[0]} against ${a[0]})`);
}

check(throwsWith(() => exportLas({ layers: [] }), "no point clouds"), "a model with no points is refused");
check(throwsWith(() => exportLas(modelOf2([cloud(1, [0, 0, 0], {})]), "1.4" as never), "doesn't write LAS 1.4"), "a version it doesn't write is refused");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all checks passed");
