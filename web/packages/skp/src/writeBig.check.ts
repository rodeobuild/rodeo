// Checks that a drawing with one very large piece of triangles exports as SketchUp. Run from web/:
//   npx tsx packages/skp/src/writeBig.check.ts
// A 600-corner profile swept a whole turn in 256 steps makes one piece of 307,200 triangles that the
// drawing knows only as triangles, which write.ts joins into 153,600 faces. Joining them and pushing the
// faces into the list with a spread overflowed the call stack ("Maximum call stack size exceeded") at
// about 120,000 faces, as the SketchUp export reported. The piece is written and read back by Rodeo's
// own SketchUp reader, and the faces' area is the 3D view's triangles' area to within 1e-4. Each version
// written runs (SKP_VERSION picks one; SKP_VERSION=2025 runs one).

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import { facesOf, type FlatFaces } from "@rodeo.build/format";
import { parseSkp } from "./read.ts";
import { exportSkp, SKP_DEFAULT, SKP_VERSIONS, type SkpVersion } from "./write.ts";

const versions = process.env.SKP_VERSION ? [process.env.SKP_VERSION as SkpVersion] : [SKP_DEFAULT, "2025" as SkpVersion];
for (const v of versions) if (!SKP_VERSIONS.includes(v)) throw new Error(`SKP_VERSION ${v} isn't one of ${SKP_VERSIONS.join(", ")}`);

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const IN = 25.4;

/** a face's area in mm² from its flat corners (in inches, as the reader gives them): Newell's normal */
function areaMm2(f: readonly number[]): number {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < f.length; i += 3) {
    const j = (i + 3) % f.length;
    x += (f[i + 1] - f[j + 1]) * (f[i + 2] + f[j + 2]);
    y += (f[i + 2] - f[j + 2]) * (f[i] + f[j]);
    z += (f[i] - f[j]) * (f[i + 1] + f[j + 1]);
  }
  return (Math.hypot(x, y, z) / 2) * IN * IN;
}

// a 600-corner circle of radius 500 mm, its centre 5 m off the axis, swept a whole turn at one degree a step
const CORNERS = 600;
const ring = Array.from({ length: CORNERS }, (_, i) => {
  const a = (2 * Math.PI * i) / CORNERS;
  return { x: 5000 + 500 * Math.cos(a), y: 500 * Math.sin(a) };
});

for (const version of versions) {
  const s = openVwx(blankDrawing("mm"), "writeBig.vwx");
  const layer = s.doc.layers()[0].id;
  const none = s.doc.classes().find((c) => c.name === "None")!.index;
  const [swept] = s.sweepObjects([s.addObject(layer, { kind: "polygon", points: ring, closed: true }, none)], 360, 1);
  check(!!swept, `${version}: the profile swept a turn`);

  const shown = s.doc.model3d();
  let shownMm2 = 0;
  let triangles = 0;
  for (const m of shown) {
    for (let i = 0; i + 8 < m.triangles.length; i += 9) {
      triangles++;
      shownMm2 += areaMm2([...m.triangles.subarray(i, i + 9)].map((v) => v / IN));
    }
  }
  check(triangles >= 300000, `${version}: one piece of ${triangles} triangles, past what the old join spread overflowed on`);

  const layers = new Set([layer]);
  const out = exportSkp(s.doc, layers, [], version);
  check(out.bytes.length > 0 && out.faces >= 150000, `${version}: written, ${out.faces} faces, ${(out.bytes.length / 1e6).toFixed(1)} MB`);

  // read back: every face of every group, placed by the reader's tree (its symbols and groups' faces are all in the object's group)
  const file = parseSkp(out.bytes);
  check(!!file.tree, `${version}: read back by Rodeo's SketchUp reader`);
  let written = 0;
  let faces = 0;
  const walk = (n: { parts: FlatFaces[]; groups: unknown[] }): void => {
    for (const p of n.parts) for (const f of facesOf(p)) {
      faces++;
      written += areaMm2(f);
    }
    for (const g of n.groups as { parts: FlatFaces[]; groups: unknown[] }[]) walk(g);
  };
  walk(file.tree!.top as never);
  check(faces === out.faces, `${version}: the read-back faces are the faces written (${faces} of ${out.faces})`);
  const rel = Math.abs(written - shownMm2) / shownMm2;
  check(rel < 1e-4, `${version}: the faces cover the 3D view's triangle area (${written.toFixed(0)} and ${shownMm2.toFixed(0)} mm², off by ${(rel * 1e6).toFixed(2)} ppm)`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
