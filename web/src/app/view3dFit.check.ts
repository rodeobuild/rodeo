import { clipPlanes, sceneRadius } from "./view3dFit.ts";

let bad = 0;
const ok = (c: boolean, m: string) => { if (!c) { bad++; console.log("FAIL", m); } };

// a 100 mm gear (diagonal ~ 100) frames at its own size, not a 500 mm floor
ok(sceneRadius(100) === 50, "gear radius is 50");
ok(sceneRadius(4) === 2, "a 4 mm part has radius 2");
ok(sceneRadius(0) === 1, "a point still has a radius");
ok(sceneRadius(10000) === 5000, "a large model is unchanged");
// clip planes follow the size, and keep the same depth ratio at every scale
for (const r of [2, 50, 5000, 500000]) {
  const c = clipPlanes(r);
  ok(Math.abs(c.far / c.near - 30000) < 1e-6, `ratio at ${r}`);
  ok(c.near < r, `near inside radius at ${r}`);
}
ok(clipPlanes(5000).near === 5000 / 300, "large model near plane as before");
if (bad) process.exit(1);
console.log("view3dFit ok");
