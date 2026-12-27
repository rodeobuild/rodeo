import { ParseOptions } from './observability';
import { CurveArc } from './curves';
import { Page, SceneTexture, SceneOptions, SceneBounds, ParsedRawData } from './model';
/**
 * One reusable, DEFINITION-LOCAL triangulated mesh: the instanced
 * counterpart of {@link GlbPrimitive}, minus the world transform.
 *
 * Positions and normals stay in the definition's own local frame, so N
 * placements of the same definition share this one buffer set instead of
 * getting N transformed copies of it.
 *
 * Coordinates here are already converted to glTF conventions - metres,
 * Y-up - exactly like {@link GlbPrimitive}, so a consumer applies
 * {@link InstancedNode.matrix} (also glTF-space) and nothing else. The
 * SketchUp-space (inches, Z-up) values are never exposed on this type.
 */
export interface LocalPrimitive {
    /** Flat [x, y, z, ...] positions in DEFINITION-LOCAL space, metres, Y-up, relative to
     * the owning {@link InstancedMeshResource.origin} (already folded into placing nodes' matrices). */
    positions: Float32Array;
    /** Flat [x, y, z, ...] local-space vertex normals, matching `positions` 1:1.
     *
     * Local, i.e. NOT transformed by any instance matrix: normal
     * transformation is deferred to the consumer/renderer, which derives it
     * from the node transform the same way glTF requires (inverse-transpose
     * of the upper-left 3x3). That is what keeps non-uniform and mirrored
     * scales correct without baking a per-instance copy of the buffer. */
    normals: Float32Array;
    /** Flat [u, v, ...] texture coordinates, matching `positions` 1:1.
     * Identical to the baked path's, since UVs are computed in local space
     * and an instance transform never changes them. */
    uvs: Float32Array;
    /** Triangle vertex indices (3 per triangle). */
    indices: Uint32Array;
    /** Triangle offsets for separately emitted back sides. */
    backTriangles?: Uint32Array;
    /** Index into {@link InstancedScene.gltfMaterials}. */
    materialIndex: number;
    /** `true` for the back copies of faces with no paint on either side; see
     * {@link GlbPrimitive.unpaintedBack}. */
    unpaintedBack?: boolean;
}
/**
 * A definition's geometry, resolved for one specific rendering context and
 * ready to be referenced by any number of {@link InstancedNode}s.
 *
 * One SketchUp definition can yield MORE than one resource: the same
 * component painted with two different materials, or placed on two layers
 * with different fallback colours, renders differently and therefore needs
 * a separate variant. See {@link InstancedMeshResource.variantKey}.
 */
export interface InstancedMeshResource {
    /** Stable, deterministic id (`mesh_<n>`), assigned in first-encounter
     * order of the scene walk. Referenced by {@link InstancedNode.meshResourceId}. */
    id: string;
    /** The source definition's key in the parsed model (`'ROOT'` for
     * top-level loose geometry). */
    definitionId: number | string;
    definitionName: string;
    /** The rendering context that produced this variant - the effective
     * inherited material and layer fallback colour. Two placements sharing
     * this key share the resource; two that differ get separate variants.
     * Exposed for debugging and for callers that want to reason about why a
     * definition produced more than one resource. */
    variantKey: string;
    /** One entry per resolved material within the definition, mirroring the
     * baked path's per-(definition, colour) primitive split. */
    primitives: LocalPrimitive[];
    /** Metres, Y-up, float64: the offset this resource's stored positions are
     * relative to. Nodes placing it carry the same value in
     * {@link InstancedNode.meshOrigin}, and their matrix already includes it
     * (openskp#834). */
    origin?: [number, number, number];
}
/** One loose-edge run in definition-local space (metres, glTF Y-up). */
export interface LocalCurve {
    pointsM: [number, number, number][];
    closed: boolean;
    layer: string;
    arc: CurveArc | null;
}
/** A definition's loose edges, ready to be referenced by any number of
 * {@link InstancedNode}s - the loose-edge counterpart of
 * {@link InstancedMeshResource}. */
