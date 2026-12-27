import { TypedAttributeValue } from './blank-document';
import { ParsedDefinition, VffAttrValue } from './geometry';
import { type UnpaintedFacesMode } from './face-groups';
import { type ImageCodec } from './glb-textures';
import { ParseOptions } from './observability';
import { RawPage, RawDimension } from './pages-dimensions';
import { CurveArc, LooseEdgeRun } from './curves';
export type { CurveArc, LooseEdgeRun };
export interface SkpModel {
    version: string;
    definitions: Map<number, Definition>;
    /** The implicit top-level model definition: its `instances` are the
     * entities placed directly in the model (not inside any component/
     * group), and its `vertices`/`edges`/`faces` are geometry drawn directly
     * at the top level. Corresponds to .NET/Dart's `Root`/`root`. */
    root: Definition;
    layers: Layer[];
    /** The file's saved scenes, from VFF files and from classic pre-2021 files. */
    pages: Page[];
    /** The view the model was saved with (VFF `FA01` > `34BC`; in a classic
     * pre-2021 file, the document prefix's `CCamera`). SketchUp reopens the file
     * at this view whichever scene is selected, even when the scene was not
     * updated. `null` when absent. */
    camera: ViewCamera | null;
    /** Model-level linear dimensions with world-space endpoints (VFF
     * files). Legacy files surface text-only dimensions per definition
     * instead (`Definition.dimensions`). */
    dimensions: Dimension[];
    materials: Material[];
    materialsById: Map<number, Material>;
    styles: Style[];
    /** The colour SketchUp shows on the front side of a face with no paint on
     * that side, `[r, g, b]` 0-255: the model's current rendering options, which
     * is what SketchUp displays even when the style was changed and not saved
     * (so it can differ from every entry in {@link styles}). Read from 2021+
     * files and from classic files of SketchUp 4 to 2020; `null` when the file
     * does not give it (SketchUp 3). */
    faceFrontColor: [number, number, number] | null;
    /** The same for the back side of a face. */
    faceBackColor: [number, number, number] | null;
    /** Whether SketchUp's "Color by Tag" (`DisplayColorByLayer`) style setting is
     * enabled in the model's active rendering options. Read from 2021+ files and
     * from classic files of SketchUp 4 to 2020; `false` when off or when the
     * file does not give it (SketchUp 3). */
    colorByTag: boolean;
    /** The model's unit-system string (e.g. "Millimeter"), read from
     * meta/meta.dat in modern (VFF) files. null for legacy (pre-2021 MFC)
     * files, which carry no equivalent container, or when the tag isn't
     * found. */
    units: string | null;
    /** Every attribute dictionary attached to the model itself (Ruby's
     * `Sketchup::Model#attribute_dictionaries`), keyed by the dictionary's own
     * declared name, preserving native value types. Populated for both VFF
     * (2021+) and classic (pre-2021 MFC) files, and shared on `root.attributeDictionaries`. */
    attributeDictionaries: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
    /** How many top-level entities of a classic (pre-2021) file the reader
     * couldn't read. It keeps what it read before the first root record it
     * can't parse and drops that record and everything after it, so a nonzero
     * count means the model lost geometry, components, groups, text or
     * dimensions. Phantom entries the root count includes but the file never
     * writes are not counted. Always 0 for VFF files. */
    unreadRootEntities: number;
}
export interface SectionPlane {
    plane: [number, number, number, number];
    name: string;
    label: string;
    hidden: boolean;
    /** Explicit tag name, or empty string for the default tag (Layer0). */
    layer?: string;
}
export interface TextEntity {
    text: string;
    hidden: boolean;
    /** Explicit tag name, or empty string for the default tag (Layer0). */
    layer?: string;
    /** Anchor position in owner-local inches; null when unresolved. */
    point?: [number, number, number] | null;
    /**
     * Same stored 3-vector as `leader` in inches, or null when unresolved; kept
     * for compatibility (earlier OpenSKP writers stored `point + leader` here).
     */
    labelPoint?: [number, number, number] | null;
    /**
     * The leader as SketchUp stores it (the same stored value as `labelPoint`),
     * in inches, or null when unresolved. With a pushpin leader (`leaderType` 2)
     * it is the vector from `point` to the label, in owner-local space. With a
     * view-based leader (`leaderType` 1) it is in the saved camera's frame, `x`
     * to the right and `y` up on screen (`z` zero): the label is at
     * `point + x * right + y * up` independent of zoom or projection.
     */
    leader?: [number, number, number] | null;
    /** Normalized screen fractions (used when leaderType is 0). */
    screenPosition?: [number, number] | null;
    leaderType?: number;
    arrowType?: number;
    displayLeader?: boolean;
    /** ID of the material painted on the label (`Material.id`), which colors its
     * text and leader; null when it has SketchUp's default color. */
    materialId?: number | null;
}
/**
 * A linear dimension (SketchUp's Dimension tool).
 *
 * Both VFF (2021+) and legacy (pre-2021) readers expose owner-local geometry
 * and drawing properties on `root.dimensions` and `Definition.dimensions`;
 * `SkpModel.dimensions` also retains the world-space VFF compatibility list.
 */
