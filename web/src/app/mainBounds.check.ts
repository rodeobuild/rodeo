// The first view leaves a few stray objects far off out (scene.mainBounds, app.ts fitOpening): a drawing from another
// program can keep a fill and its texts a kilometre from the building, and fitting them would show the building as a
// dot. Run: npx tsx src/app/mainBounds.check.ts
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";

// the scene builds a Path2D per shape, which Node lacks; bounds don't need one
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
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

/** A drawing of `near` 1 m squares on a 40 m grid and `far` ones a kilometre off; its scene's mainBounds. */
function boundsOf(near: number, far: number, farAt = -1_000_000) {
  const s = openVwx(blankDrawing("mm"), "stray.vwx");
  const design = s.doc.layers().find((l) => l.kind === "design")!;
  for (let i = 0; i < near; i++) {
    const x = (i % 20) * 2_000;
    const y = Math.floor(i / 20) * 2_000;
    s.addObject(design.id, { kind: "rect", x0: x, y0: y, x1: x + 1_000, y1: y + 1_000 });
  }
  for (let i = 0; i < far; i++) s.addObject(design.id, { kind: "rect", x0: farAt + i * 3_000, y0: farAt, x1: farAt + i * 3_000 + 1_000, y1: farAt + 1_000 });
  const scene = new Scene();
  scene.setDocument(s.doc);
  return { main: scene.mainBounds(design.id), all: scene.drawnBounds(design.id) };
}

{
  const { main, all } = boundsOf(400, 3);
  check(!!main && main.left === 3 && main.total === 403, `three squares a kilometre off are left out of 403 (${main?.left} of ${main?.total})`);
  check(!!main && main.box.x0 === 0 && main.box.y0 === 0 && main.box.x1 === 39_000 && main.box.y1 === 39_000, `the box is the grid's (${JSON.stringify(main?.box)})`);
  check(!!all && all.x0 === -1_000_000, "everything drawn still reaches them (Fit fits it all)");
}
{
  const { main } = boundsOf(400, 0);
  check(!!main && main.left === 0, "a drawing with nothing far off leaves nothing out");
}
{
  // two halves of a drawing far apart are both the drawing: neither is a few strays
  const { main } = boundsOf(200, 200);
  check(!!main && main.left === 0, `two clusters of 200 a kilometre apart: none left out (${main?.left})`);
}
{
  const { main } = boundsOf(3, 1);
  check(!!main && main.left === 0, "a drawing of four objects leaves none out (too few to tell strays)");
}
{
  // a damaged number in a file: the drawing shows without that object, and a view sent there still has a grid to draw
  const s = openVwx(blankDrawing("mm"), "damaged.vwx");
  const design = s.doc.layers().find((l) => l.kind === "design")!;
  s.addObject(design.id, { kind: "rect", x0: 0, y0: 0, x1: 1_000, y1: 1_000 });
  s.addObject(design.id, { kind: "line", a: { x: 0, y: 0 }, b: { x: 1e300, y: 5 } });
  const scene = new Scene();
  scene.setDocument(s.doc);
  const all = scene.drawnBounds(design.id);
  check(all?.x1 === 1_000 && all.y1 === 1_000, `a line to 1e300 is left out of what Fit shows (${JSON.stringify(all)})`);
  const { View } = await import("./view.ts");
  const v = new View();
  v.setSize(1400, 800);
  v.fit({ x0: 0, y0: 0, x1: 1e300, y1: 5 });
  const r = v.visibleRect();
  check(r.x0 + 1 > r.x0 && Math.abs(v.cx) <= 1e12, `the view stays where a millimetre is still a step (centre ${v.cx})`);
  v.fit({ x0: -4e9, y0: 0, x1: 4e9, y1: 1e9 });
  check(v.cx === 0 && v.cy === 5e8, "a drawing the size of a country is fitted as before");
}
{
  const s = openVwx(blankDrawing("mm"), "empty.vwx");
  const scene = new Scene();
  scene.setDocument(s.doc);
  check(scene.mainBounds(s.doc.layers().find((l) => l.kind === "design")!.id) === null, "an empty drawing has no main bounds");
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
