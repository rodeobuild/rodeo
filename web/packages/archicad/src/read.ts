// An Archicad 17+ file read whole. The objects of every class a decoder reads are gathered in one
// walk of the file (objects.ts), then each decoder reads its own: stories and attributes
// (attributes.ts), walls, slabs, roofs, meshes, morphs and shells (construction.ts), beams,
// columns, curtain walls, stairs and railings (structure.ts), floor plan and view drafting and
// zones (drafting.ts), and doors, windows, skylights, objects and lamps with their GDL parameters
// (libparts.ts), the classification item each element is filed under (classifications.ts), and the Solid Element
// Operations that cut one element by another (solidOperations.ts).
// building.ts makes a building model of the result. The library parts' packed GDL files are gathered
// too, so doors, windows, objects and the parts of stairs and railings are drawn by their own scripts
// (../gdl/host.ts); the views' drawings of each element (geometry.ts) are read too.

import { PLAN_META_CLASS, PROJECT_INFO_CLASS, planAutotextSource, type AutotextSource, type ReadRange } from "./pln.ts";
import { ATTRIBUTE_CLASSES, readAttributes, type ArchicadAttributes } from "./attributes.ts";
import { CLASSIFICATION_CLASSES, readClassifications, type Classifications } from "./classifications.ts";
import { PROPERTY_CLASSES, PROPERTY_VALUE_CLASSES, readProperties, type Properties } from "./properties.ts";
import { CONSTRUCTION_CLASSES, readConstruction, type Construction } from "./construction.ts";
import { DRAFTING_CLASSES, readDrafting, type Drafting } from "./drafting.ts";
import { GEOMETRY_CLASSES, readGeometry, type Geometry } from "./geometry.ts";
import { LIBPART_CLASSES, LIBPART_CONTENT_CLASS, readLibParts, readLibraryFiles, type LibParts, type LibraryFile } from "./libparts.ts";
import { MODEL_VIEW_OPTIONS_CLASSES, readModelViewOptions, type ModelViewOptions } from "./modelViewOptions.ts";
import { readObjects, type ObjectsByClass } from "./objects.ts";
import { PICTURE_CLASSES, readPictures, type Pictures } from "./pictures.ts";
import { readDrawingPictures, type DrawnPictures } from "./drawingPictures.ts";
import { PLACED_DRAWING_CLASSES, readPlacedDrawings, type PlacedDrawings } from "./placedDrawings.ts";
import { onRenovationLayers, readRenovation, renovationLayerOf, RENOVATION_USE_CLASSES, withRenovationLayers } from "./renovation.ts";
import { ROOF_JOIN_CLASS, ROOF_TRIM_CLASS, SOLID_OPERATION_CLASS, readSolidOperations, type SolidOperations } from "./solidOperations.ts";
import { STRUCTURE_CLASSES, placeAttachedNodes, readStructure, withFlightSteps, withRailingNodePoints, withWalkSteps, type Structure } from "./structure.ts";

/** Every class a decoder reads. */
export const ARCHICAD_CLASSES: ReadonlySet<string> = new Set([...ATTRIBUTE_CLASSES, ...CONSTRUCTION_CLASSES, ...STRUCTURE_CLASSES, ...DRAFTING_CLASSES, ...GEOMETRY_CLASSES, ...LIBPART_CLASSES, ...MODEL_VIEW_OPTIONS_CLASSES, ...Object.values(CLASSIFICATION_CLASSES), PROPERTY_CLASSES.definition, PROPERTY_CLASSES.group, ...PROPERTY_VALUE_CLASSES, SOLID_OPERATION_CLASS, ROOF_TRIM_CLASS, ROOF_JOIN_CLASS, ...PICTURE_CLASSES, ...PLACED_DRAWING_CLASSES, ...RENOVATION_USE_CLASSES, PLAN_META_CLASS, PROJECT_INFO_CLASS]);

/** What the decoders read of a file. */
export interface ArchicadRead {
  readonly attributes: ArchicadAttributes;
  readonly construction: Construction;
  readonly structure: Structure;
  readonly drafting: Drafting;
  /** the element drawings Archicad saved for each section, elevation, interior elevation and 3D document (geometry.ts) */
  readonly geometry?: Geometry;
  readonly libparts: LibParts;
  /** the project's packed library files (each library part's .gsm), when they were gathered */
  readonly library?: readonly LibraryFile[];
  /** the Model View Options the project uses: what LIBRARYGLOBAL answers the library parts (modelViewOptions.ts) */
  readonly modelViewOptions?: ModelViewOptions;
  /** the project's classification systems and the item each element is classified as (classifications.ts) */
  readonly classifications?: Classifications;
  /** the property definitions and the values elements store (properties.ts); none when no element stores one */
  readonly properties?: Properties;
  /** the Solid Element Operations, one element cut by another, and the elements trimmed to roofs (solidOperations.ts); none when the file keeps neither */
  readonly solidOperations?: SolidOperations;
  /** the placed pictures (logos and photos on worksheets, layouts and plans) and their images (pictures.ts) */
  readonly pictures?: Pictures;
  /** the drawings placed on the layouts: the plans, sections, elevations and details each sheet shows (placedDrawings.ts) */
  readonly placedDrawings?: PlacedDrawings;
  /** those of them only their pictures show, as Archicad last drew them (drawingPictures.ts); none when no layout has one */
  readonly drawingPictures?: DrawnPictures;
  /** Project Info's values by key and the day the file was saved: the title blocks' autotexts (building.ts) */
  readonly planInfo?: AutotextSource;
}

