import { SkpScene, GlbPrimitive } from './model';
export declare const METRES_TO_INCHES = 39.37007874015748;
export declare const METRES_TO_MM = 1000;
export declare function generateIFCGUID(): string;
export declare function stepText(text: string): string;
export declare function sanitizeName(name: string | null | undefined): string;
/**
 * Map a geometry/component name to an IFC4 entity type and constructor.
 *
 * Tries the component's own name first, then falls back to `layerName`
 * (many SketchUp-for-BIM workflows organize by tag/layer - "Walls",
 * "Doors" - even when individual components are never renamed away from
 * SketchUp's own defaults like "Component#109415"). If neither matches and
 * `classifyUsingFullPath` is set, falls back further to keyword-matching
 * the component's full ancestor hierarchy path, then finally to a generic,
 * untyped element if nothing matches.
 */
export declare function classifyElement(geomName: string, layerName?: string, pathName?: string, classifyUsingFullPath?: boolean): [string, string];
export declare function meshIsClosed(prim: GlbPrimitive): boolean;
/**
 * Serialize a baked SkpScene to ISO-10303-21 STEP ASCII IFC4 format.
 *
 * @param classifier - Optional override for {@link classifyElement}, called
 * as `classifier(geomName, layerName)` and expected to return the same
 * `[STEP_ENTITY_TYPE, IFC_CLASS_NAME]` tuple - use this to supply your own
 * naming convention or metadata-driven typing instead of the built-in
 * keyword/layer heuristic.
 */
export declare function toIFC(scene: SkpScene, scale?: number, schema?: string, classifier?: (geomName: string, layerName: string) => [string, string], classifyUsingFullPath?: boolean): string;
/**
 * Export a baked SkpScene to an IFC4 file.
 */
export declare function exportIFC(scene: SkpScene, outputPath: string, scale?: number, schema?: string, classifier?: (geomName: string, layerName: string) => [string, string], classifyUsingFullPath?: boolean): void;