export interface Dimension {
    /** The displayed text. Empty when the dimension shows its auto-computed
     * measured value (the caller formats `|b - a|`). */
    text: string;
    hidden: boolean;
    /** First measured point [x, y, z] in inches, or null when unresolved. */
    a: [number, number, number] | null;
    /** Second measured point. */
    b: [number, number, number] | null;
    /** Offset distance (inches) - how far the dimension line sits from the
     * a-b segment, along the in-plane perpendicular. */
    offset: number;
    /** Historical name: for a VFF dimension this is tag 5BCF, which is the plane NORMAL (SketchUp's SUDimensionLinearGetNormal equals it); for a legacy dimension this is the plane's X axis, or null. */
    planeX: [number, number, number] | null;
    /** Historical name: for a VFF dimension this is tag 5BD0, the plane's X axis; for a legacy dimension this is the plane normal, or null. */
    normal: [number, number, number] | null;
    /** Explicit offset vector (inches) for legacy or VFF dimensions constrained to a plane axis, preserving the side of the line independently of endpoint ordering, or null. */
    offsetVector?: [number, number, number] | null;
    /** Explicit tag name, or empty string for the default tag (Layer0). */
    layer?: string;
    /** ID of the material painted on the dimension (`Material.id`), which colors
     * its text and lines; null when it has SketchUp's default color. */
    materialId?: number | null;
}
/**
 * A construction/guide line (SketchUp's Construction Line tool). Read from
 * both legacy (pre-2021) and VFF (2021+) files.
 *
 * Stored internally (and here, unchanged) as a point + normalized
 * direction + two signed distance parameters along that direction marking
 * where the visible segment starts/ends - the same shape
 * `Sketchup::ConstructionLine`'s own `start`/`end`/`direction` properties
 * expose. A parameter magnitude of `1e30` means unbounded in that
 * direction (SketchUp draws this as an infinite guide line through
 * `point`) - `start`/`end` come back null in that case, matching the real
 * API returning `nil`.
 */
export interface ConstructionLine {
    /** A point on the line, in inches (world space) - matches the bounded
     * case's own `start`, or the anchor point given for an infinite line. */
    point: [number, number, number];
    /** The line's normalized direction vector. */
    direction: [number, number, number];
    /** The bounded segment's start point, or null if unbounded in this
     * direction. */
    start: [number, number, number] | null;
    /** The bounded segment's end point, or null if unbounded. */
    end: [number, number, number] | null;
    /** Name of the layer (tag) the guide is assigned to, or "" for the
     * default layer (Layer0). */
    layer?: string;
    /** Whether the guide itself is hidden. */
    hidden?: boolean;
}
/** A construction/guide point (SketchUp's Construction Point tool).
 * Legacy and VFF (2021+) files are both supported. */
export interface ConstructionPoint {
    /** The point's position, in inches (world space). */
    position: [number, number, number];
    /** Name of the layer (tag) the guide is assigned to, or "" for the
     * default layer (Layer0). */
    layer?: string;
    /** Whether the guide itself is hidden. */
    hidden?: boolean;
}
/** Bits of {@link Page.captureFlags}, named after SketchUp's public Ruby API
 * (`Sketchup::Page#use_camera?` and so on). */
export declare const PAGE_USE_CAMERA = 1;
export declare const PAGE_USE_RENDERING_OPTIONS = 2;
export declare const PAGE_USE_SHADOW_INFO = 4;
export declare const PAGE_USE_AXES = 8;
export declare const PAGE_USE_HIDDEN = 16;
export declare const PAGE_USE_HIDDEN_LAYERS = 32;
export declare const PAGE_USE_SECTION_PLANES = 64;
export declare const PAGE_USE_HIDDEN_GEOMETRY = 128;
export declare const PAGE_USE_HIDDEN_OBJECTS = 256;
/** Which properties a scene saves ("Properties to save" in SketchUp's Scenes
 * panel). `null` when the file doesn't say. */