/** Each decoder's reading of the gathered objects; `step` hears each one start. */
export function decodeArchicad(objects: ObjectsByClass, step?: (what: string) => void): ArchicadRead {
  step?.("Reading the stories and attributes");
  const fileAttributes = readAttributes(objects);
  // what the project's renovation filter hides goes on a hidden layer of its own (renovation.ts)
  const renovation = readRenovation(objects);
  const attributes = withRenovationLayers(fileAttributes, renovation);
  const layerOf = renovationLayerOf(fileAttributes, renovation);
  step?.("Reading the walls, slabs and roofs");
  const construction = onRenovationLayers(readConstruction(objects), layerOf);
  step?.("Reading the beams, columns and curtain walls");
  const placed = placeAttachedNodes(onRenovationLayers(readStructure(objects), layerOf), construction.slabs, construction.walls);
  step?.("Reading the doors, windows and objects");
  const libparts = openingsAboveTheirStory(railingPartsOnTheirLine(onRenovationLayers(readLibParts(objects), layerOf)), construction, attributes);
  const structure = withRailingNodePoints(withWalkSteps(withFlightSteps(placed, libparts.objects), libparts.objects), libparts.objects);
  step?.("Reading the drafting");
  const drafting = onRenovationLayers(readDrafting(objects), layerOf);
  const geometry = readGeometry(objects);
  const library = objects.has(LIBPART_CONTENT_CLASS) ? readLibraryFiles(objects).files : undefined;
  const modelViewOptions = readModelViewOptions(objects);
  const classifications = readClassifications(objects);
  const properties = readProperties(objects);
  const solidOperations = readSolidOperations(objects);
  const pictures = onRenovationLayers(readPictures(objects), layerOf);
  const placedDrawings = readPlacedDrawings(objects);
  const drawingPictures = readDrawingPictures(objects, placedDrawings.placed);
  const planInfo = planAutotextSource(objects.get(PLAN_META_CLASS)?.map((o) => o.data) ?? [], objects.get(PROJECT_INFO_CLASS)?.map((o) => o.data) ?? []);
  return { attributes, construction, structure, drafting, geometry, libparts, ...(library ? { library } : {}), ...(modelViewOptions.size ? { modelViewOptions } : {}), ...(classifications.elements.size ? { classifications } : {}), ...(properties.values.size ? { properties } : {}), ...(solidOperations.operations.length || solidOperations.trims.length || solidOperations.problems ? { solidOperations } : {}), ...(pictures.placed.length || pictures.problems ? { pictures } : {}), ...(placedDrawings.placed.length || placedDrawings.problems ? { placedDrawings } : {}), ...(drawingPictures.drawings.length || drawingPictures.problems ? { drawingPictures } : {}), planInfo };
}

/** Reads a file of `size` bytes by ranges; `progress` hears how far the walk is (0..1), `step` each decoder, `missing` how many bytes short of its last block the file ends (0 for a whole one). */
export async function readArchicad(read: ReadRange, size: number, progress?: (fraction: number) => void, step?: (what: string) => void, missing?: (bytes: number) => void): Promise<ArchicadRead> {
  const objects = await readObjects(read, size, new Set([...ARCHICAD_CLASSES, LIBPART_CONTENT_CLASS]), progress, missing);
  return decodeArchicad(objects, step);
}

/**
 * Every door's and window's sill above its own story. Openings set from their wall's base (an anchor in
 * the record, libparts.ts) are re-measured from their story's level: Vacation Home's windows hang
 * from their heads above walls that start 0.6 m and 1.2 m below the floor, and stood that much and their
 * height too high (a window 3.4 m tall reached from 3.4 m to 6.9 m).
 */
export function openingsAboveTheirStory(lp: LibParts, construction: Construction, attributes: ArchicadAttributes): LibParts {
  if (!lp.doors.some((o) => o.sillFrom === "wall") && !lp.windows.some((o) => o.sillFrom === "wall")) return lp;
  const levels = new Map(attributes.stories.map((s) => [s.guid, s.level]));
  const walls = new Map(construction.walls.map((w) => [w.guid, w]));
  const lift = <T extends LibParts["doors"][number]>(o: T): T => {
    const w = o.sillFrom === "wall" && o.wall ? walls.get(o.wall) : undefined;
    const home = w?.floor ? levels.get(w.floor) : undefined;
    if (!w || home === undefined) return o;
    const own = (o.floor ? levels.get(o.floor) : undefined) ?? home;
    const sill = o.sill + home + w.bottomOffset - own;
    return { ...o, sill, head: sill + o.height, sillFrom: "story" };
  };
  return { ...lp, doors: lp.doors.map(lift), windows: lp.windows.map(lift) };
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
