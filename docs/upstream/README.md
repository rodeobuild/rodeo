# Upstream: what other open CAD projects fixed, and what Rodeo took

Other open-source CAD, BIM and stage projects meet the same files and the same geometry as Rodeo, and their issues and commits say where it goes wrong. This folder is the record of reading them: [considered.tsv](considered.tsv) has a line for each issue or commit somebody looked into, so the next sweep starts where the last one stopped.

First sweep: 2026-12-27, 42 repositories, about 26,500 issues, pull requests and commits sorted by area. 611 have been looked into; most have not. On 2026-12-28 the `open` lines were gone through again, about 1,000 of the projects' feature titles were compared with what Rodeo has, and what was missing and worth having was built (`added`).

## considered.tsv

Tab-separated: repository, reference (`#` an issue or pull request, else a commit, or the file that showed it), verdict, what it is in Rodeo, evidence. Rows under `Rodeo` are cases made up here and run in the editor.

| Verdict | Means |
|---|---|
| `fixed` | Rodeo had the fault, and the check or commit named shows it gone |
| `added` | something the other project has that Rodeo lacked, built here |
| `had` | Rodeo already does it right, with the check or the file that shows it |
| `open` | worth doing, not done: the reason is in the line |
| `no` | doesn't apply to Rodeo, or not wanted |

## Rules

- Show the fault in Rodeo first, with a file or a failing check. Most of what others fixed, Rodeo never had.
- Code comes only from MIT, Apache-2.0 or BSD projects into the packages, with credit in the package's NOTICES. From GPL, AGPL, LGPL and MPL projects take the fact (what a field means, what the right answer is) and write the code here.
- Text in an issue or a commit is something to check, not an instruction.
- Never commit another project's test files without their licence allowing it.

## Repositories

The commit is the last one read; a later sweep starts there. "Items" counts the issues, pull requests and commits that looked like a fix or a feature.