export interface PageCaptureFlags {
    /** The u32 the file stores, a combination of the `PAGE_USE_*` bits. */
    captureFlags: number | null;
    /** The scene saves its camera ("Camera Location"), `0x001`. */
    useCamera: boolean | null;
    /** The scene saves its style ("Style and Fog"), `0x002`. */
    useRenderingOptions: boolean | null;
    /** The scene saves its shadows ("Shadow Settings"), `0x004`. */
    useShadowInfo: boolean | null;
    /** The scene saves the axes ("Axes Location"), `0x008`. */
    useAxes: boolean | null;
    /** The scene saves which layers it hides ("Visible Tags"), `0x020`. */
    useHiddenLayers: boolean | null;
    /** The scene saves the active section ("Active Section Planes"), `0x040`. */
    useSectionPlanes: boolean | null;
    /** The scene saves which edges and faces it hides ("Hidden Geometry"),
     * `0x080`, or `0x010` before SketchUp 2020.1. */
    useHiddenGeometry: boolean | null;
    /** The scene saves which groups and components it hides ("Hidden Objects"),
     * `0x100`, or `0x010` before SketchUp 2020.1. */
    useHiddenObjects: boolean | null;
}
/** The `use...` properties of a scene's {@link PageCaptureFlags.captureFlags}. */
export declare function pageCaptureFlags(captureFlags: number | null): PageCaptureFlags;
/** A saved scene (SketchUp's "Scenes" tabs; "pages" in the SDK). */
export interface Page extends Partial<PageCaptureFlags> {
    /** Scene name as shown on its tab. */
    name: string;
    /** Camera position [x, y, z] in inches, or null. */
    eye: [number, number, number] | null;
    /** Point the camera looks at, in inches. */
    target: [number, number, number] | null;
    /** Camera up vector. */
    up: [number, number, number] | null;
    /** Field of view in degrees (SketchUp default 35). */
    fov: number;
    /** True when the scene uses parallel (orthographic) projection; `fov`
     * still holds the stored perspective angle. */
    parallel: boolean;
    /** Visible height in inches when `parallel`. */
    orthoHeight: number;
    /** Names of the layers this scene hides. */
    hiddenLayers: string[];
    /** Persistent ids of the entities this scene hides (groups, component
     * instances, and edges or faces hidden as geometry), in file order. */
    hiddenEntityIds?: number[];
    /** True for the scene selected when the model was saved (at most one). */
    selected: boolean;
}
/** A view camera (VFF `34BC` record or classic prefix `CCamera`), as scenes and
 * the model's current view store it. */
