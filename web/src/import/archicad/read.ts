// An Archicad 17+ file read whole. The objects of every class a decoder reads are gathered in one
// walk of the file (objects.ts), then each decoder reads its own: stories and attributes
// (attributes.ts), walls, slabs, roofs, meshes, morphs and shells (construction.ts), beams,
// columns, curtain walls, stairs and railings (structure.ts), floor plan and view drafting and
// zones (drafting.ts), and doors, windows, skylights, objects and lamps with their GDL parameters
// (libparts.ts). building.ts makes a building model of the result. The library parts' packed GDL
// files are gathered too, so doors, windows, objects and the parts of stairs and railings are drawn
// by their own scripts (../gdl/host.ts); the views' generated drawings (geometry.ts) aren't.

import type { ReadRange } from "../pln.ts";
import { ATTRIBUTE_CLASSES, readAttributes, type ArchicadAttributes } from "./attributes.ts";
import { CONSTRUCTION_CLASSES, readConstruction, type Construction } from "./construction.ts";
import { DRAFTING_CLASSES, readDrafting, type Drafting } from "./drafting.ts";
import { LIBPART_CLASSES, LIBPART_CONTENT_CLASS, readLibParts, readLibraryFiles, type LibParts, type LibraryFile } from "./libparts.ts";
import { MODEL_VIEW_OPTIONS_CLASSES, readModelViewOptions, type ModelViewOptions } from "./modelViewOptions.ts";
import { readObjects, type ObjectsByClass } from "./objects.ts";
import { STRUCTURE_CLASSES, placeAttachedNodes, readStructure, withFlightSteps, withRailingNodePoints, withWalkSteps, type Structure } from "./structure.ts";

/** Every class a decoder reads. */
export const ARCHICAD_CLASSES: ReadonlySet<string> = new Set([...ATTRIBUTE_CLASSES, ...CONSTRUCTION_CLASSES, ...STRUCTURE_CLASSES, ...DRAFTING_CLASSES, ...LIBPART_CLASSES, ...MODEL_VIEW_OPTIONS_CLASSES]);

/** What the decoders read of a file. */
export interface ArchicadRead {
  readonly attributes: ArchicadAttributes;
  readonly construction: Construction;
  readonly structure: Structure;
  readonly drafting: Drafting;
  readonly libparts: LibParts;
  /** the project's packed library files (each library part's .gsm), when they were gathered */
  readonly library?: readonly LibraryFile[];
  /** the Model View Options the project uses: what LIBRARYGLOBAL answers the library parts (modelViewOptions.ts) */
  readonly modelViewOptions?: ModelViewOptions;
}

/** Each decoder's reading of the gathered objects; `step` hears each one start. */
export function decodeArchicad(objects: ObjectsByClass, step?: (what: string) => void): ArchicadRead {
  step?.("Reading the stories and attributes");
  const attributes = readAttributes(objects);
  step?.("Reading the walls, slabs and roofs");
  const construction = readConstruction(objects);
  step?.("Reading the beams, columns and curtain walls");
  const placed = placeAttachedNodes(readStructure(objects), construction.slabs, construction.walls);
  step?.("Reading the doors, windows and objects");
  const libparts = railingPartsOnTheirLine(readLibParts(objects));
  const structure = withRailingNodePoints(withWalkSteps(withFlightSteps(placed, libparts.objects), libparts.objects), libparts.objects);
  step?.("Reading the drafting");
  const drafting = readDrafting(objects);
  const library = objects.has(LIBPART_CONTENT_CLASS) ? readLibraryFiles(objects).files : undefined;
  const modelViewOptions = readModelViewOptions(objects);
  return { attributes, construction, structure, drafting, libparts, ...(library ? { library } : {}), ...(modelViewOptions.size ? { modelViewOptions } : {}) };
}

/** Reads a file of `size` bytes by ranges; `progress` hears how far the walk is (0..1), `step` each decoder. */
export async function readArchicad(read: ReadRange, size: number, progress?: (fraction: number) => void, step?: (what: string) => void): Promise<ArchicadRead> {
  const objects = await readObjects(read, size, new Set([...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS]), progress);
  return decodeArchicad(objects, step);
}

/**
 * A railing's part stands on its railing's line: its railing gives its height (railingParts.ts, railingGlobals.ts),
 * not the height stored with it, which is the line's own height again or a stale one. Grow's top-floor railings keep
 * parts at 0, 0, 3.2 (a storey's height), and a railing on a hotlinked module's storey keeps its placed posts at its
 * nodes' 3.2 m, so both stood 3.2 m above the railing, where Archicad's sections show them on it. Clearing it changes no other
 * sample's railings (each checked against Archicad's section boxes).
 */
export function railingPartsOnTheirLine(lp: LibParts): LibParts {
  const stale = (o: LibParts["objects"][number]): boolean => !!o.owner && /rail|post|panel|baluster|connection|finish/.test(o.owner.kind) && !/curtain|stair/.test(o.owner.kind) && !!o.position.z;
  if (!lp.objects.some(stale)) return lp;
  return { ...lp, objects: lp.objects.map((o) => (stale(o) ? { ...o, position: { ...o.position, z: 0 } } : o)) };
}
