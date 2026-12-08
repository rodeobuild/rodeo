// Checks that a blank drawing makes its first light, camera and Heliodon from built-in records, and
// that they read back and survive a save and reopen. Run from web/: npx tsx packages/vwx/src/builtinViewObjects.check.ts

import { blankDrawing } from "./blank.ts";
import { openVwx } from "./index.ts";

let failures = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
};

const s = openVwx(blankDrawing("mm"), "views.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!.id;

check(s.canAdd("light"), "a blank drawing can add a light");
check(s.doc.lights3d().length === 0 && s.doc.cameras().length === 0, "and has none yet");
const lightId = s.addObject(layer, { kind: "light", at: { x: 100, y: 200 }, z: 2400, light: "spot", direction: [0, 0, -1] });
let l = s.doc.lights3d().find((x) => x.id === lightId);
check(!!l && l.kind === "spot" && l.on && l.position[0] === 100 && l.position[1] === 200 && l.position[2] === 2400, "the light reads back as a spot at its place");
check(!!l && l.brightness === 1 && l.color === "#fffaf5" && l.spread > l.beam, "with a colour, brightness and a cone");
const directional = s.addObject(layer, { kind: "light", at: { x: 0, y: 0 }, z: 3000, light: "directional", direction: [1, 0, -1] });
l = s.doc.lights3d().find((x) => x.id === directional);
check(!!l && l.kind === "directional" && Math.abs(l.direction[0] - Math.SQRT1_2) < 1e-9, "a directional one shines as aimed");

check(s.canAddCamera(), "a blank drawing can add a camera");
const cam = s.addCamera(layer, [0, 0, 1600], [5000, 0, 1600]);
const cams = s.doc.cameras();
check(cams.length === 1 && cams[0].id === cam && cams[0].name === "Camera 1", "the camera reads back, named Camera 1");
check(cams[0].eye[0] === 0 && cams[0].target[0] === 5000 && cams[0].eye[2] === 1600 && cams[0].viewAngle === 60 && cams[0].perspective, "with its eye, look-to point and lens");
const cam2 = s.addCamera(layer, [0, 0, 1600], [0, 5000, 1600]);
check(s.doc.cameras().length === 2 && s.doc.cameras().some((c) => c.id === cam2 && c.name === "Camera 2"), "a second is Camera 2 (copied from the first)");

const h = s.makeHeliodon(layer, { x: 0, y: 0 });
const sun = s.doc.heliodon(h);
check(!!sun && sun.month === 6 && sun.day === 21 && Math.abs(sun.altitude - 61.96) < 0.5, "the Heliodon reads back with a midsummer noon sun");
check(s.heliodonTemplate() === h, "and is one the Heliodon tool can copy");
s.setHeliodonSun(h, { latitude: 40, month: 12, day: 21, hour: 9 });
check(s.doc.heliodon(h)!.month === 12, "its sun can be set");

const again = openVwx(s.doc.toBytes(), "again.vwx");
check(again.doc.cameras().length === 2 && !!again.doc.heliodon(h) && again.doc.lights3d().length >= 2, "all of it reopens");
if (failures) process.exit(1);
console.log("builtinViewObjects ok");