export interface ViewCamera {
    /** Camera position [x, y, z] in inches. */
    eye: [number, number, number];
    /** Point the camera looks at, in inches. */
    target: [number, number, number];
    /** Camera up vector. */
    up: [number, number, number];
    /** Field of view in degrees (SketchUp default 35). */
    fov: number;
    /** True for parallel (orthographic) projection. */
    parallel: boolean;
    /** Visible height in inches when `parallel`. */
    orthoHeight: number;
}
export interface Definition {
    id: number;
    guid: string;
    name: string;
    vertices: Vertex[];
    edges: Edge[];
    faces: Face[];
    instances: Instance[];
    sectionPlanes: SectionPlane[];
    texts: TextEntity[];
    dimensions: Dimension[];
    constructionLines: ConstructionLine[];
    constructionPoints: ConstructionPoint[];
    /** The analytic arc of every curve that is one, keyed by curve id - the
     * {@link Edge.curveId} of the edges that form it. A curve that is not an
     * arc (a freehand or polygon curve) has no entry. */
    arcs: Map<number, ArcCurve>;
    isImage: boolean;
    /** True when SketchUp made this definition for a group rather than a
     * component (what its own API reports as `SUComponentType_Group`). Groups
     * and component instances are both `Instance` placements of a `Definition`;
     * this is the only thing that tells them apart. It comes from the file
     * itself - the definition kind in a 2021+ file, a flag in the definition
     * record in an older one - not from how often the definition is placed. */
    isGroup: boolean;
    alwaysFacesCamera: boolean;
    shadowsFaceSun: boolean;
    /** Native definition attribute dictionaries from VFF and classic pre-2021 files, preserving booleans, null and arrays. */
    attributeDictionaries: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
/**
 * Groups a definition's LOOSE edges (edges no face uses) into ordered
 * polyline runs, using the file's own `Edge#curve` (`Edge.curveId`) grouping.
 *
 * Returns `{ edgeIds, vertexIds, closed }` runs in the same order as
 * {@link buildInstancedScene}'s `curveResources`, so B-rep consumers working
 * directly with {@link parseSkp}'s typed model can resolve raw vertex/edge IDs.
 */
export declare function looseEdgeRuns(definition: Definition): LooseEdgeRun[];
export interface Vertex {
    id: number;
    x: number;
    y: number;
    z: number;
}
export interface Edge {
    id: number;
    v1Id: number;
    v2Id: number;
    soft: boolean;
    smooth: boolean;
    hidden: boolean;
    /** Whether the edge casts shadows (`D307` bit `0x02` in 2021+ files,
     * `CDrawBase` byte 3 in SketchUp 4–2020 classic files; `true` when absent
     * or in files older than SketchUp 4). */
    castsShadows: boolean;
    /** SketchUp's own `Edge#curve` grouping: the id of the Curve this edge
     * belongs to, or null when it belongs to none. Edges sharing a `curveId`
     * were drawn as one continuous multi-segment line or arc; if the curve is
     * an arc, {@link Definition.arcs} has it under the same id. */
    curveId?: number | null;
    /** Native persistent ID; 0 when absent. */
    persistentId?: number;
    /** Name of the layer (tag) this edge is assigned to, or `""` when the edge
     * carries no explicit layer reference. */
    layer?: string;
}
/**
 * The analytic arc behind a curve: SketchUp's own `ArcCurve`.
 *
 * A curve SketchUp drew as an arc or a circle is a run of straight edges
 * ({@link Edge.curveId}) and also this exact description. The arc is the set
 * of points `center + cos(t) * xAxis + sin(t) * yAxis` for `t` from
 * `startAngle` to `endAngle`. For a circle `xAxis` and `yAxis` are
 * perpendicular and both of length `radius`; an arc scaled non-uniformly keeps
 * its arc identity and stores an affine image of a circle, where they are not
 * (then `radius` is the length of `xAxis` only). Arcs and circles that bound a
 * face are arcs too. Lengths are in the model's units (inches), in the
 * definition's local space, like {@link Vertex.x}.
 */
export interface ArcCurve {
    center: [number, number, number];
    /** Unit normal of the arc's plane. */
    normal: [number, number, number];
    /** Vector from the centre to the arc's start (length = radius). */
    xAxis: [number, number, number];
    /** `normal x xAxis`. */
    yAxis: [number, number, number];
    /** Start parameter in radians. */
    startAngle: number;
    /** End parameter in radians. A full circle has `endAngle === startAngle`
     * in a classic (pre-2021) file and `startAngle + 2 pi` in a 2021+ file;
     * {@link ArcCurve.isFullCircle} covers both. */
    endAngle: number;
    /** Length of `xAxis`. */
    radius: number;
    isFullCircle: boolean;
}
export interface Face {
    id: number;
    loops: CoEdge[][];
    normal: [number, number, number];
    /** Material of the face's FRONT side, or null. */
    materialId: number | null;
    /** Material of the face's BACK side, or null. */
    backMaterialId: number | null;
    /**
     * Per-face texture mapping for a positioned / photo-fitted texture
     * (SketchUp's pins), or null when the texture is untouched (default
     * projection applies). A 9-element array: a 3x3 row-major matrix mapping
     * texture space -> face plane. To compute the UV of a point p (inches):
     *
     * 1. Plane basis from the face normal n: xr = normalize(Z x n),
     *    yr = n x xr (for a vertical n: xr = X, yr = +-Y by the sign of n.Z).
     * 2. uvq = [p.xr, p.yr, 1] @ inv(M) (row-vector convention).
     * 3. u = uvq[0]/uvq[2] / tileW, v = uvq[1]/uvq[2] / tileH with the
     *    material texture's tile size in inches.
     *
     * When the texture is untouched (null), the default is
     * u = (p.xr)/tileW, v = (p.yr)/tileH. Distorted (4-pin) mappings are
     * projective: uvq[2] != 1.
     */
    uvTransform: number[] | null;
    /** Same for the face's back side, or null. */
    uvTransformBack: number[] | null;
    /** The texture is PROJECTED (e.g. the Add Location terrain drape): its
     * UVs run in the projection plane's frame, not the face frame. */
    uvProjected: boolean;
    /** Same for the face's back side. */
    uvProjectedBack: boolean;
    /** Whether the face is hidden (SketchUp's "Hide" on this specific face,
     * not a layer/tag visibility toggle). */
    hidden: boolean;
    /** Native persistent ID; 0 when absent. */
    persistentId?: number;
    /** Name of the layer (tag) this face is assigned to, or `""` when the face
     * carries no explicit layer reference (default layer). */
    layer?: string;
    attributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
/**
 * Whether SketchUp itself would DRAW this edge.
 *
 * SketchUp hides three kinds of edge: `hidden` (explicitly hidden), and
 * `soft`/`smooth` (the smoothing flags that make a faceted surface read as
 * curved). The last two are why a rounded model carries far more edges
 * than it appears to: every curve is triangles stitched together by edges
 * that exist to define the shape and are never shown.
 *
 * The flags are parsed and exposed on {@link Edge}, but nothing in this
 * library acts on them - an edge-consuming consumer (a wireframe or
 * hidden-line renderer built on {@link parseSkp} output) has to make the
 * call itself, and `edge.soft || edge.smooth || edge.hidden` is not
 * obvious as "SketchUp does not draw this" unless you already know the
 * format. Hence this helper.
 *
 * Measured across this repository's fixtures, 27.3% of edges are
 * non-drawable on aggregate - but that ranges from 0.2% on a mostly-flat
 * model to 66.1% on a curved-surface one, so the saving is concentrated
 * exactly where geometry is heaviest.
 *
 * ```ts
 * const model = parseSkp(buffer);
 * const visible = model.root.edges.filter(isDrawableEdge);
 * ```
 */
export declare function isDrawableEdge(edge: Pick<Edge, 'soft' | 'smooth' | 'hidden'>): boolean;
export interface CoEdge {
    edgeId: number;
    orientation: number;
}
/** A placed instance (component or group) inside a Definition's own instance list. */
export interface Instance {
    id?: number | null;
    name: string;
    refIdx: number;
    guid: string;
    matrix: number[];
    /**
     * Material painted onto the instance itself (SketchUp's "paint the
     * component"), or null. Faces inside the placed definition whose own
     * Face.materialId is null inherit this material - consumers must resolve
     * that inheritance themselves, like the official SDK does on export.
     */
    materialId: number | null;
    /** Whether the instance itself is hidden (SketchUp's "Hide" on this
     * specific component/group placement, not a layer/tag visibility
     * toggle). */
    hidden: boolean;
    /** This instance's own explicit layer override, or `''` when it has
     * none (sits on default `Layer0`). An instance without an explicit
     * override inherits its *placement's* layer, which can only be resolved
     * once the scene graph is flattened - see `buildScene`'s
     * `InstanceNode.layer` for that resolved value. Resolved for both legacy
     * (pre-2021 MFC) and modern 2021+ (VFF `D007 > D207`) files. */
    layer: string;
    /** Arbitrary key/value dynamic attributes (`dynamic_attributes`) attached
     * directly to this instance (SketchUp's Dynamic Components), or `{}`.
     * Populated for both legacy (pre-2021 MFC) and modern 2021+ (VFF `6419`)
     * files; full resolved scene-graph properties are also exposed on
     * `buildScene`'s `InstanceNode.properties`. */
    properties: Record<string, string>;
    isGroup?: boolean;
    attributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
export interface Layer {
    name: string;
    color: {
        r: number;
        g: number;
        b: number;
    };
    /** Whether the layer's visibility is switched off. */
    hidden: boolean;
    /** Name of the tag's line style (e.g. `"Dash"`, `"Dot"`), or `""` when the tag has no line style. */
    lineStyle: string;
    attributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
/** A material's texture image, extracted from the SKP container. */
export interface Texture {
    filename: string;
    width: number;
    height: number;
    data: Uint8Array | null;
    /** Stored `<mat:texture avgColor="...">` RGBA `(0..255)` in 2021+ files when present. */
    avgColor?: [number, number, number, number] | null;
}
/** One `<sty:item>` of a style (`style.xml` or classic `CSkpStyle`). */
export interface StyleItem {
    type: number;
    value: string;
}
/** A rendering style bundled in the file (SketchUp's Styles browser). */
export interface Style {
    name: string;
    description: string;
    frontColor: [number, number, number] | null;
    backColor: [number, number, number] | null;
    items: Record<number, StyleItem>;
    folder: string;
    active: boolean;
    workingCopy: boolean;
    modified: boolean;
}
export interface Material {
    name: string;
    color: {
        r: number;
        g: number;
        b: number;
        a: number;
    };
    transparency: number;
    id: number | null;
    texture: Texture | null;
    colorized: boolean;
    colorizeType: number;
    attributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    typedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
}
export interface InstanceNode {
    name: string;
    /** Whether `name` is a synthetic fallback (SketchUp's own internal
     * index, e.g. "Component_5") rather than a real name from the source
     * file - see InstancedNode.nameIsGenerated (instanced.ts) for the full
     * fallback-order rationale; both resolve a node's display name
     * identically. */
    nameIsGenerated: boolean;
    definitionName: string;
    layer: string;
    positionMm: [number, number, number];
    properties: Record<string, string>;
    /** Every OTHER attribute dictionary this instance carries, keyed by the
     * dictionary's own name, values stringified the same way `properties`
     * already is - `properties` stays exactly SketchUp's own Dynamic
     * Components data (`dynamic_attributes`) for backward compatibility;
     * third-party plugins (BIM/steel-detailing tools, etc.) commonly attach
     * their own richer per-instance data under their own dictionary name
     * instead, which this project never surfaced before (openskp#285). */
    attributeDictionaries: Record<string, Record<string, string>>;
    /** Every attribute dictionary on the Definition this node places,
     * stringified (including `dynamic_attributes`, where Dynamic Component
     * formulas and option definitions live). Empty on the synthetic ROOT node. */
    definitionAttributeDictionaries: Record<string, Record<string, string>>;
    /** Real SketchUp instance GUID (VFF/2021+ files only), or `''` when the
     * source file has none - see InstancedNode.guid (instanced.ts). */
    guid: string;
    children: InstanceNode[];
}
export interface MeshMetadata {
    name: string;
    definitionName: string;
    layer: string;
    positionMm: [number, number, number];
    /** Metres, Y-up, float64: the offset this mesh's stored positions are
     * relative to. Add it back to get world space. See {@link GlbPrimitive.origin}. */
    origin?: [number, number, number];
    properties: Record<string, string>;
    /** See InstanceNode.attributeDictionaries. */
    attributeDictionaries: Record<string, Record<string, string>>;
    path: string;
}
/** One triangulated, world-space mesh: all faces (or, for a face whose
 * front/back colors genuinely differ, all *one side* of those faces)
 * sharing a single resolved color from one flattened scene-graph position.
 * Ready to hand straight to a GLB/glTF exporter or any other renderer. */
export interface GlbPrimitive {
    /** Flat [x, y, z, x, y, z, ...] vertex positions, in metres, Y-up, relative to {@link origin}.
     * Add `origin` (or call {@link worldPositions}) for world coordinates. */
    positions: Float32Array;
    /** Flat [x, y, z, ...] vertex normals, matching `positions` 1:1. */
    normals: Float32Array;
    /** Flat [u, v, u, v, ...] texture coordinates, matching `positions` 1:1.
     * Computed from each source face's `uvTransform` (or the default
     * face-plane projection when a face has none) - see `Face.uvTransform`'s
     * docs for the formula. A vertex shared by two faces that disagree on UV
     * is split, since indexed glTF meshes need position/normal/uv aligned
     * per vertex. Faces with a PROJECTED texture (terrain-drape textures,
     * e.g. Add Location) still use the face-plane formula here, since the
     * real projection-plane basis isn't captured in the parsed data - their
     * UVs will be approximate. */
    uvs: Float32Array;
    /** Triangle vertex indices into `positions`/`normals`/`uvs` (3 per
     * triangle). */
    indices: Uint32Array;
    /** Triangle offsets for separately emitted back sides. A primitive can mix
     * front and back triangles when they share a material; their front
     * counterparts are still present. */
    backTriangles?: Uint32Array;
    /** Index into `gltfMaterials` for this primitive's resolved color. */
    materialIndex: number;
    /** Matches the corresponding key in `SkpScene.meshIndex`. */
    geomName: string;
    /** `true` for the back copies of faces with no paint on either side (the
     * front copies sit in another primitive). They exist only to show the
     * model's back face colour from behind; see {@link SkpScene.surfacePrimitives}. */
    unpaintedBack?: boolean;
    /** Metres, Y-up, float64: the offset {@link positions} is stored relative to.
     * Non-zero only for meshes whose bounds centre sits further than
     * {@link MESH_ORIGIN_THRESHOLD_M} from the world origin (openskp#834). */
    origin?: [number, number, number];
}
/** Threshold (metres) beyond which meshes are stored relative to a per-mesh
 * float64 origin so float32 vertex buffers keep millimetre precision (openskp#834). */
export declare const MESH_ORIGIN_THRESHOLD_M = 100;
/** Round to nearest integer with ties-to-even (matching Python's `round()`), normalizing -0 to 0. */
export declare function roundHalfEven(v: number): number;
/** Compute the float64 per-mesh origin (Y-up metres) from float64 Y-up metre vertices. */
export declare function computeMeshOrigin(worldVerts: readonly [number, number, number][]): [number, number, number];
/** Return *prim*'s vertex positions with its per-mesh origin added back (float64
 * when non-zero; returns `prim.positions` unchanged when the origin is zero). */
export declare function worldPositions(prim: GlbPrimitive): Float32Array | Float64Array;
/**
 * The result of baking a parsed file's placed instances into a flat,
 * world-space 3D scene: every instance's geometry triangulated and
 * transformed into its final position, ready for rendering or GLB export.
 *
 * This is deliberately a *separate*, opt-in step from {@link SkpModel} -
 * for a file with many repeated instances, baking the scene can produce far
 * more data than the file's raw (per-definition, un-instanced) geometry, so
 * callers who only need the raw model data never pay for it.
 */
/**
 * Axis-aligned bounds of a scene's geometry, in the same frame as the
 * vertex data it summarises: metres, glTF Y-up.
 */
export interface SceneBounds {
    min: [number, number, number];
    max: [number, number, number];
    /** `max - min` per axis. The model's overall size, which is what a
     * catalogue listing or a fit-to-view camera actually wants. */
    size: [number, number, number];
    /** Midpoint of `min` and `max`. */
    center: [number, number, number];
}
/** Metadata for one run of *loose* edges (edges no face uses), in world-space
 * metres in glTF's Y-up frame. */
export interface CurveSetMetadata {
    name: string;
    definitionName: string;
    layer: string;
    path: string;
    nameIsGenerated: boolean;
    pointsM: [number, number, number][];
    closed: boolean;
    arc: CurveArc | null;
    attributeDictionaries: Record<string, Record<string, string>>;
}
export interface SkpScene {
    /** The root of the world-space instance tree. */
    sceneHierarchy: InstanceNode;
    /** Metadata for every baked mesh, keyed the same as `glbPrimitives`'
     * `geomName`. */
    meshIndex: Record<string, MeshMetadata>;
    /** The actual triangulated mesh data, one entry per unique
     * (definition, resolved color) combination actually placed in the scene. */
    glbPrimitives: GlbPrimitive[];
    /** Loose-edge runs, one entry per chained polyline. Always populated by
     * {@link buildScene} (empty when all geometry is face-bounded or
     * `includeCurveSets` is `false`); optional so hand-constructed scene
     * literals for exporters do not need to supply it. */
    curveSets?: CurveSetMetadata[];
    /** {@link glbPrimitives} without the back copies of faces that have no paint
     * on either side: what single-colour surface exporters (STL, OBJ, PLY, DXF,
     * IFC) and triangle-counting callers use so every face appears once. Always
     * populated by {@link buildScene}; optional so hand-constructed scene
     * literals for exporters do not need to supply it. */
    surfacePrimitives?: GlbPrimitive[];
    /** glTF PBR material definitions referenced by `GlbPrimitive.materialIndex`.
     * A material whose source had a texture image carries a `baseColorTexture`
     * whose `index` points into {@link SkpScene.textures}.
     *
     * `pbrMetallicRoughness.baseColorFactor` is the SketchUp colour divided by
     * 255: sRGB, 0 to 1, not glTF's linear values, although the key has glTF's
     * name. Convert red, green and blue to linear before handing them to a
     * renderer that expects linear colours; alpha stays as it is. The GLB
     * exporters do that conversion themselves, so the files they write hold
     * linear colours. */
    gltfMaterials: unknown[];
    /** Axis-aligned bounds over every baked primitive, metres and Y-up, or
     * `null` when the scene has no geometry. Computed during the bake, so
     * reading it costs nothing extra - every consumer previously had to walk
     * the position buffers itself to get the model's size. */
    bounds: SceneBounds | null;
    /** The distinct texture images the placed materials use, deduplicated by
     * source bytes. Empty when nothing placed in the scene is textured.
     *
     * Kept out of `gltfMaterials` so a caller can decide whether to pay for
     * them: {@link toGLB} embeds these only when asked, since a model with a
     * handful of photographic textures is several times larger with them than
     * without. */
    textures: SceneTexture[];
    /** Number of top-level entities dropped when a classic (pre-2021) root
     * entity walk stopped early (`0` for complete classic files and VFF files).
     * Always populated by {@link buildScene}; optional so hand-constructed scene
     * literals for exporters do not need to supply it. */
    unreadRootEntities?: number;
    /** Saved scenes (SketchUp's "Scenes" tabs), identical to {@link SkpModel.pages}.
     * Camera `eye`, `target`, `up` and `orthoHeight` stay in SketchUp's native
     * Z-up frame and inches (unlike `glbPrimitives`, which are Y-up metres).
     * Always populated by {@link buildScene}; optional so hand-constructed scene
     * literals for exporters do not need to supply it. */
    pages?: Page[];
    /** Each layer's hidden/visible state by layer name, read from the parsed
     * file (`true` when hidden, `false` when visible). Always populated by
     * {@link buildScene}; optional so hand-constructed scene literals for
     * exporters do not need to supply it. */
    layerHidden?: Record<string, boolean>;
}
/** Options shared by {@link buildScene} and {@link buildInstancedScene}. */
export interface SceneOptions {
    /**
     * Bake loose edges (edges no face uses) into {@link SkpScene.curveSets} /
     * {@link InstancedScene.curveResources}. Defaults to `true`; pass `false`
     * to skip loose-edge chaining and arc solving.
     */
    includeCurveSets?: boolean;
    /**
     * Skip non-drawable loose edges (`hidden`, `soft`, or `smooth`, matching
     * {@link isDrawableEdge}) in {@link SkpScene.curveSets} and
     * {@link InstancedScene.curveResources}. Face-bounding edges are already
     * represented by face triangles and are not emitted as curves regardless.
     *
     * Off by default. Hidden faces, hidden loose edges, and hidden placements
     * are omitted by default regardless of this flag; see {@link includeHidden}.
     */
    respectEdgeVisibility?: boolean;
    /**
     * Also emit faces, loose edges, and (in {@link buildScene}) group/component
     * placements carrying SketchUp's own "Hide" flag. Off by default: SketchUp
     * does not draw them. In {@link buildInstancedScene}, hidden placements
     * always stay in {@link InstancedScene.sceneHierarchy} with `hidden: true`,
     * while hidden faces inside mesh resources and hidden loose edges inside
     * curve resources are omitted unless `includeHidden` is `true`. Tag (layer)
     * visibility is separate and unchanged ({@link SkpScene.layerHidden}).
     */
    includeHidden?: boolean;
    /**
     * Emit every face once, double-sided with its FRONT material, instead of
     * adding a reversed back-side copy when the face's two sides resolve to
     * different colours.
     *
     * For consumers that treat a face as one unoriented surface - modelers,
     * CAD and editing tools that rebuild topology from the mesh - where the
     * coincident reversed copy reads as a second face: it makes the shared
     * edges non-manifold and z-fights with the front. Back-side paint is lost.
     *
     * Off by default: a viewer wants each side's own colour.
     */
    frontSideOnly?: boolean;
    /**
     * Colour of a face side with no paint on it or on anything that contains it.
     * `'style'` (the default) is what SketchUp shows: the model's front face
     * colour on the front and its back face colour on the back
     * ({@link SkpModel.faceFrontColor} / {@link SkpModel.faceBackColor}). Where
     * the two differ, such a face is emitted as two single-sided sets and the
     * back one is marked `unpaintedBack`. `'tag'` gives both sides the colour of
     * the face's tag, in one double-sided set, as openskp did up to 1.6.0. A
     * file whose face colours cannot be read (SketchUp 3) always uses the tag
     * colour.
     */
    unpaintedFaces?: UnpaintedFacesMode;
    /**
     * Keep a texture that is not PNG or JPEG in {@link SkpScene.textures} and
     * {@link InstancedScene.textures} in its own format (`image/tiff`,
     * `image/gif`, `image/bmp`, `image/x-tga`, `image/webp`,
     * `image/vnd.adobe.photoshop`, `image/vnd.ms-dds`, `image/jp2`), instead of
     * leaving it out with a warning. Off by default because glTF carries only
     * PNG and JPEG.
     */
    originalTextures?: boolean;
    /**
     * Optional synchronous codec for decoding and re-encoding colorized JPEG
     * textures during scene building (colorized PNG textures are baked out of
     * the box via `fflate`).
     */
    imageCodec?: ImageCodec;
}
export type { UnpaintedFacesMode };
/** What the single-colour exporters write. Computed from `glbPrimitives`, so a
 * scene whose primitives a caller replaced or filtered exports those. */
export declare function getSurfacePrimitives(scene: SkpScene): GlbPrimitive[];
/**
 * Image type from the file's magic bytes. glTF only carries PNG and JPEG, so
 * anything else (TIFF from older SketchUp, say) reports null and the material
 * keeps its flat colour instead of embedding an image no viewer would read.
 */
export declare function sniffImageMime(data: Uint8Array): 'image/png' | 'image/jpeg' | null;
/** One texture image referenced by {@link SkpScene.gltfMaterials}. */
export interface SceneTexture {
    /** The image file's raw bytes, exactly as they were stored in the .skp. */
    data: Uint8Array;
    /** Sniffed from the bytes, not from `filename`: SketchUp records the
     * authoring machine's path, whose extension can disagree with the content.
     * `image/png` or `image/jpeg` unless built with `originalTextures: true`,
     * which also keeps `image/tiff`, `image/gif`, `image/bmp`, `image/x-tga`,
     * `image/webp`, `image/vnd.adobe.photoshop`, `image/vnd.ms-dds`, and
     * `image/jp2`. */
    mimeType: string;
    /** The material's texture path as recorded in the file. Informational: it
     * is usually an absolute path on the machine that authored the model. */
    filename: string;
}
/** Raw parsed data, source-agnostic (populated by either the VFF/ZIP path
 * in index.ts or the legacy MFC walker in legacy.ts), that
 * {@link buildModelFromParsed} turns into the final public
 * {@link SkpModel} - including scene-hierarchy resolution and GLB
 * primitive building, which both formats share. */
export interface ParsedRawData {
    version: string;
    /** The model's unit-system string (e.g. "Millimeter"), read from
     * meta/meta.dat. null for legacy files or when the tag isn't found. */
    units: string | null;
    layerColors: Map<string, [number, number, number]>;
    layerHidden: Map<string, boolean>;
    layerLineStyles?: Map<string, string>;
    layerAttributeDictionaries?: Map<string, Record<string, Record<string, VffAttrValue>>>;
    layerTypedAttributeDictionaries?: Map<string, ReadonlyArray<[string, Record<string, TypedAttributeValue>]>>;
    layerIdToName: Map<number, string>;
    pages: RawPage[];
    camera?: ViewCamera | null;
    dimensions: RawDimension[];
    materialIdToName: Map<number, string>;
    materialsMap: Map<string, Material>;
    materialsByFolder: Map<string, Material>;
    styles: Style[];
    faceColors?: [[number, number, number], [number, number, number]] | null;
    colorByTag?: boolean;
    modelAttributeDictionaries?: Record<string, Record<string, VffAttrValue>>;
    modelTypedAttributeDictionaries?: ReadonlyArray<[string, Record<string, TypedAttributeValue>]>;
    defsDict: Map<number | string, ParsedDefinition>;
    unreadRootEntities?: number;
}
export declare function buildModelFromParsed(parsed: ParsedRawData): SkpModel;
/** Face-plane basis vectors (xr, yr) for UV projection, from a face
 * normal. See `Face.uvTransform`'s docs for the recipe this implements.
 * Exported for create.ts, edit.ts and codegen.ts, which need the identical
 * basis a face's uvTransform is defined against. */
export declare function faceUvBasis(n: [number, number, number]): {
    xr: [number, number, number];
    yr: [number, number, number];
};
/** UV of point p (inches, local/object space) on a face with the given
 * plane basis, per-face uvTransform (or null for the default projection),
 * and material tile size (inches). Exported for edit.ts's own UV replay. */
export declare function computeFaceUv(p: [number, number, number], xr: [number, number, number], yr: [number, number, number], uvTransform: number[] | null | undefined, tileW: number, tileH: number): [number, number];
/**
 * Bake every instance actually placed in the model into world-space,
 * triangulated mesh data - SketchUp's component/group nesting fully
 * resolved and flattened, ready for a GLB export or any other renderer.
 *
 * This walks the *entire* placed scene graph, so for a file that reuses a
 * handful of definitions across many thousands of instances, the output
 * here can be far larger than the file's raw (un-instanced) geometry -
 * that's why it's a separate, opt-in step from {@link buildModelFromParsed}
 * rather than something every parse() pays for.
 */
export declare function buildSceneFromParsed(parsed: ParsedRawData, options?: ParseOptions & SceneOptions): SkpScene;
export declare function buildPagesFromRaw(parsed: ParsedRawData): Page[];
export declare function resolveMaterialFromMaps(matId: number | null | undefined, materialIdToName: Map<number, string>, materialsMap: Map<string, Material>, materialsByFolder: Map<string, Material>): Material | undefined;
