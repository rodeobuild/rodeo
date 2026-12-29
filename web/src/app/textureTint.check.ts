// Checks where a texture without an image takes its colour from (textureTint.ts). Run from web/:
//   npx tsx src/app/textureTint.check.ts

import { colourFromPreview, tintOf } from "./textureTint.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const plastic = { kind: "Plastic" };
check(!colourFromPreview({ shaders: { color: { kind: "Plain", rgb: "#222222" }, reflectivity: plastic } }), "a plain dark plastic keeps its own #222222, not its shiny preview's grey");
check(!colourFromPreview({ shaders: { reflectivity: plastic, bump: { kind: "Noise" } } }), "a texture with shaders but none for its colour shows the object's colour");
check(colourFromPreview({ shaders: { color: { kind: "Bricks" } } }), "a brick pattern takes its preview's average");
check(colourFromPreview({ shaders: { color: { kind: "Plain" }, reflectivity: plastic } }), "a plain colour that doesn't read takes its preview's");
check(colourFromPreview({ shaders: {} }) && colourFromPreview({}), "a texture none of whose shaders read takes its preview's");
check(tintOf({ shaders: { color: { kind: "Image", rgb: "#402010", filtered: true } } }) === "#402010", "an image under a filter colour is tinted by it");
check(tintOf({ shaders: { color: { kind: "Image", rgb: "#402010" } } }) === null, "an image that keeps a filter colour it doesn't use is not tinted");

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
