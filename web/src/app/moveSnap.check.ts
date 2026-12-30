// A dragged object meets the others by its own points and sides, wherever it was picked up (moveSnap.ts, Snapper.snapMoved),
// with geom's module holding the snaps and without it. Run from web/: npx tsx src/app/moveSnap.check.ts
import { readFileSync } from "node:fs";
import type { ObjectInfo, Pt, Shape } from "@rodeo.build/vwx/types";
import { moduleInUse } from "@rodeo.build/geom/snapHeld";
import { wasm } from "@rodeo.build/geom/wasm";
import type { Scene } from "./scene.ts";
import { MAX_MOVED_EDGES, MAX_MOVED_POINTS, movedSnaps } from "./moveSnap.ts";
import { Snapper } from "./snap.ts";
import { store } from "./state.ts";
import { View } from "./view.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

const obj = (id: string, points: Pt[], closed = true): ObjectInfo =>
  ({ id, type: 5, typeName: "polygon", kind: "polygon", layerId: "L", parentId: null, classIndex: 0, className: "", attrs: null, shape: { kind: "polygon", points, closed, bbox: null } as unknown as Shape }) as unknown as ObjectInfo;
const box = (id: string, x: number, y: number, w: number, h: number): ObjectInfo => obj(id, [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
/** What the Snapper reads of a drawing with these objects on one layer. */
const sceneOf = (objects: ObjectInfo[]): Scene =>
  ({
    revision: 0,
    document: {},
    index: () => ({ objects }),
    snappableLayers: () => [{ id: "L" }],
    classes: () => [],
    isObjectSnappable: () => true,
    isObjectVisible: () => true,
    viewports: () => [],
    within: () => false,
    expand: (ids: Iterable<string>) => [...ids].flatMap((id) => objects.filter((o) => o.id === id).map((o) => ({ obj: o, top: id }))),
  }) as unknown as Scene;

const compiled = await WebAssembly.compile(readFileSync(new URL("../../packages/geom/geom.wasm", import.meta.url)));
store.activeLayerId = "L";
store.snapObjects = true;
store.snapGrid = false;
const r = store.snapSettings.radiusPx;
// one screen pixel a unit, so the snap radius is `r` units
const view = new View();
view.scale = 1;

for (const held of [false, true]) {
  await wasm.use(held ? compiled : null);
  check(moduleInUse() === held, held ? "geom's module is in use" : "geom's module is off");
  const how = held ? "in the module" : "in TypeScript";
  // a deck dragged beside another of its size, picked up by its middle
  const decks = new Snapper(sceneOf([box("a", 0, 0, 1000, 500), box("b", 3000, 40, 1000, 500)]));
  const ids = new Set(["b"]);
  const { own, picked } = decks.movedSnaps(ids, { x: 3480, y: 260 }, view);
  check(picked === null, `picked up by its middle, no point of its own is held (${how})`);
  const met = decks.snapMoved(own, { x: -2000 + r * 0.5, y: -40 - r * 0.4 }, view, ids);
  check(!!met && near(met.d.x, -2000) && near(met.d.y, -40) && met.kind === "end", `its corners meet the other's corners (${how})`);
  check(decks.snapMoved(own, { x: -1500, y: 300 }, view, ids) === null, `away from everything nothing holds it (${how})`);
  check(decks.snapMoved(own, { x: 0, y: 0 }, view, ids) === null, `it doesn't snap to where it was (${how})`);
  const corner = decks.movedSnaps(ids, { x: 3000 + r * 0.3, y: 40 + r * 0.3 }, view).picked;
  check(!!corner && corner.x === 3000 && corner.y === 40, `pressed near its corner it is held by the corner (${how})`);

  // sides flush: a short one along a long one's side, and a long one along a short one's
  const sides = new Snapper(sceneOf([box("long", 0, 0, 5000, 400), box("short", 9000, 0, 300, 300)]));
  const short = new Set(["short"]);
  const onto = sides.snapMoved(sides.movedSnaps(short, { x: 9150, y: 150 }, view).own, { x: -7777, y: 400 + r * 0.5 }, view, short);
  check(!!onto && near(onto.d.y, 400) && near(onto.d.x, -7777) && onto.kind === "nearest", `a short side sits on a long one and slides along it (${how})`);
  const long = new Set(["long"]);
  const under = sides.snapMoved(sides.movedSnaps(long, { x: 2000, y: 200 }, view).own, { x: 7003, y: -400 - r * 0.5 }, view, long);
  check(!!under && near(under.d.y, -400) && near(under.d.x, 7003), `a long side meets a short one's corners (${how})`);

  store.snapKinds = { ...store.snapKinds, end: false, mid: false, center: false, intersection: false, nearest: false };
  check(decks.snapMoved(own, { x: -2000 + 1, y: -40 }, view, ids) === null, `with the kinds off nothing snaps (${how})`);
  store.snapKinds = { ...store.snapKinds, end: true, mid: true, center: true, intersection: true, nearest: true };
  store.snapObjects = false;
  check(decks.snapMoved(own, { x: -2000 + 1, y: -40 }, view, ids) === null && decks.movedSnaps(ids, { x: 3000, y: 40 }, view).picked === null, `with object snapping off nothing snaps (${how})`);
  store.snapObjects = true;
}

// a big selection is tried by its outermost points only, and quickly
const many = Array.from({ length: 3000 }, (_, i) => box(`m${i}`, (i % 60) * 100, Math.floor(i / 60) * 100, 80, 80));
const big = movedSnaps(many);
const hasCorner = (x: number, y: number): boolean => big.points.some((p) => p.x === x && p.y === y);
check(big.points.length <= MAX_MOVED_POINTS && big.edges.length <= MAX_MOVED_EDGES, `3,000 boxes are tried by ${big.points.length} points and ${big.edges.length} sides`);
check(hasCorner(0, 0) && hasCorner(5980, 0) && hasCorner(5980, 4980) && hasCorner(0, 4980), "the outer corners are among them");
const crowd = new Snapper(sceneOf([...many, box("z", 9000, 0, 500, 500)]));
const z = new Set(["z"]);
const zOwn = crowd.movedSnaps(z, { x: 9250, y: 250 }, view).own;
crowd.snapMoved(zOwn, { x: -4000, y: 1000 }, view, z);
const t = performance.now();
for (let i = 0; i < 200; i++) crowd.snapMoved(zOwn, { x: -4000 - i * 7, y: 1000 + i * 3 }, view, z);
const ms = (performance.now() - t) / 200;
check(ms < 4, `a pointer move among 3,000 boxes takes ${ms.toFixed(2)} ms`);
if (failures) process.exit(1);
