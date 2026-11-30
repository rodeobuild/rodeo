// Checks the Light tool's default height. Run from web/: npx tsx src/app/lightHeight.check.ts

import assert from "node:assert/strict";
import { CEILING, defaultLightElevation, layerTop } from "./lightHeight.ts";

const tri = (...z: number[]): Float32Array => new Float32Array(z.flatMap((v) => [0, 0, v]));

assert.equal(defaultLightElevation(null), CEILING, "an empty layer: a ceiling's height");
assert.equal(defaultLightElevation(0), CEILING);
assert.equal(defaultLightElevation(200), CEILING, "a low slab: the ceiling's height still");
assert.equal(defaultLightElevation(2700), 3200, "a 2700 mm solid: above it");
assert.equal(defaultLightElevation(2601), 3200, "rounded up to 100");
assert.ok(defaultLightElevation(9000) > 9000, "a tall model: above its top");

const meshes = [
  { layerId: "a", triangles: tri(0, 0, 2700) },
  { layerId: "b", triangles: tri(0, 0, 9000) },
  { layerId: "a", triangles: tri(100, 200, 300) },
];
assert.equal(layerTop(meshes, "a"), 2700, "only that layer's faces");
assert.equal(layerTop(meshes, "c"), null);
console.log("lightHeight: all checks passed");