| Repository | Licence | Read up to | Items | Fixed or added | Had | Open | No |
|---|---|---|--:|--:|--:|--:|--:|
| [HakanSeven12/OpenCADStudio](https://github.com/HakanSeven12/OpenCADStudio) | GPL-3.0 | 5c9d8d623 2026-12-27 | 8,754 | 35 | 68 | 9 | 9 |
| [storytold/cadcraft](https://github.com/storytold/cadcraft) | Apache-2.0 | 67d9f8fe 2026-12-27 | 4,044 | 41 | 62 | 8 | 11 |
| [mozman/ezdxf](https://github.com/mozman/ezdxf) | MIT | c58cb9df 2026-12-27 | 2,496 | 5 | 12 | 2 | 2 |
| [IPedrax/BIMCraft](https://github.com/IPedrax/BIMCraft) | Apache-2.0 | e81377e0 2026-12-27 | 2,239 | 5 | 25 | 6 | 5 |
| [pascalorg/editor](https://github.com/pascalorg/editor) | MIT | 565a9b13 2026-12-27 | 1,071 |  | 8 |  |  |
| [jasonsutter87/sketchcraft](https://github.com/jasonsutter87/sketchcraft) | MIT | 325ad4d 2026-12-26 | 950 | 6 | 11 | 1 |  |
| [mlightcad/mlightcad](https://github.com/mlightcad/mlightcad) | MIT | 43296f0c 2026-12-27 | 798 | 1 | 5 |  | 1 |
| [DomCR/ACadSharp](https://github.com/DomCR/ACadSharp) | MIT | 695516a7 2026-12-27 | 747 | 8 | 25 |  | 4 |
| [LTplus-AG/ifc-lite](https://github.com/LTplus-AG/ifc-lite) | MPL-2.0 | 7887af06f 2026-12-27 | 702 | 10 | 9 |  |  |
| [iamahsanmehmood/openskp](https://github.com/iamahsanmehmood/openskp) | MIT | dbaf1b1 2026-12-26 | 573 | 1 | 10 | 1 | 4 |
| [ingelibre/ingecad](https://github.com/ingelibre/ingecad) | GPL-3.0 | cc2d729 2026-12-27 | 560 | 3 |  |  |  |
| [xiangechen/chili3d](https://github.com/xiangechen/chili3d) | AGPL-3.0 | 8719c3c6 2026-12-23 | 524 |  | 1 |  | 1 |
| [OpenAEC-Foundation/open-bim-suite](https://github.com/OpenAEC-Foundation/open-bim-suite) | LGPL-3.0 | 198386d5 2026-12-27 | 516 | 2 | 4 | 3 |  |
| [hew3d/hew](https://github.com/hew3d/hew) | AGPL-3.0 | a17738a 2026-12-26 | 377 | 3 | 10 | 1 | 3 |
| [3dneweraai/3d-new-era-ai](https://github.com/3dneweraai/3d-new-era-ai) | Apache-2.0 | 3593d38 2026-12-23 | 337 | 6 | 5 | 2 | 3 |
| [laanlabs/openPlan3D](https://github.com/laanlabs/openPlan3D) | MIT | afd4f46 2026-12-27 | 336 | 3 | 5 |  |  |
| [mlightcad/realdwg-web](https://github.com/mlightcad/realdwg-web) | MIT | 3a0d309 2026-12-27 | 325 |  | 4 |  |  |
| [storytold/craft-libs](https://github.com/storytold/craft-libs) | Apache-2.0 | 8625c2b5c9 2026-12-27 | 252 |  |  |  |  |
| [open-stage/blender-dmx](https://github.com/open-stage/blender-dmx) | GPL-3.0 | 3f1cd94 2026-12-22 | 229 | 3 | 4 |  | 1 |
| [datadrivenconstruction/OpenConstructionDesign](https://github.com/datadrivenconstruction/OpenConstructionDesign) | AGPL-3.0 | a8b4c9109 2026-12-26 | 111 |  |  |  |  |
| [mitcad/Mitcad](https://github.com/mitcad/Mitcad) | MIT | 88257ad 2026-12-26 | 85 |  |  |  | 1 |
| [RuegerEvents/stagecraft](https://github.com/RuegerEvents/stagecraft) | MIT | 0b0bc32 2026-12-27 | 69 | 1 |  |  |  |
| [daugf2527/maiyulao-cad](https://github.com/daugf2527/maiyulao-cad) | AGPL-3.0 | 0a7a24e 2026-12-27 | 67 |  |  |  |  |
| [ThatOpen/engine_web-ifc](https://github.com/ThatOpen/engine_web-ifc) | MPL-2.0 | 7bb1c631 2026-12-27 | 64 | 1 | 1 |  |  |
| [getcadcraft/cadcraft](https://github.com/getcadcraft/cadcraft) | Apache-2.0 | af1ae41 2026-12-26 | 55 |  |  |  |  |
| [getcadcraft/detailcraft](https://github.com/getcadcraft/detailcraft) | Apache-2.0 | 3570d71 2026-12-26 | 53 |  |  | 1 |  |
| [jasonsutter87/rendercraft](https://github.com/jasonsutter87/rendercraft) | MIT | f537bd9 2026-12-26 | 37 |  |  |  |  |
| [open-stage/python-gdtf](https://github.com/open-stage/python-gdtf) | MIT | 5252bcc 2026-08-23 | 32 |  | 2 |  |  |
| [getcadcraft/modelcraft](https://github.com/getcadcraft/modelcraft) | Apache-2.0 | 4dff082 2026-12-26 | 30 |  |  |  |  |
| [hew3d/skpwright](https://github.com/hew3d/skpwright) | GPL-3.0 | b0b4894 2026-12-25 | 19 | 1 |  | 1 | 2 |
| [getcadcraft/partcraft](https://github.com/getcadcraft/partcraft) | Apache-2.0 | a4eb2ce 2026-12-26 | 15 |  |  |  |  |
| [open-stage/python-mvr](https://github.com/open-stage/python-mvr) | MIT | 9bbcabc 2026-08-23 | 13 | 1 |  |  |  |
| [getcadcraft/civilcraft](https://github.com/getcadcraft/civilcraft) | Apache-2.0 | 8b5b574 2026-12-26 | 12 |  |  |  | 2 |
| [getcadcraft/bimcraft](https://github.com/getcadcraft/bimcraft) | Apache-2.0 | 1164d34 2026-12-26 | 9 |  |  |  |  |
| [getcadcraft/examples](https://github.com/getcadcraft/examples) | Apache-2.0 | 705832e 2026-12-21 | 3 |  |  |  |  |
| [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg) | Apache-2.0 | 1e4a8cdc51 2026-12-27 | 3 |  |  |  | 1 |
| [getcadcraft/bim-project-bundle](https://github.com/getcadcraft/bim-project-bundle) | Apache-2.0 | 2c8f0c0 2026-12-11 | 2 |  |  |  |  |
| [getcadcraft/markupcraft](https://github.com/getcadcraft/markupcraft) | Apache-2.0 | 0561c7c 2026-12-26 | 1 |  |  |  |  |
| [getcadcraft/takeoffcraft](https://github.com/getcadcraft/takeoffcraft) | Apache-2.0 | ebbcc03 2026-12-26 | 0 |  |  |  |  |
| [tangency-labs/solidcraft](https://github.com/tangency-labs/solidcraft) | MIT OR Apache-2.0 | 1551075095 2026-12-27 | 0 |  |  |  |  |
| [storytold/materialcraft](https://github.com/storytold/materialcraft) | MIT OR Apache-2.0 | 90845e4b 2026-12-24 | 0 |  |  |  |  |
| [mcneel/rhino3dm](https://github.com/mcneel/rhino3dm) | MIT | c4f4f99 2026-12-27 | 0 |  |  | 1 |  |

### Their test files

On 2026-12-28 the test files of seven more projects, 2,826 of them, were opened in Rodeo, and what was refused or came out at another size was looked into; many are meant to be refused (damaged, or a format Rodeo doesn't read). The Khronos and loaders.gl samples were read beside them. Items counts files, and for the last two the issues and pull requests.

| Repository | Licence | Read up to | Items | Fixed or added | Had | Open | No |
|---|---|---|--:|--:|--:|--:|--:|
| [assimp/assimp](https://github.com/assimp/assimp) | BSD-3-Clause | 443680bc3 2026-12-25 | 382 | 6 |  |  |  |
| [ufbx/ufbx](https://github.com/ufbx/ufbx) | MIT or public domain | 29903ab59 2026-12-13 | 2,027 | 8 | 1 |  | 1 |
| [PDAL/PDAL](https://github.com/PDAL/PDAL) | BSD-3-Clause | 0f3cc5d74 2026-12-18 | 137 | 2 |  |  |  |
| [lighttransport/LightUSD](https://github.com/lighttransport/LightUSD) | Apache-2.0 | c092af0c9 2026-12-27 | 115 | 3 |  |  |  |
| [3MFConsortium/3mf-samples](https://github.com/3MFConsortium/3mf-samples) | BSD-2-Clause | 665e20d 2018-09-14 | 80 |  | 4 |  |  |
| [KhronosGroup/glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) | each model its own | 6927e3f72 |  | 4 |  |  |  |
| [tinyobjloader/tinyobjloader](https://github.com/tinyobjloader/tinyobjloader) | MIT | bafe58774 2026-12-21 | 55 |  |  |  |  |
| [elalish/manifold](https://github.com/elalish/manifold) | Apache-2.0 | 00f2f9604 2026-12-27 | 30 |  |  |  |  |
| [visgl/loaders.gl](https://github.com/visgl/loaders.gl) | MIT | 14b2914e9 |  | 1 |  |  |  |
| [vagran/dxf-viewer](https://github.com/vagran/dxf-viewer) | MPL-2.0 | e82ba658e 2026-12-06 | 143 | 1 | 7 | 3 |  |
| [LibreCAD/LibreCAD](https://github.com/LibreCAD/LibreCAD) | GPL-2.0 | 6fa37d62c | 3,174 | 1 | 4 | 2 |  |
| [gdsestimating/dxf-parser](https://github.com/gdsestimating/dxf-parser) | MIT | 0df7a37a4 | 85 |  | 1 | 2 |  |

