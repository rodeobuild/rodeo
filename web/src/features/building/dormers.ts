// Dormers on a Rodeo Roof: the pure geometry (the dormers' faces and plan lines, the cut roof, the Dormers text and a row's place on
// the roof) lives in @rodeo.build/building/dormerShapes, where building.wasm's module 32 builds it. This file only passes it on to
// the editor's roof kind (kinds/roof.ts).
export {
  buildDormers,
  parseDormers,
  siteOf,
  type DormerBuild,
  type DormerForm,
  type DormerRoof,
  type DormerRow,
  type DormerSite,
} from "@rodeo.build/building/dormerShapes";
