import { TlvNode } from './parser';
import { TypedAttributeValue } from './blank-document';
import { ParseOptions } from './observability';
import { EdgeFlagStore } from './edge-flags';
import { type VertexStore } from './vertex-store';
import { type EdgeStore } from './edge-store';
export interface GeometryBuilderInstance {
    persistentId?: string;
    offset: number;
    id?: number | null;
    refGuid: string;
    refIdx: number;
    name: string;
    matrix: number[];
    materialId: number | null;
    /** Layer ID this instance belongs to (D007 -> D207), or null. Internal -
     * used for scene-graph layer inheritance, not part of the public API. */
    layerId?: number | null;
    hidden?: boolean;
    isGroup?: boolean;
    children: TlvNode[];
    /** Dynamic Component properties precomputed for legacy (pre-2021 MFC)
     * instances (see legacy.ts's extractLegacyDynamicProperties) - VFF
     * instances don't set this, since their properties come from a lazy
     * D007/DC05 TLV walk over `children` instead (see model.ts). */
    properties?: Record<string, string>;
    /** Every attribute dictionary precomputed for legacy (pre-2021 MFC)
     * instances (see legacy.ts's extractLegacyAttributeDictionaries). */
    attributeDicts?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDicts?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
export interface GeometryBuilderFace {
    loops: {
        edgeId: number;
        orientation: number;
    }[][];
    normal: [number, number, number];
    materialId?: number | null;
    backMaterialId?: number | null;
    uvTransform?: number[] | null;
    uvTransformBack?: number[] | null;
    uvProjected?: boolean;
    uvProjectedBack?: boolean;
    hidden?: boolean;
    persistentId?: number;
    /** Layer ID this face belongs to (VFF D007 -> D207, or classic drawbase), or null. */
    layerId?: number | null;
    attributeDicts?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDicts?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
/** The analytic frame of a Curve that is one arc: the points
 * `center + cos(t) * xAxis + sin(t) * yAxis` for `t` from `startAngle` to
 * `endAngle`. */
export interface ArcFrame {
    center: [number, number, number];
    normal: [number, number, number];
    xAxis: [number, number, number];
    yAxis: [number, number, number];
    startAngle: number;
    endAngle: number;
}
export declare class GeometryBuilder {
    /** id -> [x, y, z]. Backed by a flat Float64Array rather than a Map of
     * boxed arrays: see vertex-store.ts for the memory rationale. */
    vertices: VertexStore;
    /** id -> [v1, v2]. Backed by flat typed arrays rather than a Map of
     * boxed pairs: see edge-store.ts for the memory rationale. */
    edges: EdgeStore;
    /** Edge id -> display flag byte (D307). Backed by a Uint8Array rather
     * than a Map: the value is one byte, and a Map entry costs ~30. */
    edgeFlags: EdgeFlagStore;
    /** Edge id -> layer entity id (VFF D207 or classic drawbase layer id). */
    edgeLayers: Map<number, number>;
    /** Edge id -> the entity id of the Curve the edge belongs to (SketchUp's
     * `Edge#curve`). Absent means the edge belongs to no curve. */
    edgeCurves: Map<number, number>;
    /** Legacy edge slot -> persistent id (undefined for VFF, where edge id is already persistent). */
    edgePids?: Map<number, number>;
    /** Curve id -> its analytic arc, for the curves that are arcs. */
    arcCurves: Map<number, ArcFrame>;
    faces: Map<number, GeometryBuilderFace>;
    instances: GeometryBuilderInstance[];
    sectionPlanes: {
        plane: [number, number, number, number];
        name: string;
        label: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
    }[];
    texts: {
        text: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
        point?: [number, number, number] | null;
        labelPoint?: [number, number, number] | null;
        leader?: [number, number, number] | null;
        screenPosition?: [number, number] | null;
        leaderType?: number;
        arrowType?: number;
        displayLeader?: boolean;
        materialId?: number | null;
    }[];
    dimensions: {
        text: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
        materialId?: number | null;
        a?: [number, number, number] | null;
        b?: [number, number, number] | null;
        offset?: number;
        planeX?: [number, number, number] | null;
        normal?: [number, number, number] | null;
        offsetVector?: [number, number, number] | null;
    }[];
    constructionLines: {
        point: [number, number, number];
        direction: [number, number, number];
        start: [number, number, number] | null;
        end: [number, number, number] | null;
        layerId?: number | null;
        hidden?: boolean;
    }[];
    constructionPoints: {
        position: [number, number, number];
        layerId?: number | null;
        hidden?: boolean;
    }[];
}
/** Convert 16 Windows-order GUID bytes into a canonical 32-char uppercase UUID. */
export declare function guidFromWindowsBytes(bytes: Uint8Array): string;
export interface ParsedDefinition {
    guid: string;
    name: string;
    isImage: boolean;
    isGroup?: boolean;
    alwaysFacesCamera: boolean;
    shadowsFaceSun?: boolean;
    attributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
    sectionPlanes?: {
        plane: [number, number, number, number];
        name: string;
        label: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
    }[];
    texts?: {
        text: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
        point?: [number, number, number] | null;
        labelPoint?: [number, number, number] | null;
        leader?: [number, number, number] | null;
        screenPosition?: [number, number] | null;
        leaderType?: number;
        arrowType?: number;
        displayLeader?: boolean;
        materialId?: number | null;
    }[];
    dimensions?: {
        text: string;
        hidden: boolean;
        layer?: string;
        layerId?: number | null;
        materialId?: number | null;
        a?: [number, number, number] | null;
        b?: [number, number, number] | null;
        offset?: number;
        planeX?: [number, number, number] | null;
        normal?: [number, number, number] | null;
        offsetVector?: [number, number, number] | null;
    }[];
    constructionLines?: {
        point: [number, number, number];
        direction: [number, number, number];
        start: [number, number, number] | null;
        end: [number, number, number] | null;
        layerId?: number | null;
        hidden?: boolean;
    }[];
    constructionPoints?: {
        position: [number, number, number];
        layerId?: number | null;
        hidden?: boolean;
    }[];
    builder: GeometryBuilder;
}
export declare function findChildTag(nodes: TlvNode[], target: string): TlvNode | null;
export declare function findAllNodesRec(nodes: TlvNode[], targetTag: string, results: TlvNode[]): void;
export declare function extractEntityId(node: TlvNode): number | null;
/**
 * Per-face texture-mapping matrices from a face's DC05 entity-info blob.
 *
 * A positioned / photo-fitted texture stores its mapping per face under
 * DC05 -> DD05 -> B136 -> B236 -> 1027 -> 1127 (front) / 1227 (back)
 * -> 1327 -> 1527: a 3x3 row-major matrix of f64 that maps
 * texture space -> face plane; consumers invert it to get UVs
 * (see the Face.uvTransform docs in index.ts for the exact recipe).
 *
 * Returns [front, back] - each a 9-element array of numbers, or null when
 * the face carries no positioned mapping on that side.
 */
export declare function extractUvTransforms(dc05Payload: Uint8Array): [number[] | null, number[] | null];
export declare function extractGeometryFromNodes(elements: TlvNode[], builder: GeometryBuilder, options?: ParseOptions): void;
export declare function collectLayers(nodes: TlvNode[], layerIdToName?: Map<number, string>, options?: ParseOptions, layerHidden?: Map<string, boolean>, layerStyles?: Map<string, number>, layerFolderToName?: Map<string, string>): Map<number, string>;
export declare function collectLineStyles(nodes: TlvNode[], lineStyles?: Map<number, string>): Map<number, string>;
export declare function collectDefs(nodes: TlvNode[], defsDict?: Map<number | string, ParsedDefinition>, options?: ParseOptions): Map<number | string, ParsedDefinition>;
/**
 * Extract Dynamic Component attribute key-value pairs from a D007 container node.
 *
 * Dynamic properties are stored in a nested TLV hierarchy under the DC05 tag:
 * - Container tags (DD05, B536, B136, B236, B336, B036, A438) wrap property sub-trees.
 * - Tag B636 contains the attribute key name (UTF-8 string).
 * - Tag AD38 contains the attribute value (UTF-8 string).
 */
export declare function extractDynamicProperties(d007: TlvNode, options?: ParseOptions): Record<string, string>;
export type VffAttrValue = string | number | boolean | [number, number, number] | [number, number, number, number] | VffAttrValue[] | null;
/**
 * Decode one A438-wrapped attribute value node into a native JS value.
 * A438 with no children is null; otherwise it has exactly one child
 * holding the value's own type tag. An unrecognized type tag (or a
 * payload of the wrong size for its tag) is left undecoded (returns
 * null) rather than guessed at - matching this project's standing rule
 * to never assume an unverified binary layout. Mirrors Python's
 * `_decode_vff_attr_value` exactly.
 */
export declare function decodeVffAttrValue(a438Node: TlvNode): VffAttrValue;
/**
 * Render an already-typed VFF attribute value as a string, matching
 * `extractDynamicProperties`'s pre-existing `Record<string, string>`
 * contract - mirrors Python's `_stringify_vff_attr_value` exactly.
 */
export declare function stringifyVffAttrValue(value: VffAttrValue): string;
/**
 * Extract EVERY attribute dictionary attached to a D007 container node,
 * keyed by the dictionary's own declared name (tag B436) rather than
 * merged into one flat dict - mirrors Python's
 * `_core.extract_attribute_dictionaries` exactly (openskp#254), decoding
 * every value type the format carries rather than only strings
 * (openskp#285) - see `decodeVffAttrValue` for the full type table this
 * project has ground-truthed.
 *
 * Each dictionary is a B436 (name) node immediately followed by a sibling
 * entries container (typically B536) holding that dictionary's own B636
 * (key name) / A438 (type-tagged value) pairs. Returns `{}` when the
 * entity carries no DC05 subtree at all.
 *
 * NOT the same view as `extractDynamicProperties` above, which flattens
 * every dictionary's entries into one bag regardless of which named
 * dictionary each pair came from - that established, if non-canonically-
 * named, contract is left untouched since real callers depend on it.
 */
export declare function extractAttributeDictionaries(d007: TlvNode, options?: ParseOptions): Record<string, Record<string, VffAttrValue>>;
/**
 * Every attribute dictionary on the entity whose direct children are `nodes`
 * (a component definition `7C15` or the model `F601`): reads only its direct
 * `8813` entity base -> `D007`, never child instances/faces/edges.
 */
export declare function entityAttributeDictionaries(nodes: TlvNode[], options?: ParseOptions): Record<string, Record<string, VffAttrValue>>;
export declare function isGenericDefinitionName(name: string): boolean;
/**
 * Look for a display-name override in any attribute dictionary the
 * instance carries OTHER than "dynamic_attributes" (SketchUp's own Dynamic
 * Components dictionary, already surfaced separately as `properties`) or
 * "SU_InstanceSet" - whichever third-party plugin wrote it (FrameBuilder's
 * "name", TechSteel's "label", etc.), same fallback order and exclusions
 * as Python's/C++'s own instanced_scene/scene name-resolution. Returns
 * `null` when no override is present.
 */
export declare function findNameOverride(attributeDicts: Record<string, Record<string, VffAttrValue>> | null | undefined): string | null;
export declare function reconstructLoopVertices(loop: {
    edgeId: number;
    orientation: number;
}[], edges: EdgeStore | Map<number, [number | null, number | null]>): number[];
export declare function parseMaterialXml(xmlText: string): {
    name: string;
    r: number;
    g: number;
    b: number;
    trans: number;
    colorized: boolean;
    colorizeType: number;
    hasTexture: boolean;
    textureFilename: string;
    xScale: number;
    yScale: number;
    avgColor: [number, number, number, number] | null;
    imagePath: string;
    imagePaths: string[];
    pbrPaths: string[];
    attributeDictionaries: Record<string, Record<string, VffAttrValue>>;
} | null;
/**
 * Parse a styles/*\/style.xml document: face colors live as signed-int32
 * ABGR variants under item id 2002 (front / default face color) and 2003
 * (back face color); the 4000-series items are background/sky/ground.
 * Viewers need them to shade unpainted faces the way SketchUp does.
 */
export declare function parseStyleXml(xmlText: string): {
    name: string;
    description: string;
    frontColor: [number, number, number] | null;
    backColor: [number, number, number] | null;
    items: Record<number, {
        type: number;
        value: string;
    }>;
} | null;
/**
 * Resolve a material's texture image bytes from the material files map
 * (the flat "filename -> bytes" view of the embedded ZIP).
 *
 * Lookup order:
 * 1. The entry named by `textureFilename`.
 * 2. `<mat:images><mat:image path>` (with or without leading `./`, in the same
 *    folder or another material's folder).
 * 3. Folder fallback: the first non-XML sibling in `materials/<folder>/`,
 *    excluding `thumbnail.*` and any file listed by `<mat:pbrMR>`.
 */
export declare function resolveTextureBytes(materialFiles: Record<string, Uint8Array>, xmlName: string, filename: string, imagePath: string | readonly string[], pbrPaths?: readonly string[]): {
    data: Uint8Array | null;
    filename: string;
};
export interface FaceLayerSummary {
    uniformLayer: string | null;
    hasUntaggedFace: boolean;
}
/**
 * Summarize a definition's face layers once per definition: `uniformLayer` is
 * set only when every face of the definition has the same tag (other than
 * `Layer0`); `hasUntaggedFace` records whether at least one face has no
 * explicit non-`Layer0` tag.
 */
export declare function summarizeFaceLayers(builder: GeometryBuilder, layerIdToName: Map<number, string>): FaceLayerSummary;
