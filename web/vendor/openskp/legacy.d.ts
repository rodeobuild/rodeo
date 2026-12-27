/**
 * Legacy (classic MFC) SketchUp .skp parser - SketchUp 3 to 2020 era.
 *
 * Pre-2021 .skp files are not VFF/ZIP containers: after the same UTF-16
 * header records, the body is one uncompressed MFC CArchive object stream
 * with a single global 1-based store map. This module walks that stream and
 * adapts the result to the same ParsedRawData shape that index.ts's VFF path
 * produces, so parseSkp() handles both eras transparently.
 *
 * Ported line-for-line from the Python implementation (openskp/legacy.py),
 * which was established by clean-room reverse engineering of real SketchUp
 * 2016/2017/2018 files, cross-validated against the same models re-saved as
 * VFF by SketchUp (exact face/edge counts, total area and bounding box
 * parity). See that module's docstring for the full list of format details
 * that differ from the public 2017 format notes.
 */
import { RawPage } from './pages-dimensions';
import { TypedAttributeValue } from './blank-document';
import { ArcFrame, GeometryBuilder, GeometryBuilderFace, GeometryBuilderInstance, VffAttrValue } from './geometry';
import { EdgeFlagStore } from './edge-flags';
import { type VertexStore } from './vertex-store';
import { type EdgeStore } from './edge-store';
import { ParsedRawData } from './model';
import { ParseOptions } from './observability';
export declare class LegacyParseError extends Error {
}
/**
 * Locates the count that follows a v20 filler record, given the offset the
 * bad count was read from. Pure byte logic, exported for tests; see
 * {@link retryCountAfterV20Filler} for how it is used.
 *
 * Returns the count and the offset just past it, or null when the bytes do
 * not match the filler layout.
 */
export declare function findCountAfterV20Filler(data: Uint8Array, countPos: number, limit: number, ar?: Archive): {
    count: number;
    next: number;
} | null;
/**
 * The SketchUp 2020 layout of a model with NO component definitions AND no root
 * entities. `findCountAfterV20Filler` cannot see it: behind the filler (an empty
 * string record, then 13 bytes of padding) the only count is the ROOT entity
 * count, and it is 0, which that search skips as "no count".
 *
 * Returns the offset of that root count (so the caller can put the cursor there
 * and read the zero), or null when the bytes are not that layout: the empty
 * string record has to sit within 12 bytes of `countPos`, and the 13 padding
 * bytes and the count behind it have to be all zero.
 */
export declare function findEmptyRootAfterV20Filler(data: Uint8Array, countPos: number): number | null;
/**
 * True when the bytes at `p` are an MFC class-ref to class `slot`. Mirrors
 * both encodings Archive.readObject decodes: the short 16-bit form
 * (0x8000|slot) and, for slots past 0x7fff, the big-tag escape (0x7fff
 * followed by a u32 of 0x80000000|slot).
 */
export declare function isClassRef(data: Uint8Array, p: number, slot: number): boolean;
/** Byte cursor, matching Python's `_R`. */
/** @internal exported for the dimension-path tests */
export declare class R {
    data: Uint8Array;
    pos: number;
    private view;
    constructor(data: Uint8Array, pos?: number);
    u8(): number;
    u16(): number;
    i16(): number;
    u32(): number;
    i32(): number;
    f32(): number;
    f64(): number;
    f64s(n: number): number[];
    raw(n: number): Uint8Array;
    peek(n: number): Uint8Array;
    peekU16(): number;
    utf16(): string;
    ctx(back?: number, fwd?: number): string;
}
type SlotEntry = ['class', string, number | null] | ['obj', string | null, any];
/** MFC CArchive store-map bookkeeping and object-graph walk, matching Python's `_Archive`. */
export declare class Archive {
    data: Uint8Array;
    ver: number;
    hasPid: boolean;
    r: R;
    slots: Map<number, SlotEntry>;
    classSlot: Map<string, number>;
    firstClassSlot: Map<string, number>;
    classSchema: Map<string, number>;
    currentClass: string | null;
    currentObjSlot: number | null;
    pids: Map<number, number>;
    nextSlot: number;
    walkBase: number;
    walkStart: number;
    readers: Record<string, (ar: Archive, r: R) => any>;
    currentLoop: number | null;
    inEntityList: boolean;
    seenLineStyle: boolean;
    layerSlots: Set<number>;
    burns: [number, number][];
    cumDelta: number;
    annotWatermark: number | null;
    burnStack: number[];
    rootStoppedEarly: boolean;
    unreadRootEntities: number;
    inlineStack: Set<number>[];
    onDefinitionDone: ((slot: number, def: any) => void) | null;
    prebuilt: Map<number, LegacyBuilder>;
    releasedSpans: [number, number][];
    clineTail: number | null;
    depth: number;
    constructor(data: Uint8Array, ver: number);
    alloc(entry: SlotEntry): number;
    readObject(r: R, expect?: string | null): [number | null, string | null, any];
    private newOfClass;
    private newObj;
    clayerRecordAt(at: number, unmatchedClassRef?: boolean): boolean;
    readClayerLineStyle(r: R): string;
    skipClayerColourExt(): void;
    skipClayerParentRef(selfSlot: number | null): void;
    collectTrailingLayers(slotsOut: number[] | null, layersOut: [number, any][] | null, unmatchedClassRef?: boolean): void;
    /** Map a FILE store-map index to the walker's numbering through the burn
     * bands. Returns the walker slot, or `null` when the reference points
     * INTO a band (a phantom, never-serialized connection point). */
    translateRef(slot: number): number | null;
    resolveEntityPid(fileSlot: number): number | null;
    /** The walker slot of the back-reference at the cursor, without moving
     * it; `null` when the next tag is anything else. */
    peekBackref(r: R): number | null;
    private backref;
}
/** Render an already-typed legacy attribute value (number, string, array,
 * or null) as a string, matching the string-valued Record<string, string>
 * contract the VFF path's extractDynamicProperties() produces. */
