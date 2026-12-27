import { LogLevel, ParseOptions } from './observability';
import type { ImageCodec } from './glb-textures';
import { SkpModel, SkpScene, SceneOptions } from './model';
import { InstancedScene } from './instanced';
import { SkpThumbnail } from './thumbnail';
import { FragmentExportOptions } from './fragments';
import { BinaryInput } from './binary-input';
export type { BinaryInput } from './binary-input';
export * from './model';
export type { VffAttrValue } from './geometry';
export type { InstancedScene, InstancedNode, InstancedMeshResource, InstancedCurveResource, LocalPrimitive, LocalCurve, } from './instanced';
export { toInstancedGLB } from './instanced-glb';
export { toFragments, fromFragments } from './fragments';
export type { FragmentExportOptions } from './fragments';
export { extractThumbnail } from './thumbnail';
export type { SkpThumbnail } from './thumbnail';
export type { InstancedGlbOptions } from './instanced-glb';
export type { ImageCodec, RawRgbaImage } from './glb-textures';
export * from './errors';
export * from './observability';
export { toOBJ, toMTL, exportOBJ } from './obj';
export * from './stl';
export * from './ply';
export * from './dxf';
export * from './dae';
export * from './kmz';
export { toIFC, exportIFC, generateIFCGUID, classifyElement, METRES_TO_MM, stepText } from './ifc';
export { toTypeScriptCode } from './codegen';
export { create, SkpBuilder, ComponentDefinitionBuilder, SkpWriteError, attrNull, attrByte, attrShort, attrInt32, attrFloat, attrDouble, attrBool, attrColor, attrTime, attrString, attrArray, attrLength, attrPoint3d, attrVector3d, isTypedAttributeValue, } from './create';
export type { Point3, Matrix3x3, UvPair, Rotation, TypedAttributeValue, AttributeValue, AttributeDict, DocumentOptions, CreateOptions, AddMaterialOptions, AddTextureMaterialOptions, TextureMaterialOptions, AddLayerOptions, AddFaceOptions, AddCircleOptions, AddArcOptions, AddPolylineOptions, PolylineOptions, GuideOptions, AddConstructionLineOptions, AddInstanceOptions, AddGroupInstanceOptions, AddComponentDefinitionOptions, AddGroupOptions, AddImageOptions, DimensionOptions, SectionPlaneOptions, TextOptions, } from './create';
export { buildBlankVff, buildPlainPng } from './blank-document-vff';
export type { BlankDocumentVff } from './blank-document-vff';
export { createVff, VffBuilder, SkpVffBuilder, VffComponentDefinitionBuilder, VffGroupBuilder, VffCurveHandle, DEFAULT_VFF_TEMPLATE, checkIntegrity, computeIntegrityWord, readStoredIntegrityWord, } from './create-vff';
export type { VffTemplateSource, CreateVffOptions, VffAttributeValue, VffAttributeDict, VffAttributeEntryList, VffAddMaterialOptions, VffAddTextureMaterialOptions, VffAddLayerOptions, VffHoleInput, VffAddFaceOptions, VffAddCircleOptions, VffAddCircleCurveOptions, VffAddComponentDefinitionOptions, VffAddInstanceOptions, VffAddGroupInstanceOptions, VffAddGroupOptions, VffDimensionOptions, VffSectionPlaneOptions, SetCameraOptions, AddSceneOptions, } from './create-vff';
export { openExisting } from './edit';
export { purge, purgeFile, formatPurgeResult } from './purge';
export type { PurgeOptions, PurgeResult, PurgeFileResult } from './purge';
export { repair, repairFile, formatRepairResult } from './repair';
export type { RepairOptions, RepairResult, RepairFileResult } from './repair';
/**
 * Parse a SketchUp (.skp) file from an ArrayBuffer.
 *
 * Transparently handles both the modern VFF/ZIP container (SketchUp 2021+)
 * and the classic pre-2021 MFC CArchive container (SketchUp 3 to 2020).
 *
 * Fast and memory-light regardless of file size: this returns each
 * definition's raw geometry exactly once, with no scene-graph instancing
 * resolved. For a flattened, triangulated, world-space scene ready for
 * rendering or GLB export, see {@link buildScene} - a separate, opt-in
 * step, since baking every placed instance can produce far more data than
 * the file's raw geometry.
 *
 * @param buffer - The raw file contents as an ArrayBuffer or Uint8Array (including Node.js Buffer)
 * @param options - Optional progress/log callbacks (see {@link ParseOptions})
 * @returns Parsed SkpModel with full geometry and metadata
 */
