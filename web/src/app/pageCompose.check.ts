// Checks how a drawing laid out by page (Vectorworks 2010 and earlier) places its design layers, under
// Node. Run from web/:
//   npx tsx src/app/pageCompose.check.ts
// A layer of scale s sits on the paper at p / s, so with the active layer's scale a every other design
// layer is drawn at a / s. The active layer and layers at its scale are as they always were; other
// layers are display-only (not picked, not snapped to), and their bounds count scaled for Fit. A
// modern drawing (not 2010) keeps every factor at 1. Nothing is drawn.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { BBox, VwxDocument } from "@rodeo.build/vwx";
import { composesByPage, pageFactor, scaledBox } from "./pageCompose.ts";

(globalThis as { Path2D?: unknown }).Path2D ??= class {
  ellipse(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  rect(): void {}
  addPath(): void {}
};
const { Scene } = await import("./scene.ts");
const { store } = await import("./state.ts");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const fmt = (b: BBox | null): string => (b ? `(${[b.x0, b.y0, b.x1, b.y1].join(", ")})` : "null");
const same = (a: BBox | null, b: BBox | null): boolean =>
  !!a && !!b && Math.abs(a.x0 - b.x0) < 1e-6 && Math.abs(a.y0 - b.y0) < 1e-6 && Math.abs(a.x1 - b.x1) < 1e-6 && Math.abs(a.y1 - b.y1) < 1e-6;

// ---- the pure parts ---------------------------------------------------------------------------

check(pageFactor(200, 1000) === 0.2, "a 1:1000 layer beside a 1:200 reference is drawn at 0.2");
check(pageFactor(1000, 200) === 5, "a 1:200 layer beside a 1:1000 reference is drawn at 5");
check(pageFactor(50, 50) === 1, "a layer at the reference's scale is drawn at 1");
check(pageFactor(0, 50) === 1 && pageFactor(50, 0) === 1 && pageFactor(NaN, 50) === 1, "a missing or non-positive scale gives 1");
check(composesByPage(null) === false && composesByPage(undefined) === false, "no drawing composes by page");
check(composesByPage({ info: { converted: "2010" } } as unknown as VwxDocument), "a converted 2010 drawing composes by page");
check(composesByPage({ info: { converted: "2008" } } as unknown as VwxDocument), "a converted 2008 drawing composes by page");
check(!composesByPage({ info: { converted: "2013" } } as unknown as VwxDocument), "a converted 2013 drawing does not (for now)");
check(!composesByPage({ info: { converted: null } } as unknown as VwxDocument), "a modern drawing does not");
const sb = scaledBox({ x0: -100, y0: 40, x1: 200, y1: 80 }, 0.5);
check(same(sb, { x0: -50, y0: 20, x1: 100, y1: 40 }), `scaledBox scales about the origin: ${fmt(sb)}`);

// ---- a drawing with two design layers, at 1:50 (active) and 1:200 ----------------------------

function drawing(converted: "2010" | null): { doc: VwxDocument; scene: InstanceType<typeof Scene>; a: string; b: string; c: string } {
  const s = openVwx(blankDrawing("mm"), "pagecompose.vwx");
  const a = s.doc.layers().find((l) => l.kind === "design")!.id;
  s.setLayerScale(a, 50);
  s.addObject(a, { kind: "rect", x0: 0, y0: 0, x1: 30_000, y1: 20_000 });
  const b = s.createLayer("Second", "design", 200);
  s.addObject(b, { kind: "rect", x0: 20_000, y0: -10_000, x1: 60_000, y1: 30_000 });
  // a third layer at the first one's scale: drawn as it is, so it is picked as the first is
  const c = s.createLayer("Third", "design", 50);
  s.addObject(c, { kind: "rect", x0: 100_000, y0: 0, x1: 110_000, y1: 10_000 });
  const doc = s.doc;
  // the converted state is read from the document's info, as the file's header gives it
  Object.defineProperty(doc, "info", { value: { ...doc.info, converted }, configurable: true });
  const scene = new Scene();
  scene.setDocument(doc);
  return { doc, scene, a, b, c };
}

const page = drawing("2010");
const modern = drawing(null);
const layer = (d: { doc: VwxDocument }, id: string) => d.doc.layers().find((l) => l.id === id)!;

check(page.scene.pageFactor(layer(page, page.b), page.a) === 0.25, "2010: the 1:200 layer beside a 1:50 reference has factor 0.25");
check(page.scene.pageFactor(layer(page, page.c), page.a) === 1, "2010: a layer at the reference's scale has factor 1");
check(modern.scene.pageFactor(layer(modern, modern.b), modern.a) === 1, "modern: every factor is 1");

const bA = page.scene.layerBounds(page.a)!;
const bB = page.scene.layerBounds(page.b)!;
const bC = page.scene.layerBounds(page.c)!;
const union = (...boxes: BBox[]): BBox => boxes.reduce((u, b) => ({ x0: Math.min(u.x0, b.x0), y0: Math.min(u.y0, b.y0), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) }));
const pageAll = page.scene.drawnBounds(page.a)!;
check(same(pageAll, union(bA, scaledBox(bB, 0.25), bC)), `2010: drawnBounds is the composed union ${fmt(pageAll)}`);
const modAll = modern.scene.drawnBounds(modern.a)!;
check(same(modAll, union(modern.scene.layerBounds(modern.a)!, modern.scene.layerBounds(modern.b)!, modern.scene.layerBounds(modern.c)!)), `modern: drawnBounds is the plain union ${fmt(modAll)}`);

// the layer options: the other layers are picked and snapped to only when they are at the active scale
store.layerMode = "modify-others";
check(JSON.stringify(page.scene.pickableLayers(page.a)) === JSON.stringify([page.a, page.c]), "2010, 1:50 active: the 1:200 layer is not picked; the 1:50 one is");
check(page.scene.snappableLayers(page.a).map((l) => l.id).join() === [page.a, page.c].join(), "2010, 1:50 active: snapping ignores the 1:200 layer");
check(modern.scene.pickableLayers(modern.a).includes(modern.b), "modern: the 1:200 layer is still picked");
// the reference moves: with the 1:200 layer active, the 1:50 layers are at factor 4, so only the 1:200 one is picked
store.activeLayerId = page.b;
check(JSON.stringify(page.scene.pickableLayers(page.b)) === JSON.stringify([page.b]), "2010, 1:200 active: nothing else is picked (the 1:50 layers are at factor 4)");
store.activeLayerId = page.a;
store.layerMode = "active-only";
check(JSON.stringify(page.scene.pickableLayers(page.a)) === JSON.stringify([page.a]), "active-only: just the active layer");

console.log(failures === 0 ? "all pass" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
