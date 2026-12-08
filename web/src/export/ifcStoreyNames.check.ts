// Checks the name the IFC export gives a storey (2026-12-07): a layer on a story is the storey of that story's name, as
// Vectorworks names its storeys by their stories, when it is the story's only layer written; a layer on no story, or one
// of several layers of one story (each a storey of its own), is named for the layer, as before. Built in code
// (a drawing with a stories list is not among the rosetta files, which have none). Run from web/:
//   npx tsx src/export/ifcStoreyNames.check.ts
// With IFC_PYTHON set, the validator reads every file the checks write.

import { blankDrawing } from "@rodeo.build/vwx/blank";
import { openVwx } from "@rodeo.build/vwx";
import type { LayerInfo, Mesh3D, StoryInfo, VwxDocument } from "@rodeo.build/vwx/types";
import { exportIfc, IFC_VERSIONS, type IfcVersion } from "@rodeo.build/ifc/write";
import { validationResult } from "./ifcValidate.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const s = openVwx(blankDrawing("mm"), "ifc-storey-names.vwx");
const ground = s.doc.layers()[0];
// one triangle on the layer, as the 3D view gives it, so the layer is a storey of the file
const triangles = Float32Array.from([0, 0, 0, 1000, 0, 0, 0, 1000, 0]);
const mesh: Mesh3D = { objectId: "box", layerId: ground.id, classIndex: 0, triangles, edges: new Float32Array(0), color: "#8a6a4a", opacity: 1, texture: -1 };

const storyOf = (index: number): VwxDocument => {
  const story: StoryInfo = { index, name: "Ground Floor", suffix: "1", elevation: 0, levels: [], layers: [ground.id] };
  return new Proxy(s.doc, {
    get(target, key) {
      if (key === "model3d") return () => [mesh];
      if (key === "stories") return () => (index ? [story] : []);
      if (key === "layers") return () => target.layers().map((l: LayerInfo) => (l.id === ground.id ? { ...l, story: index } : l));
      const v = Reflect.get(target, key, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  }) as VwxDocument;
};

const names = (text: string): string[] => [...text.matchAll(/IFCBUILDINGSTOREY\('[^']*',(?:#\d+|\$),('(?:[^']|'')*'|\$),/g)].map((m) => m[1]);
const when = new Date(Date.UTC(2026, 11, 7, 9, 0, 0));

for (const version of IFC_VERSIONS as readonly IfcVersion[]) {
  const onStory = exportIfc(storyOf(4), new Set([ground.id]), "ifc-storey-names.vwx", when, version);
  const validated = validationResult(onStory, `ifc-storey-names-${version}.ifc`);
  if (validated) check(validated.ok, `${version}: ${validated.what}`);
  check(JSON.stringify(names(onStory)) === JSON.stringify(["'Ground Floor'"]), `${version}: a layer on a story is the storey named for it (${names(onStory).join(", ")})`);

  const offStory = exportIfc(storyOf(0), new Set([ground.id]), "ifc-storey-names.vwx", when, version);
  check(JSON.stringify(names(offStory)) === JSON.stringify([`'${ground.name}'`]), `${version}: a layer on no story is named for the layer (${names(offStory).join(", ")})`);
}

// two layers on one story: each is a storey of its own, so each keeps its layer's name rather than both taking the story's
const upper: LayerInfo = { ...ground, id: "upper-layer", name: "Upper Walls" };
const upperMesh: Mesh3D = { ...mesh, objectId: "box-2", layerId: upper.id };
const twoOnStory = new Proxy(s.doc, {
  get(target, key) {
    if (key === "model3d") return () => [mesh, upperMesh];
    if (key === "stories") return () => [{ index: 4, name: "Ground Floor", suffix: "1", elevation: 0, levels: [], layers: [ground.id, upper.id] } as StoryInfo];
    if (key === "layers") return () => [...target.layers().map((l: LayerInfo) => (l.id === ground.id ? { ...l, story: 4 } : l)), { ...upper, story: 4 }];
    if (key === "objects") return (id: string) => (id === upper.id ? [] : target.objects(id));
    const v = Reflect.get(target, key, target);
    return typeof v === "function" ? v.bind(target) : v;
  },
}) as VwxDocument;
for (const version of IFC_VERSIONS as readonly IfcVersion[]) {
  const text = exportIfc(twoOnStory, new Set([ground.id, upper.id]), "ifc-storey-names.vwx", when, version);
  const validated = validationResult(text, `ifc-storey-names-two-${version}.ifc`);
  if (validated) check(validated.ok, `${version} (two layers on one story): ${validated.what}`);
  const got = names(text);
  check(JSON.stringify(got) === JSON.stringify([`'${ground.name}'`, "'Upper Walls'"]), `${version}: two layers on one story keep their layers' names, not the story's twice (${got.join(", ")})`);
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
