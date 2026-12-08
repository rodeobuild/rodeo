# GDL interpreter

Archicad's doors, windows, objects, lamps, stair parts (treads, risers, stringers) and railing parts
(posts, rails, balusters, panels) are **library parts** whose shape is a script in **GDL**, Archicad's
BASIC-like language. An Archicad project (.pln/.pla) carries every part it places, with its scripts
as text (`readGsm` / `gsmScript` in `../archicad/libparts.ts`). This folder runs the scripts, so
each part comes in with its real 3D body and its plan symbol (`../archicad/building.ts` places them,
through `../archicad/gdlParts.ts`).

Rodeo runs on the user's own machine, so there are no caps beyond memory and guards against
malformed or endless scripts (an instruction budget per run, a macro depth).

## Layout

| File | What |
| --- | --- |
| `ast.ts` | the instruction set (flat, with jumps) |
| `runtime.ts` | values, the coordinate stack (`Space`), draw state, 3D sink (`Model3`), 2D sink (`Plan2`), command registry |
| `lexer.ts`, `parser.ts` | text → `Program` |
| `interp.ts`, `functions.ts` | runs a `Program`: control flow, expressions, variables, arrays, dictionaries, built-in functions, CALL, PUT/GET, transformation and state commands (ADD…, DEL, PEN, MATERIAL, RESOL…) |
| `polygon.ts` | GDL polygon lists with status codes (holes, arcs, invisible edges) → contours |
| `prims3d.ts` | BLOCK, BRICK, CYLIND, CONE, SPHERE, ELLIPS, ELBOW, PYRAMID, ARMC, ARME, RECT, POLY, POLY_, PLANE, PLANE_, CIRCLE, ARC, LIN_, … |
| `prisms.ts` | PRISM, PRISM_, CPRISM_, BPRISM_, FPRISM_, HPRISM_, SPRISM_, SLAB, SLAB_, CSLAB_, CWALL_, BWALL_, XWALL_, BEAM, CROOF_ (all {n} versions) |
| `sweeps.ts` | EXTRUDE, REVOLVE (all versions), RULED, SWEEP, TUBE, TUBEA, COONS, MESH, MASS |
| `primitives.ts` | VERT, VECT, EDGE, PGON, PIPG, COOR, TEVE, BODY, BASE (GDL's own B-rep) |
| `cuts.ts` | CUTPLANE, CUTPOLY, CUTPOLYA, CUTSHAPE, CUTFORM, CUTEND (all versions); GROUP/ENDGROUP/PLACEGROUP/KILLGROUP and the group functions ADDGROUP, SUBGROUP, ISECTGROUP… (solid booleans) |
| `prims2d.ts` | LINE2, RECT2, POLY2, POLY2_, POLY2_A, POLY2_B (all versions), ARC2, CIRCLE2, SPLINE2, SPLINE2A, TEXT2, RICHTEXT2, FRAGMENT2, PROJECT2 (all versions), HOTSPOT2/HOTLINE2/HOTARC2 (no-ops), 2D attribute commands (LINE_TYPE, FILL, SET FILL…) |
| `commands.ts` | imports every command module, so the interpreter sees them all |
| `host.ts` | runs one placed part: finds it and its macros in the file's library, sets its parameters (defaults from the part's PARD section, then the placed values) and Archicad's global variables, runs master + 3D and master + 2D |
| `../archicad/pard.ts` | reads a .gsm's PARD section (parameter defaults) |

Each module registers its commands with `registerCommands({...})` from `runtime.ts` when it is
imported.

## GDL essentials

- Reference: the GDL Reference Guide (https://gdl.graphisoft.com/reference-guide). Units are **metres**, angles
  **degrees**. Names are case-insensitive. `!` starts a comment.
- A statement can continue on the next line after a trailing comma. Labels are `100:` or
  `"name":` at the start of a line.
- The **coordinate stack**: ADD/ADDX/ADDY/ADDZ, ROT/ROTX/ROTY/ROTZ, MUL/MULX/MULY/MULZ, XFORM (and
  ADD2/ROT2/MUL2 in 2D) each push one transformation that applies before those pushed earlier. DEL n
  pops n, DEL TOP pops what the running script pushed, NTR() counts them. Use `rt.space` (`Space` in
  runtime.ts); never keep your own matrices.
- A **3D command** builds its body in local coordinates and calls `rt.model.body(faces, closed)`;
  faces are counter-clockwise seen from outside, each with `rt.state.material` (or the material the
  command names). `Model3` applies the coordinate stack, mirrors, cuts and groups.
- A **2D command** gives local points to `rt.plan.at(x, y)` and pushes `PlanItem`s to `rt.plan.out`
  with `rt.state.pen`, `lineType`, `fill`.
- Arcs are divided by `arcSegments(rt.state, radius, angle)` (RESOL / TOLER / RADIUS).
- Arguments: `rt.numbers(args)` gives them as numbers, spreading array arguments (GDL lets an array
  stand for its elements). `rt.keyword(arg)` reads a bare word (MODEL SOLID).
- Window and door parts: their 3D is drawn with x along the wall, y up and z into the wall (the
  origin at the middle of the opening's bottom on the wall's opening side); their 2D with x along the
  wall and y across it. The host turns that into the wall's place.
- Archicad runs the master script in front of the 2D and the 3D script as one program: labels and
  subroutines in the master are reached from the others (host.ts `scriptsOf`).
- A part's own materials (DEFINE MATERIAL, DEFINE TEXTURE) are numbered from `PartMaterials.BASE`;
  `PartRun.materials` says how they look. Pictures aren't brought in.
- Library globals (LIBRARYGLOBAL, Archicad's Model View Options) are the project's current
  combination where it keeps a value (../archicad/modelViewOptions.ts), else the library-global
  part's defaults; door and window macros turn their 3D off when there is no answer.

## Checking on real projects (Graphisoft's public sample projects; never commit them)

The sample projects are at dl.graphisoft.com/SampleProjects. `HOST_SAMPLES` (host.check.ts) and
`PLN_SAMPLES` (the stair and railing checks) name a folder of their .pla files.

A corpus folder (given to the checks as `GDL_CORPUS`), `<corpus>/<project>/`, made from the
projects' packed libraries, has, for four projects ("07 Hillside House AC27", "09 Villa Patio AC27", "02 Grow", "06 S-Office AC27"):

- `lib/<part>.gsm`: every library part file packed in the project, and next to it each script as
  text: `<part>.1DSC.gdl` (master), `.2DSC.gdl` (2D), `.3DSC.gdl` (3D), `.PRSC.gdl` (parameter),
  `.VLSC.gdl` (values), `.UISC.gdl` (interface), `.FMSC.gdl`/`.BMSC.gdl` (migration).
- `placed.json`: every placed part: kind (door/window/object/lamp), `ref` (the file name the
  element refers to), `file` (the packed file that provides it; null for Archicad's built-in parts),
  `owner` (stair, railing… for their parts), placement, and `params` (name, type, value).

The checks parse and run all of these scripts when `GDL_CORPUS` is set, not only hand-made snippets.

## Checks

Each module has a `<module>.check.ts` that prints `ok …` / `FAIL …` lines and ends with
`all passed`: `npx tsx packages/archicad/src/gdl/<module>.check.ts` from `web/`.
