/**
 * Create new legacy-format (v17) `.skp` files from scratch.
 *
 * Ported from Python's `openskp.create` (`packages/python/src/openskp/create.py`)
 * - a genuine, from-scratch binary writer for the same MFC `CArchive`
 * object-stream format `legacy.ts` reads, built by inverting that reader's
 * own, already-proven decoding logic (the class-ref/back-ref protocol,
 * entity preambles, drawbase records) and constructing the empty SketchUp
 * 2017 document in code via `blank-document.ts`. No SketchUp SDK is called
 * at runtime and no SDK-written file or byte blob is bundled; this module
 * never links against or shells out to any proprietary library.
 *
 * **Scope (deliberately limited for this first version, matching Python's
 * own):** faces built directly from vertex coordinates, sharing vertices
 * and edges automatically wherever coordinates coincide exactly.
 * Solid-color and PNG/JPEG/TIFF-textured materials, named layers, reusable
 * component definitions with multiple positioned instances, and groups
 * are all supported. A definition can nest instances (or group instances)
 * of another, already-closed definition inside its own body. A face's
 * texture can be explicitly positioned (scaled/rotated/sheared/offset,
 * independently per side) instead of the default planar projection, on a
 * face of any orientation. Component definitions, instances, and faces
 * can carry custom key/value metadata (the same mechanism SketchUp's own
 * "dynamic component" attributes use). Circular faces (`addCircle`) and
 * partial arcs (`addArc`) are genuine `CArcCurve` entities, and freeform
 * polylines (`addPolyline`) are genuine `CCurve` entities. Faces support
 * one or more holes. `autoTriangulate` fan-splits a non-planar polygon
 * into real, always-planar triangles instead of throwing.
 *
 * Coordinates are in **inches** - SketchUp's own native internal unit for
 * this era of the format. Every new file opens in OpenSKP's default 3D
 * perspective start view (`eye = (90, -120, 80)`, `target = (0, 0, 0)`,
 * `fov = 35°`).
 *
 * **Empty-document construction.** `buildBlankV17()` in `blank-document.ts`
 * synthesizes the entire classic v17 empty document field by field in code
 * and returns both the serialized bytes and the named offsets and MFC
 * store-map slots where this module splices new records and renumbers
 * downstream object references.
 */
import { BlankDocument, TypedAttributeValue, attrArray, attrBool, attrByte, attrColor, attrDouble, attrFloat, attrInt32, attrLength, attrNull, attrPoint3d, attrShort, attrString, attrTime, attrVector3d, isTypedAttributeValue } from './blank-document';
export { attrArray, attrBool, attrByte, attrColor, attrDouble, attrFloat, attrInt32, attrLength, attrNull, attrPoint3d, attrShort, attrString, attrTime, attrVector3d, isTypedAttributeValue, };
export type { TypedAttributeValue };
export type Point3 = [number, number, number];
/** Row-major 3x3 matrix, 9 values: [m00,m01,m02, m10,m11,m12, m20,m21,m22]. */
export type Matrix3x3 = [number, number, number, number, number, number, number, number, number];
/** A (world point, (u, v)) correspondence for explicit texture positioning
 * - see `addFace`'s `frontUv`/`backUv` options. */
export type UvPair = [Point3, [number, number]];
/** An alternative to a hand-derived `matrix3x3` for the common case of a
 * pure rotation - see `_rotationMatrix3x3`. */
export interface Rotation {
    axis: Point3;
    angleRadians: number;
}
/** Custom key/value metadata value - the same mechanism SketchUp's own
 * "dynamic component" attributes use. A whole-number value within signed
 * 32-bit range is stored as a compact int32; any other number (including
 * a large integer, matching what Python's writer would reject as an
 * out-of-range `int`) is stored as a float64. TypeScript has no
 * runtime-visible int/float distinction the way Python does, so unlike
 * Python's writer (which raises for an out-of-range `int` rather than
 * silently widening it) this widens instead - a deliberate, documented
 * judgment call. */
export type AttributeValue = string | number | TypedAttributeValue;
export type AttributeDict = Record<string, AttributeValue>;
/** Drawing properties for linear dimensions. */
export interface DimensionOptions {
    /** Layer slot (from `addLayer`); unset = Layer0. */
    layer?: number;
    hidden?: boolean;
    /** Text shown instead of the measured length (SketchUp's Dimension#text); empty = auto-computed measurement. */
    text?: string;
}
/** Drawing properties for section planes. */
export interface SectionPlaneOptions {
    /** Layer slot (from `addLayer`); unset = Layer0. */
    layer?: number;
    hidden?: boolean;
    locked?: boolean;
}
/** Text placement and drawing properties; point/leader are in owner-local inches. */
export interface TextOptions {
    layer?: number;
    hidden?: boolean;
    /** Zero with no screenPosition writes model text with a hidden leader (native type 2). */
    leaderType?: number;
    arrowType?: number;
    /** Normalized screen fractions for screen text; overrides leaderType. */
    screenPosition?: [number, number];
    /** Hide the leader without turning owner-local text into screen text. */
    displayLeader?: boolean;
}
/** Raised when a `.skp` file cannot be constructed. */
export declare class SkpWriteError extends Error {
    constructor(message: string);
}
export interface SetCameraOptions {
    up?: Point3;
    perspective?: boolean;
    fov?: number;
    orthoHeight?: number;
}
export interface AddSceneOptions extends SetCameraOptions {
    hiddenLayers?: Iterable<number>;
}
interface StoredScene {
    name: string;
    eye: Point3;
    target: Point3;
    up: Point3;
    perspective: boolean;
    fov: number;
    orthoHeight: number;
    hiddenLayers: number[];
}
/**
 * Growable byte buffer for the archive writers. A plain `number[]` costs
 * about 9 bytes of heap per file byte (one boxed element each) and
 * `toBytes()` then copied the whole archive twice more, so a 60 MB write
 * needed ~1.7 GB of transient heap. A `Uint8Array` that doubles on demand
 * keeps it at file size, with identical output.
 *
 * `push(...values)` is for the record writers' few-byte writes (a u32, an
 * f64, a string header). Whole buffers go through `append`: spreading a
 * large buffer into a call blows the engine's argument limit (~100k,
 * engine-dependent), the real bug the old `appendAll` loop existed to
 * avoid when `toBytes()` spliced multi-hundred-KB buffers together.
 */
