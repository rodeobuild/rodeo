// sh3d.wasm's warm-up input (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up home that
// runs readSh3d's and sh3dCuts' usual code once (index.ts gives it to the slot), so a program that warms the module (the
// editor, while an import picker that takes .sh3d is open) finds it compiled. Its answers are dropped. Made up here, from
// no file.

import { zipFiles } from "@rodeo.build/codecs";

/** A box, as an OBJ model a piece and a window use. */
const BOX_OBJ = "v 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n";

/** The same box with one material (its MTL below), for a piece whose material child gives a colour and a texture. */
const MAT_OBJ = `mtllib mat.mtl\nusemtl wood\n${BOX_OBJ}`;
const MAT_MTL = "newmtl wood\nKd 0.6 0.4 0.2\n";
/** A 1×1 PNG, the texture's picture. */
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

/**
 * A small home's Home.xml, one of each thing the reader handles: two levels, a straight wall with a window cut in it and
 * a baseboard, a sloping wall, an arc wall, a room on each level (floor and ceiling), a staircase whose cut-out opens
 * the upper floor, a piece of furniture, a group holding a light and a coloured, turned and mirrored piece, a piece
 * whose material child gives a colour, shininess and a texture, and the plan's own items (a dimension line, a label,
 * a polyline, a compass) that are counted and skipped.
 */
const HOME_XML = `<?xml version='1.0'?>
<home version='5300' name='warm' wallHeight='250.0'>
<level id='l0' name='Ground' elevation='0' floorThickness='12' height='250'/>
<level id='l1' name='Upper' elevation='250' floorThickness='12' height='250' elevationIndex='1'/>
<wall id='w1' level='l0' xStart='0' yStart='0' xEnd='600' yEnd='0' height='250' thickness='20'>
<baseboard attribute='leftSideBaseboard' thickness='1' height='10'/>
</wall>
<wall id='w2' level='l0' xStart='600' yStart='0' xEnd='600' yEnd='400' height='250' heightAtEnd='200' thickness='15'/>
<wall id='w3' level='l0' xStart='600' yStart='400' xEnd='0' yEnd='400' arcExtent='0.5' thickness='15' height='250'/>
<doorOrWindow name='Window' level='l0' model='box.obj' x='300' y='0' angle='0' width='90' depth='20' height='120' elevation='90' cutOutShape='M0,0 v1 h1 v-1 z'/>
<pieceOfFurniture name='Table' level='l0' model='box.obj' x='300' y='200' angle='0.5' width='120' depth='80' height='75'/>
<pieceOfFurniture name='Stairs' level='l0' model='box.obj' x='500' y='300' angle='0' width='80' depth='160' height='262' staircaseCutOutShape='M0,0 v1 h1 v-1 z'/>
<furnitureGroup name='Group' level='l0' x='150' y='150' angle='0' width='100' depth='60' height='200'>
<light name='Lamp' level='l0' model='box.obj' x='130' y='150' angle='0' width='30' depth='30' height='150' power='0.5'>
<lightSource x='0.5' y='0.5' z='1' color='#FFFFE0'/>
</light>
<pieceOfFurniture name='Chair' level='l0' model='box.obj' x='170' y='150' angle='1' width='40' depth='40' height='90' color='#FF336699' modelMirrored='true' modelRotation='1 0 0 0 0 1 0 -1 0'/>
</furnitureGroup>
<pieceOfFurniture name='Shelf' level='l0' model='1/mat.obj' x='100' y='350' angle='0' width='100' depth='30' height='180'>
<material name='wood' key='wood' color='#FF996633' shininess='0.25'>
<texture name='Oak' image='oak.png' width='50' height='50' angle='0.3' scale='2' xOffset='0.1' yOffset='0.2'/>
</material>
</pieceOfFurniture>
<room name='Living' level='l0' floorColor='#FFC0C0C0'>
<point x='0' y='0'/>
<point x='600' y='0'/>
<point x='600' y='400'/>
<point x='0' y='400'/>
</room>
<room name='Upstairs' level='l1' ceilingVisible='false'>
<point x='0' y='0'/>
<point x='600' y='0'/>
<point x='600' y='400'/>
<point x='0' y='400'/>
</room>
<dimensionLine level='l0' xStart='0' yStart='-50' xEnd='600' yEnd='-50' offset='20'/>
<label level='l0' text='Hall' x='100' y='100'/>
<polyline level='l0' thickness='2'>
<point x='0' y='0'/>
<point x='100' y='50'/>
</polyline>
<compass x='-100' y='50' diameter='100' northDirection='0'/>
</home>
`;

/** The home's .sh3d bytes, deflated as Sweet Home 3D saves them. */
export function warmHome(): Uint8Array {
  const text = new TextEncoder();
  return zipFiles([
    ["Home.xml", text.encode(HOME_XML)],
    ["box.obj", text.encode(BOX_OBJ)],
    ["1/mat.obj", text.encode(MAT_OBJ)],
    ["1/mat.mtl", text.encode(MAT_MTL)],
    ["oak.png", PNG],
  ]);
}
