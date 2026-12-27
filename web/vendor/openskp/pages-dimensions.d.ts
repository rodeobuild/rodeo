/**
 * VFF (2021+) scenes ("pages") and linear dimensions. Ported from Python's
 * _core.py (PR #190) - see that module's _scan_vertex_positions /
 * _scan_instance_transforms / _parse_dimensions / _find_page_node /
 * _parse_pages for the byte-format details this file mirrors.
 */
import { TlvNode } from './parser';
import { GeometryBuilder, ParsedDefinition } from './geometry';
import type { ViewCamera } from './model';
export interface RawPage {
    name: string;
    eye: [number, number, number] | null;
    target: [number, number, number] | null;
    up: [number, number, number] | null;
    fov: number;
    parallel: boolean;
    orthoHeight: number;
    hiddenLayerIds: number[];
    hiddenEntityIds: number[];
    selected?: boolean;
    captureFlags: number | null;
}
export interface RawDimension {
    a: [number, number, number];
    b: [number, number, number];
    offset: number;
    planeX: [number, number, number] | null;
    normal: [number, number, number] | null;
    offsetVector?: [number, number, number] | null;
    layer?: string;
    materialId?: number | null;
    hidden?: boolean;
    text: string;
}
/**
 * Accumulate every vertex's persistent id (hex) -> (x, y, z) inches. A
 * vertex is a "C409" record: "DC05" holds its persistent id (the "DE05"
 * var-int payload), "C509" its 3xf64 position. Dimension connection points
 * reference geometry by this id. Called once per top-level record -
 * parseSkp streams the TLV tree and never holds it whole.
 */
export declare function scanVertexPositions(top: TlvNode, id2pos: Map<string, [number, number, number]>): void;
/**
 * Accumulate each instance's persistent id (hex) -> its WORLD transform (a
 * 13-number matrix), walking the instance tree and composing parent x local
 * at every "6419". Per top-level record, like scanVertexPositions - an
 * instance chain never crosses top-level records.
 *
 * A dimension connects to geometry INSIDE a placed component; its
 * connection reference names the vertex AND the instance holding it. The
 * vertex position is definition-local, so it must be lifted to world by the
 * instance's transform for the dimension to land where the author drew it.
 */
export declare function scanInstanceTransforms(top: TlvNode, world: Map<string, number[] | null>): void;
export declare const MAX_EXPANDED_INSTANCES = 50000000;
export declare function composeInstanceWorld(rootBuilder: GeometryBuilder, definitions: Map<number | string, ParsedDefinition>, world: Map<string, number[] | null>, maxVisits?: number): number;
export declare function assignVffAnnotations(modelData: Uint8Array, id2pos: Map<string, [number, number, number]>, rootBuilder: GeometryBuilder, defsDict: Map<number | string, ParsedDefinition>, worldDimensions?: RawDimension[], maxVisits?: number): number;
export declare function parseDimensions(modelData: Uint8Array, id2pos: Map<string, [number, number, number]>, instWorld: Map<string, number[] | null>): RawDimension[];
/**
 * Return the "0702" scenes node inside top's subtree, or null. Called per
 * top-level record; retaining the (small) 0702 subtree is the only thing
 * kept alive past the streaming loop.
 */
export declare function findPageNode(top: TlvNode): TlvNode | null;
/** The model's current view (`FA01` > `34BC`), or `null` without eye and target. */
export declare function parseViewCamera(fa01Payload: Uint8Array): ViewCamera | null;
/**
 * Scenes ("pages"). The 0702 node's payload nests 6D60 > 6D61 > one 7148
 * record per page:
 *
 * - 6F54 > 6F55 - page name (UTF-8)
 * - 714A > 34BC - camera: 34BD eye, 34BE target, 34BF up (3xf64, inches),
 *   34C4 field of view (degrees), 34C2 u8 = PERSPECTIVE flag (00 = parallel
 *   projection - calibrated against the bundled scene thumbnails: parallel
 *   plans/elevations carry 00 and their 34C3 visible height matches the
 *   thumbnail framing exactly, while perspective scenes carry 01 with a
 *   stale 34C3), 34C3 f64 = visible height when parallel (inches)
 * - 7150 - layers hidden in this page: (u8 length, var-int layer id) runs
 */
export declare function parsePages(node: TlvNode | null): RawPage[];