declare class GrowableBytes {
    buf: Uint8Array;
    length: number;
    constructor(capacity?: number);
    private reserve;
    push(...values: number[]): void;
    append(src: ArrayLike<number>): void;
    /** The bytes written so far, without copying. */
    view(): Uint8Array;
}
/** Renumber the u16 archive slot-reference at `pos` by `shift`,
 * preserving the 0x8000 class-ref tag bit if the reference carries one.
 * Widens to the 6-byte escape form (same encoding
 * `newOfKnownClass`/`writeBackref` use, same `< 0x7FFF` boundary) if the
 * shifted slot would land at or past 0x7FFF - masking it back into 15
 * bits instead of widening would silently renumber it to the wrong slot,
 * corrupting whatever it points to. Returns the number of bytes the
 * field grew by (0 or 4). */
declare function shiftRef(buf: number[], pos: number, shift: number): number;
interface CurveParams {
    center: Point3;
    normal: Point3;
    xaxis: Point3;
    startAngle: number;
    endAngle: number;
    radius: number;
    numSegments: number;
}
/** Write-side mirror of legacy.ts's archive slot/class-ref bookkeeping -
 * emits the same MFC CArchive tag protocol (0xFFFF new-class,
 * 0x8000|slot short class-ref, plain u16 back-ref) that legacy.ts
 * decodes, inverted for writing. */
