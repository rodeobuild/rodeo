// Checks that what a drawing keeps by position goes with its objects when the whole drawing moves (Center Drawing on
// Internal Origin): its place on the map and on the Earth, through undo, redo and an edit made after an undo.
// Run from web/: npx tsx src/app/drawingMoved.check.ts </dev/null

import assert from "node:assert/strict";
import type { Georef } from "@rodeo.build/site/geoShapes";

const kept = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };

const { openVwx } = await import("@rodeo.build/vwx");
const { blankDrawing } = await import("@rodeo.build/vwx/blank");
const { shapeBBox } = await import("@rodeo.build/geom/appShapes");
const { drawingToGeo } = await import("@rodeo.build/site/geoShapes");
const { store } = await import("./state.ts");
const { drawingMoved, georefMoved, onDrawingMoved } = await import("./drawingMoved.ts");
const { mapOrigin, setMapOrigin } = await import("./mapOrigin.ts");

// as georef.ts keeps it (that brings the page with it)
let geo: Georef = { system: "local", lat: 0, lon: 0, north: 0 };
onDrawingMoved((dx, dy) => void (geo = georefMoved(geo, dx, dy)));

const s = openVwx(blankDrawing("mm"));
const layer = s.doc.layers()[0]!.id;
const [id] = s.addObjects(layer, [{ kind: "line", a: { x: 4000, y: 7000 }, b: { x: 6000, y: 9000 } }]);
store.session = s;
store.fileName = "site.vwx";
store.emit("session");

const corner = (): { x: number; y: number } => {
  const b = shapeBBox(s.doc.object(id!)!.shape!)!;
  return { x: b.x0, y: b.y0 };
};
/** where the line's corner is on the map, metres, and on the Earth */
const onMap = (): number[] => [mapOrigin()!.at[0] + corner().x / 1000, mapOrigin()!.at[1] + corner().y / 1000];
const onEarth = (): { lat: number; lon: number } => drawingToGeo(geo, corner());

for (const system of ["local", "utm", "pseudo-mercator"] as const) {
  setMapOrigin({ at: [500_123, 5_700_321], whole: true });
  geo = { system, lat: 51.45, lon: 7.01, north: 12 };
  const map = onMap();
  const earth = onEarth();
  let told = 0;
  onDrawingMoved(() => told++);
  const same = (what: string): void => {
    onMap().forEach((v, i) => assert.ok(Math.abs(v - map[i]!) < 1e-6, `${system}, ${what}: on the map at ${onMap()}, not ${map}`));
    const e = onEarth();
    // 1e-8 of a degree is a millimetre
    assert.ok(Math.abs(e.lat - earth.lat) < 1e-8 && Math.abs(e.lon - earth.lon) < 1e-8, `${system}, ${what}: on the Earth at ${e.lat}, ${e.lon}, not ${earth.lat}, ${earth.lon}`);
  };
  const move = (dx: number, dy: number): void => {
    s.moveDrawing(dx, dy);
    drawingMoved(s, dx, dy, () => store.session === s);
  };
  const at = corner();
  move(-250_000, 80_000);
  assert.equal(corner().x, at.x - 250_000);
  same("moved");
  assert.equal(mapOrigin()!.whole, true);
  s.undo();
  assert.equal(corner().x, at.x);
  same("undone");
  s.redo();
  same("redone");
  move(1000, 2000);
  s.undo();
  s.undo();
  same("both undone");
  s.redo();
  same("the first redone");
  s.undo();
  s.moveObjects([id!], 0, 0.5);
  told = 0;
  s.undo();
  s.redo();
  assert.equal(told, 0, "an edit after the undo: undoing it moves nothing");
  s.undo();
}
assert.ok(JSON.parse(kept.get("openvwx.mapOrigin.site.vwx")!).whole, "kept for the file");
console.log("all checks passed");
process.exit(0);
