// The ready-made wall build-ups: what a wall is made of, from its outside to its inside (the first
// layer is on the left of the way the wall is drawn). Each layer is "Name | Material | thickness",
// which may go on with how far its top stops below the wall's top and its bottom starts above the
// wall's foot (negative: past them), as layers.ts reads them. Straight walls (wallTypes.ts) and
// curved walls (kinds/curvedWall.ts) share them. Pure data.

import type { BuildUp } from "./layers.ts";

export const WALL_BUILD_UPS: readonly BuildUp[] = [
  { label: "Brick Cavity Wall", layers: "Brick | Brick Red | 102 | 0 | -150; Insulated Cavity | Mineral Wool | 100; Blockwork | Blockwork | 100; Plaster | Plaster | 13" },
  { label: "Rendered Blockwork", layers: "Render | Render White | 20; Blockwork | Blockwork | 215; Plaster | Plaster | 13" },
  { label: "Timber Frame, Brick Clad", layers: "Brick | Brick Red | 102 | 0 | -150; Cavity | Air Gap | 50; Sheathing | Plywood | 9; Studs and Insulation | Mineral Wool | 140; Plasterboard | Plasterboard | 13" },
  { label: "Timber Frame, Timber Clad", layers: "Cladding | Cedar Cladding | 20; Battens | Air Gap | 25; Sheathing | Plywood | 9; Studs and Insulation | Mineral Wool | 140; Plasterboard | Plasterboard | 13" },
  { label: "Insulated Concrete", layers: "Render | Render White | 10; Insulation | Rigid Insulation | 100; Concrete | Concrete | 200; Plaster | Plaster | 13" },
  { label: "Solid Brick", layers: "Brick | Brick Red | 215; Plaster | Plaster | 13" },
  { label: "Stone Wall", layers: "Stone | Stone | 450; Plaster | Plaster | 20" },
  { label: "Concrete", layers: "Concrete | Concrete | 200" },
  { label: "Stud Partition", layers: "Plasterboard | Plasterboard | 13; Studs | Softwood Framing | 89; Plasterboard | Plasterboard | 13" },
  { label: "Blockwork Partition", layers: "Plaster | Plaster | 13; Blockwork | Blockwork | 100; Plaster | Plaster | 13" },
  { label: "Glass Partition", layers: "Glass | Glass | 12" },
];
