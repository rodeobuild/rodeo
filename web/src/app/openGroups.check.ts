// Checks which of several files handed over at once open, and which go with another (openGroups.ts). Under Node.
// Run from web/: npx tsx src/app/openGroups.check.ts

// the names meshImport.ts gives these formats (it needs the page, so it isn't loaded here)
const FORMATS: readonly [string, RegExp][] = [["obj", /\.obj$/i], ["gltf", /\.(glb|gltf)$/i], ["ifc", /\.ifc$/i], ["3dm", /\.3dm$/i], ["skp", /\.skp$/i], ["wrl", /\.wrl$/i], ["3dtiles", /\.(b3dm|i3dm|pnts|cmpt)$/i], ["ndw", /\.ndw$/i]];
const meshFormat = (name: string): string | null => FORMATS.find(([, test]) => test.test(name))?.[0] ?? null;

const { openingsOf } = await import("./openGroups.ts");

let failed = 0;
const check = (names: string, want: string, what: string): void => {
  const got = openingsOf(names.split(" ").map((name) => ({ name })), meshFormat)
    .map((o) => o.file.name + (o.beside.length ? `(${o.beside.map((b) => b.name).join(" ")})` : ""))
    .join(" ");
  const ok = got === want;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${got}`}`);
  if (!ok) failed++;
};

check("a.pln", "a.pln", "one file opens");
check("a.pla b.pla c.rvt d.vwx", "a.pla b.pla c.rvt d.vwx", "each project opens");
check("a.skp b.3dm c.ifc", "a.skp b.3dm c.ifc", "each model opens");
check("brick.jpg house.mtl house.obj", "house.obj(brick.jpg house.mtl)", "an OBJ takes its materials and pictures, wherever it comes");
check("a.obj b.obj a.mtl b.mtl", "a.obj(a.mtl b.mtl) b.obj(a.mtl b.mtl)", "two OBJs open, each with the materials");
check("Room.GLTF Room.bin wood.png", "Room.GLTF(Room.bin wood.png)", "a glTF takes its buffer and pictures");
check("roads.shp roads.dbf roads.prj plots.shp plots.dbf", "roads.shp(roads.dbf roads.prj) plots.shp(plots.dbf)", "a shapefile takes the parts of its own name");
check("grid.dwg plan.dwg", "grid.dwg(plan.dwg) plan.dwg(grid.dwg)", "drawings open each, with the others as their references");
check("photo.jpg plan.dwg detail.pdf", "plan.dwg(photo.jpg detail.pdf) photo.jpg detail.pdf", "a drawing comes before the pictures and PDFs it may use");
check("a.jpg b.png", "a.jpg b.png", "pictures alone open each");
check("b.skp a.jpg", "b.skp a.jpg", "a picture beside a model that takes none opens too");
check("world.wrl tree.wrl bark.png", "world.wrl(tree.wrl bark.png) tree.wrl(world.wrl bark.png)", "a VRML world is another's part, and a model too");
check("tileset.json 0.b3dm 1.glb 2.b3dm", "tileset.json(0.b3dm 1.glb 2.b3dm)", "a tileset takes its tiles");
check("notes.json model.glb", "notes.json model.glb", "a JSON file takes nothing without tiles");
check("house.mtl", "house.mtl", "a part alone is still opened, to be told what it is");
check("p.ndw animation.cfg", "p.ndw(animation.cfg)", "an Allplan drawing takes its colours");

console.log(failed ? `${failed} failed` : "all openGroups checks passed");
process.exit(failed ? 1 : 0);

export {};
