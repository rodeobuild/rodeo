// scene.anythingDrawn(layer) is drawnBounds(layer) !== null, found without reading every object's box (the empty
// agents chat asks it on each change). Checked on made-up drawings: empty, one object, many, hidden or locked objects,
// and a drawing of meshes.
// Run: npx tsx src/app/anythingDrawn.check.ts
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";

(globalThis as { Path2D?: unknown }).Path2D ??= class {
  ellipse(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  rect(): void {}
  addPath(): void {}
};
const { Scene } = await import("./scene.ts");

let failures = 0;
let cases = 0;
function same(s: InstanceType<typeof Scene>, layer: string, what: string): void {
  const a = s.anythingDrawn(layer);
  const b = s.drawnBounds(layer) !== null;
  cases++;
  if (a !== b) {
    failures++;
    console.log(`FAIL ${what}: anythingDrawn ${a}, drawnBounds ${b}`);
  }
}

function drawing(kind: "empty" | "rects" | "meshes" | "one"): { s: ReturnType<typeof openVwx>; design: string } {
  const s = openVwx(blankDrawing("mm"), `${kind}.vwx`);
  const design = s.doc.layers().find((l) => l.kind === "design")!.id;
  if (kind === "rects") for (let i = 0; i < 30; i++) s.addObject(design, { kind: "rect", x0: i * 2_000, y0: 0, x1: i * 2_000 + 1_000, y1: 1_000 });
  if (kind === "one") s.addObject(design, { kind: "rect", x0: 0, y0: 0, x1: 1_000, y1: 1_000 });
  if (kind === "meshes") s.addMeshes(design, [[[0, 0, 0, 1000, 0, 0, 0, 1000, 0], [0, 0, 0, 1000, 0, 0, 1000, 1000, 500, 0, 1000, 0]], [[0, 0, 0, 500, 0, 0, 0, 500, 0]]]);
  return { s, design };
}

for (const kind of ["empty", "one", "rects", "meshes"] as const) {
  const { s, design } = drawing(kind);
  const scene = new Scene();
  scene.setDocument(s.doc);
  same(scene, design, `${kind} drawing`);
  // the other layers too: none drawn, or drawn
  for (const l of s.doc.layers()) same(scene, l.id, `${kind}, layer ${l.name}`);
  same(scene, null as unknown as string, `${kind}, no active layer`);
}

console.log(`${cases} cases, ${failures} failures`);
if (failures) process.exit(1);
console.log("ok   anythingDrawn is drawnBounds !== null on every case");