declare class ArchiveWriter {
    nextSlot: number;
    classSlot: Record<string, number>;
    nextPid: number;
    bytes: GrowableBytes;
    dimFontSlot: number | null;
    private dimFontPayload;
    constructor(nextSlot: number, classSlot: Record<string, number>, nextPid?: number, dimFontPayload?: Uint8Array);
    get length(): number;
    private alloc;
    private allocPid;
    private pushU8;
    private pushU16;
    private pushU32;
    private pushI16;
    private pushI32;
    private pushF32;
    private pushF64;
    private pushBytes;
    private pushZeros;
    private patchU32;
    newOfKnownClass(className: string, schema?: number): number;
    private writeNull;
    writeBackref(slot: number): void;
    private encodePid;
    preamble(pid?: number, realAttrs?: boolean): void;
    preambleWithRealAttrs(frontMatrix?: readonly number[], backMatrix?: readonly number[], attributeDicts?: ReadonlyArray<[string, AttributeDict]>, pid?: number): void;
    private validateSingleAttributeValue;
    /** Shares writeAttributeDict's own exact validation rules so a caller
     * can check every attribute dict a multi-part write will need BEFORE
     * that write starts mutating this.bytes. */
    validateAttributeEntries(entries: AttributeDict): void;
    private writeSingleAttributeValue;
    writeAttributeDict(dictName: string, entries: AttributeDict): void;
    /** Write one CFaceTextureCoords record. `frontMatrix`/`backMatrix` are
     * the 9-value row-major UV-to-world affine matrices from
     * uvMatrixForFace, or undefined for a side that isn't explicitly
     * positioned (written as identity). */
    writeFaceTextureCoords(frontMatrix?: readonly number[], backMatrix?: readonly number[]): void;
    private drawbase;
    private writeVertex;
    /** Write one CArcCurve record and return its slot - the shared
     * geometric-parameter object a circle/arc's straight CEdge segments
     * each carry a backref to. `xaxis` is the arc's own fixed 0-angle
     * reference direction (a unit vector times radius, in the plane
     * perpendicular to normal) - startAngle/endAngle are offsets from it. */
    writeArcCurve(p: CurveParams): number;
    /** Write one CCurve record and return its slot - a freeform polyline
     * curve grouping: a labeled set of already-straight CEdge segments,
     * with no geometric data of its own beyond how many edges share it. */
    writeCurve(numEdges: number): number;
    private writeStr;
    /** Write the first dimension/text's CSkFont record inline, or back-ref
     * the one already written earlier in this file - shared 1-per-file
     * state, same as create.py's own `_dim_font_slot`. */
    private writeDimFontRef;
    /** Add a FREE linear dimension between two explicit points (inches,
     * world space). `offset` is the dimension line's offset from the
     * measured segment, in inches (signed).
     *
     * The record layout is the byte-exact one the real SketchUp SDK writes
     * for free dimensions (generated via SketchUpAPI and harvested - see
     * docs/dimension-record-notes.md): connection type 1 with the point
     * stored inline in each connection block and null object refs. Free
     * dimensions render in any orientation; anchored (type 2) dimensions are
     * a future refinement. */
    writeDimension(p1: Point3, p2: Point3, offset?: number, offsetVector?: Point3, options?: DimensionOptions): void;
    /** Add a leader or screen text anchored at `point` (inches, owner-local),
     * with the label floating at `point + leader` and a leader line joining them. */
    writeText(text: string, point: Point3, leader?: Point3, options?: TextOptions): void;
    /** Add a construction/guide line (SketchUp's Construction Line tool).
     * Pass exactly one of `point2` (a bounded segment between `point` and
     * `point2`) or `direction` (an unbounded guide line through `point`).
     *
     * Ground truth (real SketchUp 2025, SDK/Ruby cross-checked against both
     * a v2020-downgrade save and a genuinely v17-native save): the record
     * stores a point + normalized direction + two signed distance
     * parameters along that direction marking the visible segment's
     * start/end. An unbounded direction is written as the real ±1e30
     * sentinel SketchUp itself uses. */
    writeConstructionLine(point: Point3, point2?: Point3, direction?: Point3, layer?: number, hidden?: boolean): void;
    /** Add a construction/guide point (SketchUp's Construction Point tool)
     * at `position` (inches, world space).
     *
     * Ground truth (real SketchUp 2025, SDK/Ruby cross-checked): a second,
     * always-zero 3-double block and a trailing zero byte follow the
     * position - reserved/unused, written as zero to match every real-file
     * sample seen. */
    writeConstructionPoint(position: Point3, layer?: number, hidden?: boolean): void;
    /** Add a section plane (SketchUp's Section Plane tool) through `point`
     * with the given `normal` (need not be unit length), matching
     * `Entities#add_section_plane([point, normal])`.
     *
     * Ground truth (real SketchUp 2025, SDK/Ruby cross-checked against a
     * genuinely v17-native save): the record is preamble + drawbase + the
     * plane as 4 doubles (a, b, c, d) satisfying a*x + b*y + c*z + d = 0 for
     * every point on the plane - the same implicit form
     * `Sketchup::SectionPlane#get_plane` returns (normal normalized,
     * d = -(normal . point)). A name/short-label pair can follow on v18+
     * saves per the reader (legacy.ts's readSectionPlane) - omitted here
     * since this writer only ever produces v17-tagged files, same scope as
     * writeDimension/writeText/writeConstructionLine. */
    writeSectionPlane(point: Point3, normal: Point3, options?: SectionPlaneOptions): void;
    writeScenes(scenes: readonly StoredScene[], ccameraSlot: number, rendering: ArrayLike<number>, shadow: ArrayLike<number>, styleObject: ArrayLike<number>): {
        firstSceneSlot: number;
        styleSlot: number;
        styleClassSlot: number;
    };
    /** Write one solid-color CMaterial record and return its slot. */
    writeMaterial(name: string, rgba: readonly [number, number, number, number], opacity?: number, attributeDicts?: ReadonlyArray<[string, AttributeDict]>): number;
    /** Write one image-textured CMaterial record (embedding `imageBytes`
     * verbatim inside a CDib sub-object) and return its slot. `subtype` is
     * CDib's image format tag (4 for PNG, 1 for JPEG).
     *
     * `appliedWidth`/`appliedHeight` both default to 1.0. Pass the
     * material's real-world tile size for a textured material used with
     * default (unpositioned) projection, to make the texture repeat at a
     * specific size instead of every 1 inch (real SketchUp writes the
     * material's own size here - a file authored in SketchUp Web carries
     * 8.0 x 16.0 for a brick) - the reader's own ground-truth-derived UV
     * formula divides a face's final UV by the material's applied
     * width/height, for a default-projected face exactly as much as a
     * positioned (`frontUv`/`backUv`) one.
     *
     * `appliedWidth` and `opacity` are appended after `appliedHeight`
     * (rather than sitting next to it, matching Python's ordering) so an
     * existing positional call passing `appliedHeight` as the 5th argument
     * keeps meaning what it always meant. */
    private static averageTextureRgba;
    writeTexturedMaterial(name: string, imageBytes: Uint8Array, texturePath: string, subtype: number, appliedHeight?: number, appliedWidth?: number, opacity?: number, attributeDicts?: ReadonlyArray<[string, AttributeDict]>): number;
    /** Write one CLayer record and return its slot. Ground truth shows
     * each top-level layer record contains a second, embedded pid - so
     * each layer consumes 2 pids, not 1. `withPids=false` (used only for
     * the layer a component definition embeds internally) omits both. */
    writeLayer(name: string, withPids?: boolean, hidden?: boolean, rgba?: readonly [number, number, number, number], attributeDicts?: ReadonlyArray<[string, AttributeDict]>): number;
    /** Write a CThumbnail with a default camera and no image - ground
     * truth shows the image itself is optional. */
    writeThumbnail(): void;
    /** Begin a CComponentDefinition record - everything up to (not
     * including) its internal entity list. Returns [definitionSlot,
     * countPatchPos]. */
    writeDefinitionHeader(attributeDicts?: ReadonlyArray<[string, AttributeDict]>): [number, number];
    /** Close out a CComponentDefinition record: relationship count, GUID,
     * name, timestamp, behavior flags, and a default thumbnail. */
    writeDefinitionTail(name: string, isGroup?: boolean, guid?: number[], alwaysFacesCamera?: boolean, shadowsFaceSun?: boolean): number;
    private writeInstanceLike;
    /** Write one CComponentInstance placing a copy of `definitionSlot` and
     * return how many new root-entity-list slots it consumed (always 1). */
    writeInstance(definitionSlot: number, name: string, translation?: Point3, matrix3x3?: Matrix3x3, instanceMaterial?: number, instanceLayer?: number, attributeDicts?: ReadonlyArray<[string, AttributeDict]>, hidden?: boolean): number;
    /** Write one CGroup placing a copy of `definitionSlot` - structurally
     * almost identical to writeInstance; the real differences are its
     * class name/schema and its attribute pointer: unlike CComponentInstance
     * (which always carries a real, if often empty, CAttributeContainer), a
     * group only gets one when `attributeDicts` is actually given - matching
     * writeFace's conditional pattern instead. A real production Group WITH
     * attributes (SketchUp 2020 export, ground truth) carries a genuine
     * CAttributeContainer at this exact schema; a never-attributed group
     * still correctly gets a null pointer either way (openskp#261). */
    writeGroup(definitionSlot: number, name: string, translation?: Point3, matrix3x3?: Matrix3x3, groupMaterial?: number, groupLayer?: number, attributeDicts?: ReadonlyArray<[string, AttributeDict]>, hidden?: boolean): number;
    /** Write one CImage placing `definitionSlot` (the quad + texture
     * material `addImage` built for it) - return contract matches
     * writeInstance/writeGroup (always 1).
     *
     * legacy.ts's image reader treats CImage as "instance-shaped": preamble,
     * drawbase, a definition back-ref, a 3x4 placement, a constant 1.0, a
     * source-path string, and a 16-byte GUID - field-for-field identical in
     * count and order to writeInstance's own
     * matrix3x3(9)+translation(3)+1.0(1)=13 f64s, name string, GUID. The
     * source-path string is always empty - ground truth shows real SketchUp
     * writes it empty too. No material argument - an Image entity isn't
     * painted a material the way a face or instance can be; its appearance
     * comes entirely from the definition's own textured face. */
    writeImage(definitionSlot: number, translation?: Point3, matrix3x3?: Matrix3x3, imageLayer?: number, hidden?: boolean): number;
    /** Write a chain of straight CEdge records connecting `points` in
     * order, sharing vertices/edges via `vertexSlots`/`edgeRegistry`.
     * `closed=true` also connects the last point back to the first.
     * Returns [edgeSlots, edgeSenses, newEntities]. At most one of
     * `curveParams`/`polylineNumEdges` should be given - ground truth
     * shows the shared curve object is declared inline as the FIRST
     * newly-declared edge's own "curve" field. */
    private writeEdgeChain;
    /** Write a partial (open) arc as a chain of straight CEdge records - no
     * face. Returns how many new root-entity-list slots were consumed. */
    writeArc(points: readonly Point3[], vertexSlots: Map<string, number>, edgeRegistry: Map<string, [number, number]>, curveParams: CurveParams, hiddenEdges?: boolean, softEdges?: boolean, smoothEdges?: boolean): number;
    /** Write independent edges without assigning a curve to the chain. */
    writeEdges(points: readonly Point3[], vertexSlots: Map<string, number>, edgeRegistry: Map<string, [number, number]>, options: AddPolylineOptions): number;
    /** Write a freeform polyline curve - a chain of straight CEdge records
     * connecting `points` in order, all sharing one CCurve grouping, no
     * face. Returns how many new root-entity-list slots were consumed. */
    writePolyline(points: readonly Point3[], vertexSlots: Map<string, number>, edgeRegistry: Map<string, [number, number]>, closed?: boolean, hiddenEdges?: boolean, softEdges?: boolean, smoothEdges?: boolean, layer?: number): number;
    /** Write one planar face and return how many new root-entity-list
     * slots it consumed (edges newly declared, plus the face itself).
     * `points` form a closed polygon in order (do not repeat the first
     * point). `holes`, if given, cuts out independent closed polygons,
     * each saved wound opposite to the outer boundary as SketchUp saves
     * it, whichever way it is passed -
     * ground truth (an SDK-authored window-in-a-wall face) shows a hole is
     * just another CLoop, distinguished only by its first flag byte (0
     * instead of 1). */
    writeFace(points: readonly Point3[], vertexSlots: Map<string, number>, edgeRegistry: Map<string, [number, number]>, faceMaterial?: number, faceLayer?: number, backMaterial?: number, hidden?: boolean, softEdges?: boolean, smoothEdges?: boolean, hiddenEdges?: boolean, frontUv?: readonly UvPair[], backUv?: readonly UvPair[], attributeDicts?: ReadonlyArray<[string, AttributeDict]>, curveParams?: CurveParams, holes?: ReadonlyArray<readonly Point3[]>): number;
}
/** Newell's method: sums a cross-product-like term over every edge
 * rather than reading the normal off just the first 3 points, so it
 * works for concave polygons too. */
