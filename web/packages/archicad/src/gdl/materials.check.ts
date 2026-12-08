// Checks DEFINE MATERIAL and DEFINE TEXTURE (interp.ts): a part's own materials keep their colour and
// transparency, a glass kind is see-through, a material painted with a texture whose mask uses its
// alpha is a cut-out, and the faces drawn after MATERIAL "name" carry the defined material's index.
//   npx tsx packages/archicad/src/gdl/materials.check.ts

import { parse, run } from "./commands.ts";
import { Model3, PartMaterials, Plan2, Space, defaultState } from "./runtime.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const src = `define texture "pic" "tree.png", 2, 3, 1, 0
define material "leaf" 20, 0,0,0, 0.5,0.5,0,0.1, 22, 0, 1,1,1, 0,0,0, 0, 0, 1, ind(texture, "pic"), ADDITIONAL_DATA x = 1
define material "red" 0, 1,0,0, 0.5,0.5,0,0.4, 0,0, 0,0,0, 0,0,0, 0
define material "glass" 4, 0.2,0.4,0.6
material "leaf"
block 1,1,1
material "red"
block 1,1,1
material "glass"
block 1,1,1`;
const space = new Space();
const model = new Model3(space);
const materials = new PartMaterials();
const warnings = new Map<string, number>();
run(parse(src), { script: "3d", vars: new Map(), globals: new Map(), space, model, plan: new Plan2(space), state: defaultState(), buffer: [], materials, warnings });
const [leaf, red, glass] = model.out.map((b) => materials.get(b.faces[0].material));
check(warnings.size === 0, `no warnings (${JSON.stringify([...warnings])})`);
check(!!leaf && leaf.textured && leaf.cutOut && Math.abs(leaf.transparency - 0.1) < 1e-9, "a material painted with an alpha-masked texture is a cut-out");
check(!!red && !red.textured && red.rgb.join() === "1,0,0" && Math.abs(red.transparency - 0.4) < 1e-9, "a general material keeps its colour and transparency");
check(!!glass && glass.rgb.join() === "0.2,0.4,0.6" && glass.transparency > 0.5, "a glass kind is see-through");
check(materials.get(5) === undefined, "an attribute index is not a defined material");

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
