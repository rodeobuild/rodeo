// Checks an Archicad project's cameras becoming the drawing's saved views (plnImport.ts), under Node.
//   npx tsx src/app/plnImport.check.ts

import type { SavedCamera, SavedViews } from "./panels/views.ts";
import { addArchicadCameras } from "./plnImport.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const added: [string, SavedCamera][] = [];
const views = { names: () => ["Kept", ...added.map(([n]) => n)], addCamera: (name: string, cam: SavedCamera) => void added.push([name, cam]) } as unknown as SavedViews;
const eye: [number, number, number] = [1000, 2000, 1550];
const n = addArchicadCameras(
  [
    { name: "Panorama-1", eye, target: [1000, 7000, 1550], viewCone: 90 },
    { name: "Panorama-1", eye, target: [6000, 2000, 1550], viewCone: 60 },
    { name: "Kept", eye, target: [6000, 2000, 1550], viewCone: 60 },
  ],
  views,
);
check(n === 3 && added.map(([name]) => name).join("|") === "Panorama-1|Panorama-1 (2)|Kept (2)", `each camera a saved view, repeated names numbered (${added.map(([name]) => name).join(", ")})`);
const [, first] = added[0];
// 90 degrees across a 3:2 view is 2·atan(1/1.5) ≈ 67.38 degrees up it
check(first.projection === "perspective" && Math.abs(first.fov - 67.38) < 0.01 && first.aspect === 1.5 && first.position[2] === 1550 && first.target[1] === 7000, `a perspective through its eye and target, its view cone across (fov ${first.fov.toFixed(2)})`);
check(addArchicadCameras([{ name: "x", eye, target: eye, viewCone: 60 }], null) === 0, "no saved views (no palette yet): nothing added");

console.log(failures === 0 ? "all passed" : `${failures} failed`);
if (failures) process.exitCode = 1;
