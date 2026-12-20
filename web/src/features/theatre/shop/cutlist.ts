// The Scene Shop's cut-list packing: the lumber sticks (cutStock), the sheets (nestSheets), costOf and the whole cut
// list (cutListOf). Pure, and in @rodeo.build/stage's shopCutlist.ts, which stage.wasm runs when it is in use.
export {
  costOf,
  cutListOf,
  cutStock,
  nestSheets,
  type CostLine,
  type Cut,
  type CutList,
  type CutPiece,
  type CutResult,
  type NestRect,
  type NestResult,
  type Placed,
  type SheetJob,
  type Stick,
} from "@rodeo.build/stage/shopCutlist";
