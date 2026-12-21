import { cameraNear, clipPlanes, sceneRadius } from "./view3dFit.ts";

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
// the near plane follows the camera's distance to what is drawn: the clip near while close, half the distance once further
const clip = clipPlanes(21000);
ok(cameraNear(clip, 0) === clip.near, "inside the box keeps the clip near");
ok(cameraNear(clip, 100) === clip.near, "a camera 100 mm off keeps the clip near");
ok(cameraNear(clip, 3000) === 1500, "3 m away: near is half the distance");
ok(cameraNear(clip, 60000) === 30000, "60 m away: near is half the distance");
ok(cameraNear(clip, 60000) < 60000, "near stays inside the distance");
ok(cameraNear(clip, 1e12) === clip.far / 2, "far away: near never passes half the far plane");
ok(cameraNear(clip, Number.NaN) === clip.near, "a bad distance keeps the clip near");
ok(cameraNear(clipPlanes(2), 40) === 20, "a small model's near follows the distance too");
if (bad) process.exit(1);
console.log("view3dFit ok");