export interface InstancedCurveResource {
    id: string;
    definitionId: number | string;
    definitionName: string;
    curves: LocalCurve[];
    /** Metres, Y-up, float64: the offset the points (and arc points) are
     * relative to. Always the origin of the same definition's mesh resource,
     * because both are placed by one node matrix, which includes it. */
    origin?: [number, number, number];
}
/**
 * One placed node in the instanced scene graph.
 *
 * Carries the transform that places its {@link meshResourceId} (and its
 * whole subtree) into the scene, instead of that transform having been
 * baked into vertex data.
 */
export interface InstancedNode {
    /** The instance's own name, `''` when unnamed (`'ROOT'` for the root). */
    name: string;
    /** Whether `name` is a synthetic fallback (SketchUp's own internal
     * index, e.g. "Component_5") rather than a real name from the source
     * file - no attribute-dictionary name/label/code override, no explicit
     * instance name, and no non-generic definition name were found. Lets a
     * consumer (e.g. Fragments export) avoid presenting a placeholder as if
     * it were real data. Mirrors Python's/C++'s own field of the same name. */
    nameIsGenerated: boolean;
    definitionName: string;
    /** Effective layer, with SketchUp's inheritance already resolved. */
    layer: string;
    /** The layer the instance carries itself, absent when it has none and
     * {@link layer} is inherited from its parent. Tells apart a child that
     * inherits its parent's layer from one explicitly assigned the same
     * layer, which `layer` alone cannot. */
    ownLayer?: string;
    /**
     * This node's transform RELATIVE TO ITS PARENT, as a 16-element
     * column-major glTF matrix (metres, Y-up) - directly usable as a glTF
     * node `matrix`, or as THREE.Matrix4.fromArray().
     *
     * Relative, not absolute: a consumer composes the chain by walking the
     * tree, exactly as glTF and every scene graph already do. The root node's
     * matrix is the identity.
     *
     * This is the ONLY place an instance's placement lives - the geometry it
     * points at stays in definition-local space.
     */
    matrix: number[];
    /** Absolute world position in millimetres, SketchUp axes (Z-up), rounded
     * to 2 decimals - the same value, in the same frame, that the baked
     * path's `InstanceNode.positionMm` reports, so metadata comparisons
     * between the two APIs line up. */
    positionMm: [number, number, number];
    /** Dynamic Component attributes attached to this instance, or `{}`. */
    properties: Record<string, string>;
    /** See model.ts's InstanceNode.attributeDictionaries - every OTHER
     * attribute dictionary this instance carries, keyed by the dictionary's
     * own name (openskp#285). */
    attributeDictionaries: Record<string, Record<string, string>>;
    /** Real SketchUp instance GUID (VFF/2021+ files only - legacy pre-2021
     * files carry no per-instance GUID here), or `''` when the source file
     * has none. Mirrors Python's/C++'s own field; a consumer keying on this
     * (e.g. Fragments export) is responsible for its own collision handling -
     * see openskp#290's rationale in fragments.ts for why a duplicated real
     * GUID needs the same synthetic-fallback treatment as a missing one. */
    guid: string;
    /** Whether the instance itself is hidden (SketchUp's "Hide" on this
     * placement, not a layer/tag visibility toggle) - the same flag the baked
     * path's `Instance.hidden` reports. `false` for the root. Absent on a
     * scene read back with `fromFragments`, whose format carries no
     * per-instance visibility. */
    hidden?: boolean;
    /** The mesh resource this node renders, or undefined for a node that
     * only groups children. */
    meshResourceId?: string;
    /** The loose-edge curve resource this node places, or undefined when its
     * definition has no loose edges. */
    curveResourceId?: string;
    /** Metres, Y-up: the per-mesh origin the referenced resource's positions
     * are relative to. Zero for a resource near its definition origin. */
    meshOrigin?: [number, number, number];
    children: InstancedNode[];
}
/**
 * The result of {@link buildInstancedScene}: the placed scene graph with
 * SketchUp's instancing PRESERVED rather than baked out.
 *
 * Where {@link SkpScene} emits one world-space vertex buffer per placement,
 * this emits each distinct definition+context once ({@link meshResources})
 * and refers to it from every placement ({@link sceneHierarchy}). Scene
 * size therefore scales with *unique geometry + instance transforms*
 * instead of *definition geometry x placement count*.
 *
 * This is lossless: no decimation, quantisation or geometry approximation
 * of any kind. The triangles are the same triangles the baked path
 * produces, just stored once and referenced N times.
 */
