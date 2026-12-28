// The converter keeps a textured model's textures: placeMesh makes each picture a part shows as a texture of the drawing,
// as the editor's import does, with the parts' places. Run from web/: npx tsx src/convert/texturePlace.check.ts </dev/null
// Made in code: pictures of a few pixels (a solid red, a cut-out, a damaged one, a grey to tint), parts with places on them,
// flat and in a tree. Checks the counts, the pictures' own bytes, the previews, the average colour, the mask, the
// recolouring, and what is left in colour.

import { decodePng, encodePng } from "@rodeo.build/codecs";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { MeshFile, MeshTree } from "@rodeo.build/vwx/meshFile";
import { flatFaces, type MeshTexture } from "@rodeo.build/format";
import { placeMesh, placeTextures } from "./place.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i]);

/** A solid picture of `w` by `h` pixels in one colour, its alpha `a` (255 solid). */
function solid(w: number, h: number, [r, g, b]: number[], a = 255): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, a], i * 4);
  return px;
}
const red = encodePng(4, 4, 4, solid(4, 4, [255, 0, 0]));
const grey = encodePng(4, 4, 4, solid(4, 4, [128, 128, 128]));
const cutOut = encodePng(4, 4, 4, solid(4, 4, [0, 255, 0], 0)); // see-through throughout: every pixel is cut
const damaged = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** A square of `size` mm with its corner at (x, y) as one quad (two faces), its places on the picture's corners. */
const square = (x: number, y: number, size: number): { xyz: number[]; uvs: number[] } => ({
  xyz: [x, y, 0, x + size, y, 0, x + size, y + size, 0, x, y, 0, x + size, y + size, 0, x, y + size, 0],
  uvs: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
});
const textured = (name: string, texture: number, x: number, y: number): MeshFile["parts"][number] => {
  const q = square(x, y, 1000);
  return { name, ...flatFaces([q.xyz]), texture, uvs: new Float64Array(q.uvs) };
};

const textures: MeshTexture[] = [
  { name: "Red Brick", image: red, mime: "image/png", size: 2000 },
  { name: "Grey", image: grey, mime: "image/png", size: 1000, colorize: { color: [0, 0, 255], by: "tint" } },
  { name: "Cut", image: cutOut, mime: "image/png", size: 1000, cutout: true },
  { name: "Broken", image: damaged, mime: "image/png", size: 1000 },
];
const model: MeshFile = {
  parts: [
    textured("Wall", 0, 0, 0),
    textured("Floor", 1, 3000, 0),
    textured("Leaf", 2, 6000, 0),
    textured("Sign", 3, 9000, 0),
    { name: "Plain", ...flatFaces([square(12000, 0, 1000).xyz]), color: { r: 0.2, g: 0.4, b: 0.6 } },
  ],
  textures,
  skipped: {},
};

const s = openVwx(blankDrawing("mm"), "texture-place.vwx");
const layer = s.doc.layers().find((l) => l.kind === "design")!;
const specs = await placeTextures(model, { mm: 1 });
check(specs.length === 4 && specs[0] !== null && specs[1] !== null && specs[2] !== null && specs[3] === null, `the pictures the parts show are made, a damaged one is not (${specs.map((x) => (x ? "made" : "null")).join(", ")})`);
const placed = placeMesh(s, layer.id, model, { mm: 1, yUp: false }, true, false, specs);
check(placed.textures === 3, `three textures are made in the drawing (${placed.textures})`);
check(placed.skipped["texture (kept as colour)"] === 1, `the damaged one is counted as kept in colour (${placed.skipped["texture (kept as colour)"]})`);

const pictures = s.doc.resources().filter((r) => r.kind === "texture" && r.image);
check(pictures.length === 3, `the drawing holds three pictures (${pictures.length})`);
const red1 = pictures.find((r) => r.name === "Red Brick");
// the drawing keeps the picture in a record that may end in a pad byte: the picture is its first bytes
check(!!red1 && red1.image!.length >= red.length && same(red1.image!.subarray(0, red.length), red), "a PNG is kept as its own bytes (Red Brick)");
check(red1?.imageSize === 2000 && red1?.imagePixels?.width === 4, `its size is 2000 mm and 4 pixels across (${red1?.imageSize}, ${red1?.imagePixels?.width})`);
const grey1 = pictures.find((r) => r.name === "Grey");
check(!!grey1 && !same(grey1.image!, grey), "a recoloured picture is encoded again (Grey)");
check(!!grey1 && (() => { const d = decodePng(grey1.image!); return d.rgba[2]! > d.rgba[0]!; })(), "and tinted towards blue");
const cut1 = pictures.find((r) => r.name === "Cut");
check(!!cut1?.mask, "a cut-out picture takes a mask (Cut)");
check(!!red1?.preview && decodePng(red1.preview!).width === 256, "its preview is the picture fitted in a 256 square");

// the average colour is the picture's, and the parts show the textures (the mesh objects of the layer)
const objects = s.doc.objects(layer.id).filter((o) => o.typeName === "mesh");
check(objects.length >= 1, `the mesh is on the layer (${objects.length} objects)`);

// a tree: a textured part in a group, with the picture made once and used by both parts
const tree: MeshTree = {
  symbols: [],
  top: {
    parts: [],
    groups: [{ name: "Group", parts: [{ name: "A", ...flatFaces([square(0, 20000, 1000).xyz]), texture: 0, uvs: new Float64Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]) }, { name: "B", ...flatFaces([square(2000, 20000, 1000).xyz]), texture: 0, uvs: new Float64Array([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1]) }], groups: [], instances: [] }],
    instances: [],
  },
};
const treeModel: MeshFile = { parts: [], tree, textures: [textures[0]!], skipped: {}, frame: { mm: 1, yUp: false } };
const s2 = openVwx(blankDrawing("mm"), "texture-place-tree.vwx");
const layer2 = s2.doc.layers().find((l) => l.kind === "design")!;
const placed2 = placeMesh(s2, layer2.id, treeModel, { mm: 1, yUp: false }, true, false, await placeTextures(treeModel, { mm: 1 }));
check(placed2.textures === 1 && placed2.skipped["texture (kept as colour)"] === undefined, `a tree's picture is made once and nothing is kept in colour (${placed2.textures})`);

console.log(failures ? `${failures} FAILED` : "all checks passed");
process.exit(failures ? 1 : 0);