declare function planeFromPolygon(points: readonly Point3[]): [number, number, number, number];
/** Same fit/tolerance planeFromPolygon uses, but returns a bool for "not
 * coplanar" instead of throwing - used by addFace's autoTriangulate to
 * decide whether a fan-triangulation fallback is even needed. */
declare function isCoplanar(points: readonly Point3[]): boolean;
export interface DocumentOptions {
    /** Native UnitsOptions values: inches=0, feet=1, mm=2, cm=3, metres=4, yards=5. */
    lengthUnit?: number;
    lengthPrecision?: number;
    /** Native style item IDs and scalar values (colors are packed ABGR uint32 values). */
    styleItems?: Record<number, number> | Map<number, number>;
}
export interface AddFaceOptions {
    material?: number;
    layer?: number;
    backMaterial?: number;
    hidden?: boolean;
    softEdges?: boolean;
    smoothEdges?: boolean;
    hiddenEdges?: boolean;
    /** Explicitly position the front side's texture instead of the
     * default planar projection: exactly 3 (point, (u, v)) pairs. */
    frontUv?: UvPair[];
    backUv?: UvPair[];
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
    /** Fan-triangulate a non-coplanar polygon instead of throwing. */
    autoTriangulate?: boolean;
    /** Closed polygons cut out of the face. Pass each wound either way: it
     * is saved wound opposite to the outer boundary, as SketchUp saves it. */
    holes?: Point3[][];
}
export interface AddCircleOptions {
    numSegments?: number;
    material?: number;
    layer?: number;
    backMaterial?: number;
    hidden?: boolean;
    frontUv?: UvPair[];
    backUv?: UvPair[];
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
}
export interface AddArcOptions {
    numSegments?: number;
    hiddenEdges?: boolean;
    softEdges?: boolean;
    smoothEdges?: boolean;
}
export interface AddPolylineOptions {
    closed?: boolean;
    /** Layer slot (from `addLayer`) for every edge of the polyline; unset = Layer0. */
    layer?: number;
    hiddenEdges?: boolean;
    softEdges?: boolean;
    smoothEdges?: boolean;
}
export type PolylineOptions = AddPolylineOptions;
export interface GuideOptions {
    layer?: number;
    hidden?: boolean;
}
export interface AddConstructionLineOptions extends GuideOptions {
    point2?: Point3;
    direction?: Point3;
}
export interface AddInstanceOptions {
    name?: string;
    translation?: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation;
    material?: number;
    layer?: number;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
    hidden?: boolean;
}
export interface AddImageOptions {
    translation?: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation;
    layer?: number;
    hidden?: boolean;
    /** Stored as-is in the image material's own texture-path field (SketchUp
     * shows it as the source file's original path); has no effect on the
     * embedded image bytes themselves. */
    texturePath?: string;
}
export interface AddGroupInstanceOptions {
    name?: string;
    translation?: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation;
    material?: number;
    layer?: number;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
    hidden?: boolean;
}
export interface AddMaterialOptions {
    opacity?: number;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
}
export interface AddTextureMaterialOptions {
    appliedWidth?: number;
    appliedHeight?: number;
    width?: number;
    height?: number;
    opacity?: number;
    filename?: string;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
}
export type TextureMaterialOptions = AddTextureMaterialOptions;
export interface AddLayerOptions {
    color?: readonly number[];
    hidden?: boolean;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
}
export interface CreateOptions {
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
}
export interface AddComponentDefinitionOptions {
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
    /** Canonical UUID: 32 hex digits or 8-4-4-4-12, case-insensitive. Empty/omitted creates a new identity. */
    guid?: string;
    isGroup?: boolean;
    alwaysFacesCamera?: boolean;
    shadowsFaceSun?: boolean;
}
export interface AddGroupOptions {
    name?: string;
    translation?: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation;
    material?: number;
    layer?: number;
    attributes?: AttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, AttributeDict]>;
    hidden?: boolean;
}
type GroupPlacement = [Point3, Matrix3x3 | undefined, number, number, ReadonlyArray<[string, AttributeDict]>, boolean];
/**
 * Accumulates one component/group definition's geometry. Construct via
 * `SkpBuilder.addComponentDefinition`/`SkpBuilder.addGroup`, not
 * directly - the build callback runs synchronously; use the returned
 * (already-closed) builder for `addInstance`.
 *
 * ```ts
 * const chair = builder.addComponentDefinition('Chair', (def) => {
 *   def.addFace([[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]]);
 * });
 * builder.addInstance(chair, { translation: [100, 0, 0] });
 * ```
 */