export interface InstancedScene {
    /**
     * Axis-aligned bounds of the scene as PLACED, metres and Y-up, or `null`
     * when nothing is placed.
     *
     * Computed by walking the node tree and transforming each referenced
     * resource's corners, so it describes where the model actually sits -
     * not the union of the local-space resources, which would be meaningless
     * as a model size. Matches {@link SkpScene.bounds} for the same file.
     */
    bounds: SceneBounds | null;
    /** Root of the placed instance tree (identity transform). */
    sceneHierarchy: InstancedNode;
    /** Every distinct (definition, rendering-context) mesh actually placed,
     * in deterministic first-encounter order. */
    meshResources: InstancedMeshResource[];
    /** Loose-edge resources, one per (definition, effective layer). Always
     * populated by {@link buildInstancedScene} (empty for a model whose geometry
     * is all face-bounded or when `includeCurveSets` is `false`); optional so
     * hand-constructed scene literals and `fromFragments` scenes do not need to
     * supply it. */
    curveResources?: InstancedCurveResource[];
    /** glTF PBR materials referenced by {@link LocalPrimitive.materialIndex}.
     * Same shape and construction as {@link SkpScene.gltfMaterials}, so
     * `baseColorFactor` is sRGB (SketchUp colour / 255), not linear. */
    gltfMaterials: unknown[];
    /** Distinct texture images, deduplicated by source bytes - same as
     * {@link SkpScene.textures}. */
    textures: SceneTexture[];
    /** The source file's own per-layer visibility (VFF/2021+ only - see
     * `ParsedRawData.layerHidden`'s own comment on why legacy files default
     * every layer to visible), read straight from the raw parse. Mirrors
     * Python's/C++'s own field of the same name. */
    layerHidden: Record<string, boolean>;
    /** Every layer the file defines - used by a placement or not - with its
     * RGB colour (0-255), read straight from the raw parse. Lets a consumer
     * rebuild the file's tag list next to {@link InstancedNode.layer} and
     * {@link layerHidden} without a second, full `parseSkp` pass. Absent on
     * a scene read back with `fromFragments`, whose format carries no layer
     * colours. */
    layerColors?: Record<string, [number, number, number]>;
    /** Number of top-level entities dropped when a classic (pre-2021) root
     * entity walk stopped early (`0` for complete classic files, VFF files, and
     * scenes read back from `.frag`). Always populated by
     * {@link buildInstancedScene} and `fromFragments`; optional so
     * hand-constructed scene literals for exporters do not need to supply it. */
    unreadRootEntities?: number;
    /** Saved scenes (SketchUp's "Scenes" tabs), identical to {@link SkpModel.pages}.
     * Camera `eye`, `target`, `up` and `orthoHeight` stay in SketchUp's native
     * Z-up frame and inches (unlike `meshResources` and `matrix`, which are Y-up
     * metres). Always populated by {@link buildInstancedScene} (`[]` on scenes
     * read back from `.frag`); optional so hand-constructed scene literals for
     * exporters do not need to supply it. */
    pages?: Page[];
}
/**
 * Build an instanced scene from already-parsed raw data.
 *
 * Walks the same placed scene graph as {@link buildSceneFromParsed} and
 * resolves layers, instance materials and dynamic properties identically -
 * but emits each definition's triangulated geometry ONCE per distinct
 * rendering context, with the placement kept on the node.
 */
export declare function buildInstancedSceneFromParsed(parsed: ParsedRawData, options?: ParseOptions & SceneOptions): InstancedScene;