export declare function parseSkp(buffer: BinaryInput, options?: ParseOptions): SkpModel;
/**
 * Bake every instance actually placed in the model into world-space,
 * triangulated mesh data, ready for a GLB export or any other renderer.
 * See {@link buildSceneFromParsed} for the full explanation of why this is
 * separate from {@link parseSkp}.
 *
 * Independent of parseSkp(): calling both re-parses the raw TLV data once
 * per call rather than sharing it, trading a bit of extra CPU time for
 * keeping each call's memory footprint no larger than what it actually
 * needs.
 *
 * @param buffer - The raw file contents as an ArrayBuffer or Uint8Array (including Node.js Buffer)
 * @param options - Optional progress/log callbacks (see {@link ParseOptions})
 */
export declare function buildScene(buffer: BinaryInput, options?: ParseOptions & SceneOptions): SkpScene;
/**
 * Build the placed scene graph with SketchUp's INSTANCING PRESERVED: each
 * distinct definition is triangulated once, in its own local space, and
 * every placement is a node carrying the transform that puts it there.
 *
 * Use this instead of {@link buildScene} when a model reuses components:
 * buildScene() bakes each placement into its own world-space vertex
 * buffers, so its output grows with `definition geometry x placement
 * count`, while this grows with `unique geometry + instance transforms`. A
 * chair placed 1,000 times costs one copy of the chair here.
 *
 * Losslessly: this performs NO decimation, quantisation or any other
 * approximation. The triangles, UVs, normals, materials and metadata are
 * the ones {@link buildScene} produces - stored once and referenced, rather
 * than copied per placement.
 *
 * Units and axes match {@link buildScene}'s GLB output: geometry and node
 * matrices are in metres, glTF Y-up (`InstancedNode.matrix` is a
 * 16-element column-major, parent-relative glTF matrix). The one exception
 * is `positionMm`, kept in millimetres on SketchUp's Z-up axes so it lines
 * up with the baked path's own metadata field.
 *
 * Independent of {@link parseSkp} and {@link buildScene}: this re-parses the
 * raw TLV data, consistent with the existing two-tier API, so callers who
 * never ask for it never pay for it.
 *
 * @param buffer - The raw file contents as an ArrayBuffer or Uint8Array (including Node.js Buffer)
 * @param options - Optional progress/log callbacks (see {@link ParseOptions})
 */
export declare function buildInstancedScene(buffer: BinaryInput, options?: ParseOptions & SceneOptions): InstancedScene;
/**
 * Export a baked SkpScene (see {@link buildScene}) to GLB (binary glTF 2.0)
 * format.
 *
 * @param scene - The result of buildScene()
 * @returns GLB file as Uint8Array
 */
