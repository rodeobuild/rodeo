// sh3d.wasm's warm-up input (format's WasmSlot.warmWith, see "First calls" in format/src/wasm.ts): a made-up home that
// runs readSh3d's and sh3dCuts' usual code once (index.ts gives it to the slot), so a program that warms the module (the
// editor, while an import picker that takes .sh3d is open) finds it compiled. Its answers are dropped. Made up here, from
// no file.

import { zipFiles } from "@rodeo.build/codecs";

/** A box, as an OBJ model a piece and a window use. */
const BOX_OBJ = "v 0 0 0\nv 2 0 0\nv 2 1 0\nv 0 1 0\nv 0 0 4\nv 2 0 4\nv 2 1 4\nv 0 1 4\nf 1 2 3 4\nf 5 8 7 6\nf 1 5 6 2\nf 2 6 7 3\nf 3 7 8 4\nf 4 8 5 1\n";

/**
 * A small home's Home.xml: a level, a straight wall with a window cut in it, a sloping wall, an arc wall, a room with
 * its floor and ceiling, and a piece of furniture.
 */
const HOME_XML = `<?xml version='1.0'?>
<home version='5300' name='warm' wallHeight='250.0'>
<level id='l0' name='Ground' elevation='0' floorThickness='12' height='250'/>
<wall id='w1' level='l0' xStart='0' yStart='0' xEnd='600' yEnd='0' height='250' thickness='20'/>
<wall id='w2' level='l0' xStart='600' yStart='0' xEnd='600' yEnd='400' height='250' heightAtEnd='200' thickness='15'/>
<wall id='w3' level='l0' xStart='600' yStart='400' xEnd='0' yEnd='400' arcExtent='0.5' thickness='15' height='250'/>
<doorOrWindow name='Window' level='l0' model='box.obj' x='300' y='0' angle='0' width='90' depth='20' height='120' elevation='90' cutOutShape='M0,0 v1 h1 v-1 z'/>
<pieceOfFurniture name='Table' level='l0' model='box.obj' x='300' y='200' angle='0.5' width='120' depth='80' height='75'/>
<room name='Living' level='l0' floorColor='#FFC0C0C0'>
<point x='0' y='0'/>
<point x='600' y='0'/>
<point x='600' y='400'/>
<point x='0' y='400'/>
</room>
</home>
`;

/** The home's .sh3d bytes, deflated as Sweet Home 3D saves them. */
export function warmHome(): Uint8Array {
  const text = new TextEncoder();
  return zipFiles([
    ["Home.xml", text.encode(HOME_XML)],
    ["box.obj", text.encode(BOX_OBJ)],
  ]);
}