export declare class ComponentDefinitionBuilder {
    readonly slot: number;
    readonly name: string;
    /** @internal */
    _skp: SkpBuilder;
    private countPatchPos;
    private vertexSlots;
    private edgeRegistry;
    private newEntityCount;
    private closed;
    private groupPlacement?;
    /** @internal */
    _groupFlagPos?: number;
    private guidBytes;
    private isGroupFlag;
    private alwaysFacesCamera;
    private shadowsFaceSun;
    /** @internal */
    constructor(skp: SkpBuilder, slot: number, name: string, countPatchPos: number, groupPlacement?: GroupPlacement, guidBytes?: number[], isGroupFlag?: boolean, alwaysFacesCamera?: boolean, shadowsFaceSun?: boolean);
    private checkWritable;
    addFace(points: readonly Point3[], options?: AddFaceOptions): void;
    addCircle(center: Point3, normal: Point3, radius: number, options?: AddCircleOptions): void;
    addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options?: AddArcOptions): void;
    /** Join consecutive points without creating a curve. Existing edges keep their flags and layer. */
    addEdges(points: readonly Point3[], options?: AddPolylineOptions): void;
    addPolyline(points: readonly Point3[], options?: AddPolylineOptions): void;
    addConstructionLine(point: Point3, options?: AddConstructionLineOptions): void;
    addConstructionPoint(position: Point3, options?: GuideOptions): void;
    /** Add a section plane inside this component definition. */
    addSectionPlane(point: Point3, normal: Point3, options?: SectionPlaneOptions): void;
    /** Place one instance of another, already-closed component definition
     * inside this one - the same nesting real SketchUp supports.
     * `definition` must come from this same builder, and be a different,
     * already-closed definition (never `this`). */
    addInstance(definition: ComponentDefinitionBuilder, options?: AddInstanceOptions): void;
    /** Place another, already-closed component definition inside this one
     * as a *group* rather than a component instance. A nested group can't
     * be declared inline - build the group's geometry with a normal
     * `addComponentDefinition` first, then place it here. */
    addGroupInstance(definition: ComponentDefinitionBuilder, options?: AddGroupInstanceOptions): void;
    /** Add a FREE linear dimension between two explicit points (inches,
     * definition-local space). Pass a signed scalar `offset` or a 3D
     * `offsetVector` whose component perpendicular to `p1 -> p2` determines
     * the plane and side of the dimension line. */
    addDimension(p1: Point3, p2: Point3, offset?: number, options?: DimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, offsetVector: Point3, options?: DimensionOptions): void;
    /** Add owner-local leader or screen text, with optional tag and hidden state. */
    addText(text: string, point: Point3, leader?: Point3, options?: TextOptions): void;
    /** @internal called automatically once the defining callback (passed
     * to addComponentDefinition/addGroup) returns. */
    _close(): void;
}
/**
 * Accumulates geometry and writes it into a new legacy-format (v17)
 * `.skp` file. Construct via `create()`, not directly.
 */