/** Options for {@link toGLB}. */
export interface GlbOptions {
    /** Embed the scene's texture images in the GLB and point each textured
     * material's `baseColorTexture` at them.
     *
     * Off by default because it is not free: a model with photographic
     * textures can be several times larger with the images than without, and
     * the geometry alone is what most callers are after. When off, textured
     * materials fall back to their averaged base colour, which is what this
     * exporter has always produced.
     */
    textures?: boolean;
    /** Optional synchronous codec (`decode` / `encode`, e.g. `jpeg-js`) used to
     * bake colorized JPEG textures when `textures: true` (PNG textures are baked
     * natively via `fflate`). Without it, colorized JPEGs keep their source bytes
     * and tinted material factor with one warning. */
    imageCodec?: ImageCodec;
    /** Optional log hook receiving warnings (e.g. when a non-PNG/JPEG texture
     * kept via `originalTextures: true` is omitted from the GLB). */
    onLog?: (level: LogLevel, message: string) => void;
}
export declare function toGLB(scene: SkpScene, options?: GlbOptions): Uint8Array;
/**
 * openskp's canonical JSON export schema, shared with the Python port's
 * `to_dict` (and, from there, Dart/.NET/C++). It used to diverge from
 * Python's in two real ways: this function never included `root` or any
 * per-definition `instances` tree at all, while Python kept only
 * vertex/edge/face *counts*, dropping the full `edges`/`faces` arrays
 * this function always included - so a consumer switching between the
 * two ports got a genuinely different shape, not just missing/extra
 * fields. Both now match this one schema (snake_case keys throughout,
 * including `scene_hierarchy`/`mesh_index` entries, which this function
 * used to emit in TS's own camelCase instead).
 *
 * Note `Instance.layer`/`Instance.properties`/`Instance.children` on the
 * *raw* (pre-bake) `instances` list are deliberately omitted from this
 * JSON schema to keep the raw section compact — even though the parsed
 * `Instance` model populates `layer` and `properties` (from
 * `dynamic_attributes`, alongside `attribute_dictionaries`) in Python,
 * TypeScript, and C++ (while nested `children` are resolved only when
 * walking the hierarchy). The *resolved*, genuinely nested per-instance
 * tree (with inherited `layer`, `properties`, and
 * `attribute_dictionaries`) is available via `scene_hierarchy` (pass the
 * result of {@link buildScene} as `scene`).
 *
 * Export a parsed SkpModel to a metadata JSON object. Pass the result of
 * {@link buildScene} as `scene` to also include mesh/scene-hierarchy data;
 * omit it for a lighter summary covering just the raw model.
 *
 * @param model - Parsed SkpModel
 * @param scene - Optional result of buildScene()
 * @returns Metadata object
 */
export declare function toJSON(model: SkpModel, scene?: SkpScene): Record<string, unknown>;
/**
 * SkpFile wrapper class.
 */
export declare class SkpFile {
    private buffer;
    readonly path?: string;
    constructor(buffer: BinaryInput, path?: string);
    static fromBuffer(buffer: BinaryInput): SkpFile;
    static open(filePath: string): SkpFile;
    /** Fast, memory-light parse: raw per-definition geometry, no scene-graph
     * instancing resolved. See {@link buildScene} for a triangulated,
     * world-space scene ready for rendering or GLB export.
     * @param options - Optional progress/log callbacks (see {@link ParseOptions}) */
    parse(options?: ParseOptions): SkpModel;
    /** Bake every placed instance into world-space, triangulated mesh data.
     * Independent of parse() - re-parses the raw TLV data on its own rather
     * than reusing a prior parse() call, so calling only parse() never pays
     * for this heavier computation.
     * @param options - Optional progress/log callbacks (see {@link ParseOptions}) */
    buildScene(options?: ParseOptions & SceneOptions): SkpScene;
    /** Build the placed scene graph with instancing PRESERVED: unique
     * geometry once, plus one transform per placement. See
     * {@link buildInstancedScene} for when to prefer this over buildScene().
     * @param options - Optional progress/log callbacks (see {@link ParseOptions}) */
    buildInstancedScene(options?: ParseOptions & SceneOptions): InstancedScene;
    /** Convert to ThatOpen Fragments (.frag) binary format.
     * @param options - Optional fragment export options (raw, doubleSided, modelId) */
    toFragments(options?: FragmentExportOptions): Uint8Array;
    /** The preview image SketchUp stored in the file, or null when it has
     * none. Cheap: reads container metadata only, never geometry.
     * @param options - Optional progress/log callbacks */
    thumbnail(options?: ParseOptions): SkpThumbnail | null;
}