export declare function stringifyAttrValue(value: any): string;
/** Extract Dynamic Component attribute key/value pairs from a legacy
 * entity's already-parsed CAttributeContainer, or {} when the entity
 * carries no attribute container or no dynamic_attributes dictionary. */
export declare function extractLegacyDynamicProperties(attrs: any): Record<string, string>;
/** Extract every attribute dictionary attached to a legacy entity's
 * already-parsed CAttributeContainer, keyed by the dictionary's own
 * declared name. */
export declare function extractLegacyAttributeDictionaries(attrs: any): Record<string, Record<string, VffAttrValue>>;
export declare function extractLegacyTypedAttributeDictionaries(attrs: any): Array<[string, Record<string, TypedAttributeValue>]>;
/**
 * What follows a dimension connection ref (see readDimLinear):
 * [entity ref][u32 n1][n1 refs][u32 n2][n2 refs]. Returns
 * [ref, refs1, refs2].
 * @internal exported for the dimension-path tests
 */
export declare function connectionPaths(ar: Archive, r: R): [number | null, number[], number[]];
export declare function readDimLinear(ar: Archive, r: R): any;
/** @internal exported for the anchored-text tests */
export declare function readEntityList(ar: Archive, r: R, count: number, owner: string): [number, string | null, any][];
export declare const READERS: Record<string, (ar: Archive, r: R) => any>;
/** True when `data` is a classic (pre-2021) MFC-container .skp. */
export declare function isLegacy(data: Uint8Array): boolean;
export interface WalkResult {
    ar: Archive;
    root: [number, string | null, any][];
    layers: [number, any][];
    materials: [number, any][];
}
export declare function walk(data: Uint8Array): WalkResult;
/** Best-effort scan for CViewPage (scene) records in the file tail: name + hidden-layer slot ids
 * only, for the narrow flag combinations this reader understands (`0xC00`, `0xC20`), mirroring
 * Python's `legacy._scan_pages`.
 * @internal */
export declare function scanPages(data: Uint8Array, ar: Archive): RawPage[];
declare class LegacyBuilder {
    vertices: VertexStore;
    edges: EdgeStore;
    edgeFlags: EdgeFlagStore;
    faces: Map<number, GeometryBuilderFace>;
    instances: GeometryBuilderInstance[];
    sectionPlanes: GeometryBuilder['sectionPlanes'];
    texts: GeometryBuilder['texts'];
    dimensions: GeometryBuilder['dimensions'];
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
    edgeLayers: Map<number, number>;
    edgeCurves: Map<number, number>;
    edgePids: Map<number, number>;
    arcCurves: Map<number, ArcFrame>;
    pendingTexts: {
        idx: number;
        v: any;
    }[];
    pendingDimensions: {
        idx: number;
        v: any;
    }[];
}
export declare function parseLegacyToRaw(data: Uint8Array, options?: ParseOptions): ParsedRawData;
export {};