export declare class SkpBuilder {
    private doc;
    private data;
    private materialInsertPos;
    private base;
    private layerCountPos;
    private origLayerCount;
    private layerInsertPos;
    private defCountPos;
    private origDefCount;
    private rootCountPos;
    private origRootCount;
    private tailPos;
    private scaffoldNextSlot;
    private scaffoldClassSlot;
    private dimFontPayload;
    private materialWriter;
    /** Every material registered so far, by name - populated by
     * addMaterial/addTextureMaterial as a side effect. */
    readonly materialsByName: Map<string, number>;
    /** @internal */
    readonly _appliedSizes: Map<number, [number, number]>;
    private materialCount;
    private layerWriterBase;
    private layerWriter;
    private layerWriterStart;
    /** Every layer registered so far, by name - populated by addLayer. */
    readonly layersByName: Map<string, number>;
    private layerCount;
    private scenes;
    private definitionWriterInstance;
    private definitionWriterStart;
    private definitionCount;
    private openDefinition;
    private pendingGroups;
    private geometryWriter;
    private vertexSlots;
    private edgeRegistry;
    private newEntityCount;
    private faceCount;
    private documentOptions;
    private modelGuid;
    /** First persistent id this builder hands out: the blank document's initial counter. */
    private pidStart;
    constructor(doc?: BlankDocument, preserveDocGuid?: boolean);
    /** The next free persistent ID: sections are written in order (materials,
     * layers, definitions, root geometry), each continuing where the previous
     * one stopped. */
    private nextPid;
    /** Set decimal display units and working/saved style values without scaling geometry. */
    setDocumentOptions(options: DocumentOptions): void;
    addMaterial(name: string, rgba: readonly number[], opacityOrOptions?: number | AddMaterialOptions): number;
    /** Register an image-textured material and return a handle to pass as
     * addFace's `material` option. Unlike Python's `add_texture_material`
     * (which reads a file path), this takes the image bytes directly - a
     * deliberate adaptation since this package targets the browser as well
     * as Node, where there's no universal way to read an arbitrary file
     * path. `texturePath`, if given, is stored as-is in the material
     * record (SketchUp shows it as the texture's original file path); it
     * has no effect on the embedded image bytes themselves.
     *
     * `appliedHeight`/`appliedWidth`, if given, are the applied size in
     * INCHES - how much model space one tile of the image covers. Both
     * default to 1.0. A texture applied without positioning carries no
     * per-face UV record, so this pair IS its mapping - and see
     * writeTexturedMaterial's own comment for why it matters even for
     * addFace's `frontUv`/`backUv` pinning (a positioned mapping still
     * divides by it). `appliedWidth` and `opacity` sit after `appliedHeight`
     * (not alongside it) so an existing positional call passing
     * `appliedHeight` as the 4th argument keeps meaning what it always
     * meant. */
    addTextureMaterial(name: string, imageBytes: Uint8Array, texturePath?: string, appliedHeight?: number, appliedWidth?: number, opacity?: number, options?: Omit<AddMaterialOptions, 'opacity'>): number;
    /** Register an image-textured material from PNG, JPEG, or TIFF bytes in
     * memory using an options object. An omitted `options.filename` stores
     * `name` plus `.png`, `.jpg`, or `.tif` according to the detected format. */
    addTextureMaterialBytes(name: string, imageBytes: Uint8Array, options?: AddTextureMaterialOptions): number;
    /** @internal Bind `"Layer0"` in `layersByName` to the scaffold's built-in `Layer0` slot (shifted by materials). */
    _registerBuiltInLayer0(): number;
    addLayer(name: string, options?: AddLayerOptions): number;
    /** @internal Reject a material/backMaterial option that isn't a handle
     * this builder's own addMaterial()/addTextureMaterial() actually
     * returned. Without this, a stray value - most commonly a layer handle
     * passed to the wrong option by mistake - gets written straight into
     * the file as a material reference: this project's own reader tolerates
     * the dangling reference silently, but real SketchUp rejects the whole
     * file as corrupt on open, with no indication of which call caused it. */
    _checkMaterialHandle(value: number | undefined, param: string): void;
    /** @internal Reject a layer option that isn't a handle this builder's
     * own addLayer() actually returned - see `_checkMaterialHandle` for why
     * this matters. */
    _checkLayerHandle(value: number | undefined, param?: string): void;
    private materialShiftedClassSlot;
    private layerShift;
    private postLayerClassSlot;
    /** Set the file/model UUID (also its identity when imported as a component).
     * Accepts 32 hex digits or 8-4-4-4-12, case-insensitive; invalid values throw
     * SkpWriteError; empty generates a new UUID. */
    setGuid(guid: string): void;
    private startDefinition;
    /** Start a new reusable component definition. `build` runs
     * synchronously; add geometry to the definition inside it (via
     * `.addFace` etc.) - the returned, already-closed builder can then be
     * passed to `addInstance` to place copies of it in the model.
     *
     * ```ts
     * const chair = builder.addComponentDefinition('Chair', (def) => {
     *   def.addFace([[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0]]);
     * });
     * builder.addInstance(chair, { translation: [100, 0, 0] });
     * ```
     *
     * Must be called before any addFace/addInstance call on the builder
     * itself - component definitions splice in after materials and
     * layers, before root-level geometry. */
    addComponentDefinition(name: string, build: (def: ComponentDefinitionBuilder) => void, options?: AddComponentDefinitionOptions): ComponentDefinitionBuilder;
    /** Start a new group. `build` runs synchronously; add geometry inside
     * it - the group is placed at `translation`/`matrix3x3` automatically
     * once `build` returns, unlike `addComponentDefinition` there is no
     * separate placement call.
     *
     * ```ts
     * builder.addGroup((table) => {
     *   table.addFace([[0, 0, 0], [30, 0, 0], [30, 30, 0], [0, 30, 0]]);
     * }, { name: 'Table', translation: [50, 0, 0] });
     * ``` */
    addGroup(build: (def: ComponentDefinitionBuilder) => void, options?: AddGroupOptions): ComponentDefinitionBuilder;
    private definitionShift;
    private postDefinitionClassSlot;
    /** Place one instance of `definition` (from addComponentDefinition,
     * already closed) in the model. `rotation`, if given, is an
     * alternative to `matrix3x3` for the common case of a pure rotation. */
    addInstance(definition: ComponentDefinitionBuilder, options?: AddInstanceOptions): void;
    /** Place one root-level `CGroup` referencing an already-closed `definition` and flag `definition` as a group. */
    addGroupInstance(definition: ComponentDefinitionBuilder, options?: AddGroupInstanceOptions): void;
    /** Place a SketchUp Image entity (File > Import > Image) - a picture
     * placed as its own object, distinct from painting a texture material
     * onto an ordinary face (an Image gets its own Outliner classification
     * and explode behavior a plain textured face doesn't).
     *
     * `width`/`height` size the image's quad in inches; the image covers it
     * edge to edge, undistorted regardless of the source file's own pixel
     * aspect ratio (get the ratio right yourself if that matters). Unlike
     * `addTextureMaterial`, this takes the image bytes directly (browser
     * compatibility - see addTextureMaterial's own note).
     *
     * ```ts
     * builder.addImage(photoBytes, 48, 36, {
     *   translation: [0, 0, 40],
     *   rotation: { axis: [1, 0, 0], angleRadians: Math.PI / 2 },
     * });
     * ```
     *
     * Must be called before any addLayer/addComponentDefinition/addGroup/
     * addFace/addInstance call - like addTextureMaterial (which this calls
     * internally to register the image itself), it needs a material, and
     * this writer's file format requires every material to be registered
     * before any geometry section begins.
     *
     * The image's quad and UV mapping are pinned explicitly (addFace's
     * `frontUv`), not left to the default per-material tile-size projection
     * - the read-side UV formula divides by the material's applied height
     * even for a pinned mapping, and addTextureMaterial's default height
     * (1.0) makes that division a no-op against this method's own 0..1
     * pins.
     *
     * ⚠️ Unlike every other entity this writer produces, CImage's exact
     * binary schema version (see IMAGE_SCHEMA) is a best-effort guess, not
     * calibrated against a real SketchUp-authored Image entity - none was
     * available. This project's own reader round-trips the result
     * correctly, but real SketchUp's acceptance of the file is unverified
     * beyond the Python port's own real-SketchUp test (placement/
     * orientation/texture all confirmed correct there - see CHECKLIST.md). */
    addImage(imageBytes: Uint8Array, width: number, height: number, options?: AddImageOptions): void;
    private ensureGeometryWriter;
    /** Add one planar face, defined by 3+ coplanar points (inches) forming
     * a closed polygon in order - do not repeat the first point. Vertices
     * and edges are automatically shared with previously-added faces
     * wherever a point's coordinates match exactly. */
    addFace(points: readonly Point3[], options?: AddFaceOptions): void;
    /** Add one circular face - a true SketchUp circle (editable by radius,
     * re-tessellatable), not `numSegments` disconnected straight edges. */
    addCircle(center: Point3, normal: Point3, radius: number, options?: AddCircleOptions): void;
    /** Add one partial (open) arc - a genuine SketchUp arc entity, edges
     * only, no face. `startAngle`/`endAngle` (radians) measure the sweep
     * from an arbitrary but fixed reference direction in the arc's plane. */
    addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options?: AddArcOptions): void;
    /** Join consecutive points without creating a curve. Existing edges keep their flags and layer. */
    addEdges(points: readonly Point3[], options?: AddPolylineOptions): void;
    /** Add one freeform polyline curve - a chain of straight edges grouped
     * into one genuine SketchUp "Curve" entity, no face. */
    addPolyline(points: readonly Point3[], options?: AddPolylineOptions): void;
    /** Add a FREE linear dimension between two explicit points (inches,
     * world space). `offset` is either a signed scalar distance in inches or
     * a 3D offset vector whose component perpendicular to `p1 -> p2`
     * determines the plane and side of the dimension line. See
     * ArchiveWriter.writeDimension for the record's ground truth. */
    addDimension(p1: Point3, p2: Point3, offset?: number, options?: DimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, offsetVector: Point3, options?: DimensionOptions): void;
    /** Add a leader or screen text anchored at `point` (inches, world space),
     * with the label floating at `point + leader` and a leader line joining them. */
    addText(text: string, point: Point3, leader?: Point3, options?: TextOptions): void;
    /** Add a construction/guide line (SketchUp's Construction Line tool).
     * Pass exactly one of `point2` (a bounded segment between `point` and
     * `point2`, matching `Entities#add_cline(p1, p2)`) or `direction` (an
     * unbounded guide line through `point`, matching
     * `Entities#add_cline(point, vector)`). See
     * ArchiveWriter.writeConstructionLine for the record's ground truth. */
    addConstructionLine(point: Point3, options?: AddConstructionLineOptions): void;
    /** Add a construction/guide point (SketchUp's Construction Point tool)
     * at `position` (inches, world space). See
     * ArchiveWriter.writeConstructionPoint for the record's ground truth. */
    addConstructionPoint(position: Point3, options?: GuideOptions): void;
    /** Add a section plane (SketchUp's Section Plane tool) through `point`
     * with the given `normal` (need not be unit length), matching
     * `Entities#add_section_plane([point, normal])`. See
     * ArchiveWriter.writeSectionPlane for the record's ground truth. */
    addSectionPlane(point: Point3, normal: Point3, options?: SectionPlaneOptions): void;
    /**
     * Add a scene (SketchUp's Scenes tabs; a "page" in the SDK): a named camera
     * plus the layers (tags) it hides. Captures everything (flags `0x7F`), keeps
     * insertion order, and selects the first scene without changing the model
     * start camera.
     */
    addScene(name: string, eye: Point3, target: Point3, upOrOptions?: Point3 | AddSceneOptions, maybeOptions?: AddSceneOptions): void;
    private serializeScenes;
    /** Return the finished file's bytes. */
    toBytes(): Uint8Array;
    /** Write the finished file to `path` (Node.js only). */
    save(path: string): void;
    /** @internal */
    _definitionWriter(): ArchiveWriter;
    /** @internal */
    _patchDefinitionCount(countPatchPos: number, count: number): void;
    /** @internal */
    _clearOpenDefinition(): void;
    /** @internal */
    _pushPendingGroup(comp: ComponentDefinitionBuilder, placement: GroupPlacement): void;
}
/**
 * Start building a new legacy-format (v17) `.skp` file from scratch.
 *
 * ```ts
 * const builder = create();
 * const red = builder.addMaterial('Red', [255, 0, 0]);
 * const roof = builder.addLayer('Roof');
 * builder.addFace([[0, 0, 0], [100, 0, 0], [100, 100, 0], [0, 100, 0]], { material: red, layer: roof });
 * builder.save('output.skp');
 * ```
 *
 * See this module's own docstring for the current scope and limitations
 * (no inline-declared nested groups; inches only).
 */
export declare function create(options?: CreateOptions): SkpBuilder;
/** @internal Exposed only for this package's own test suite - not part of
 * the public API (not re-exported from index.ts). Mirrors how Python's
 * test suite reaches into create.py's underscore-prefixed internals
 * directly via the module object (e.g. `create_module._ArchiveWriter`,
 * `create_module._shift_ref`) for the slot-0x7FFF boundary-encoding
 * tests specifically. */
export declare const _internal: {
    ArchiveWriter: typeof ArchiveWriter;
    GrowableBytes: typeof GrowableBytes;
    shiftRef: typeof shiftRef;
    planeFromPolygon: typeof planeFromPolygon;
    isCoplanar: typeof isCoplanar;
};
