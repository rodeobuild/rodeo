/**
 * Create native VFF (SketchUp 2021+) `.skp` files from scratch or an existing VFF template.
 *
 * Ported from Python's `openskp.create_vff` (`packages/python/src/openskp/create_vff.py`).
 * By default, the empty VFF document (69-byte file header, `meta/meta.dat`,
 * `material.xml`, `style.xml`, OpenSKP's own minimal placeholder PNG, `model.dat`'s
 * 27 top-level TLV sections, and the deterministic ZIP archive) is constructed in code
 * field by field by {@link buildBlankVff} - no bundled `.skp` file, rendered SketchUp
 * thumbnail, or byte blob is shipped or read at runtime.
 */
import { type BinaryInput } from './binary-input';
import { type BlankDocumentVff } from './blank-document-vff';
import { type AddArcOptions, type AddConstructionLineOptions, type AddPolylineOptions, type AddSceneOptions, type DimensionOptions, type DocumentOptions, type GuideOptions, type Matrix3x3, type Point3, type Rotation, type SectionPlaneOptions, type SetCameraOptions, type TextOptions, type UvPair } from './create';
import { EntityEditor, Template, type VffAttributeDict, type VffAttributeEntryList, type VffAttributeInput, type VffTemplateInternalOptions } from './vff-writer/template';
export type { VffAttributeDict, VffAttributeEntryList };
export type VffAttributeValue = VffAttributeInput;
/** Default code-built VFF blank document source (no file on disk). */
export declare const DEFAULT_VFF_TEMPLATE: {
    readonly readBytes: () => Uint8Array;
};
/** Acceptable template inputs for {@link createVff} and {@link VffBuilder}. */
export type VffTemplateSource = string | BinaryInput | BlankDocumentVff | {
    readBytes(): Uint8Array;
};
/** Options for {@link createVff}. */
export interface CreateVffOptions {
    /** Existing VFF `.skp` path, byte buffer, or {@link BlankDocumentVff} to extend. */
    template?: VffTemplateSource;
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
    /** Deterministic PRNG seed for generated definition/instance/model GUIDs. */
    guidSeed?: number;
    /** Deterministic `u32` Unix timestamp for `meta/meta.dat` save history. */
    saveTime?: number;
    /** Deterministic `u32` Unix timestamp for new component/group definitions. */
    definitionTime?: number;
    /** Explicit 16-byte Windows-order GUID or hex UUID string for `meta/meta.dat`. */
    modelGuid?: string | Uint8Array;
}
export interface VffAddMaterialOptions {
    opacity?: number;
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
}
export interface VffAddTextureMaterialOptions {
    appliedWidth?: number;
    appliedHeight?: number;
    width?: number;
    height?: number;
    opacity?: number;
    /** Path string stored in `material.xml`'s `textureFilename` attribute. Omitted: the image's file name without its folder. */
    filename?: string;
    /** Archive entry basename inside `materials/<folder>/` (overrides derived basename). */
    imageName?: string;
    /** Explicit `[r, g, b]` or `[r, g, b, a]` average colour override in `0..255`. */
    averageColor?: readonly number[];
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
}
export interface VffAddLayerOptions {
    color?: readonly number[];
    hidden?: boolean;
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
}
/** A curve handle returned by {@link VffBuilder.addCircleCurve}. */
export declare class VffCurveHandle {
    readonly points: Point3[];
    readonly curveId: number;
    readonly edgeIds: number[];
    constructor(points: Point3[], curveId: number, edgeIds?: number[]);
}
export type VffHoleInput = readonly Point3[] | VffCurveHandle;
export interface VffAddFaceOptions {
    material?: number;
    layer?: number;
    backMaterial?: number;
    hidden?: boolean;
    softEdges?: boolean;
    smoothEdges?: boolean;
    hiddenEdges?: boolean;
    frontUv?: readonly UvPair[];
    backUv?: readonly UvPair[];
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
    autoTriangulate?: boolean;
    holes?: readonly VffHoleInput[];
}
export interface VffAddCircleOptions {
    numSegments?: number;
    material?: number;
    layer?: number;
    backMaterial?: number;
    hidden?: boolean;
    frontUv?: readonly UvPair[];
    backUv?: readonly UvPair[];
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
    holes?: readonly VffHoleInput[];
}
export interface VffAddCircleCurveOptions {
    numSegments?: number;
    hiddenEdges?: boolean;
    softEdges?: boolean;
    smoothEdges?: boolean;
}
export interface VffAddComponentDefinitionOptions {
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
    /** Canonical UUID: 32 hex digits or 8-4-4-4-12, case-insensitive. */
    guid?: string;
    isGroup?: boolean;
    alwaysFacesCamera?: boolean;
    shadowsFaceSun?: boolean;
}
export interface VffAddInstanceOptions {
    name?: string;
    translation?: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation | readonly [Point3, number];
    material?: number;
    layer?: number;
    attributes?: VffAttributeDict;
    attributeDictName?: string;
    attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>;
    hidden?: boolean;
}
export type VffAddGroupInstanceOptions = VffAddInstanceOptions;
export type VffAddGroupOptions = VffAddInstanceOptions;
export interface VffDimensionOptions extends DimensionOptions {
    offsetVector?: Point3;
}
export interface VffSectionPlaneOptions extends SectionPlaneOptions {
    name?: string;
    symbol?: string;
    /** Mark this section plane active in its owning entity container (root-level extra). */
    active?: boolean;
}
export type { SetCameraOptions, AddSceneOptions };
/** Compute the 32-bit integrity word implied by the embedded ZIP archive in `data`. */
export declare function computeIntegrityWord(data: BinaryInput): number;
/** Read the 32-bit integrity word stored in `data`'s 13-byte VFF header block. */
export declare function readStoredIntegrityWord(data: BinaryInput): number;
/** Return `true` when `data`'s stored VFF header integrity word matches its ZIP archive. */
export declare function checkIntegrity(data: BinaryInput): boolean;
interface GroupPlacementSpec {
    name: string;
    translation: Point3;
    matrix3x3?: Matrix3x3;
    rotation?: Rotation | readonly [Point3, number];
    material?: number;
    layer?: number;
    hidden: boolean;
    attributes: Array<[string, VffAttributeDict]>;
}
/**
 * A VFF component or group definition under construction.
 *
 * Supports both TypeScript's synchronous callback style
 * (`builder.addComponentDefinition('Chair', (def) => { ... })`) and explicit
 * lifecycle management (`const def = builder.addComponentDefinition('Chair'); ...; def.close();`).
 */
export declare class VffComponentDefinitionBuilder {
    readonly name: string;
    readonly kind: number;
    /** @internal */
    readonly _builder: VffBuilder;
    /** @internal */
    readonly _editor: EntityEditor;
    private readonly owner;
    private readonly parent;
    /** @internal */
    readonly _children: Set<VffComponentDefinitionBuilder>;
    private readonly placement;
    private readonly containerId;
    private closed;
    private placedInstanceId;
    private readonly alwaysFacesCamera;
    private readonly shadowsFaceSun;
    private readonly guid;
    /** @internal */
    constructor(builder: VffBuilder, name: string, init?: {
        kind?: number;
        owner?: EntityEditor | null;
        placement?: GroupPlacementSpec | null;
        alwaysFacesCamera?: boolean;
        shadowsFaceSun?: boolean;
        guid?: Uint8Array | null;
        parent?: VffComponentDefinitionBuilder | null;
        attributeDicts?: VffAttributeEntryList;
    });
    private ensureOpen;
    /** @internal */
    get _isClosed(): boolean;
    /** Persistent entity ID of the closed definition's container (`0x1388`). */
    get id(): number;
    /** Compatibility alias matching classic `ComponentDefinitionBuilder.slot`. */
    get slot(): number;
    /** Entity ID of the group placement created when a {@link VffGroupBuilder} closes, or `null`. */
    get instanceId(): number | null;
    /** Whether this definition is flagged as a group (`kind === 1`). */
    get isGroup(): boolean;
    /** Definition-local `[minX, minY, minZ, maxX, maxY, maxZ]` bounds accumulated so far, or `null`. */
    get bounds(): readonly number[] | null;
    addFace(points: readonly Point3[], options?: VffAddFaceOptions): void;
    addCircle(center: Point3, normal: Point3, radius: number, optionsOrSegments?: VffAddCircleOptions | number): void;
    addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, optionsOrSegments?: AddArcOptions | number): void;
    addPolyline(points: readonly Point3[], options?: AddPolylineOptions): void;
    addText(text: string, point: Point3, leaderOrOptions?: Point3 | TextOptions, maybeOptions?: TextOptions): void;
    addDimension(p1: Point3, p2: Point3, offset?: number, options?: VffDimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, offsetVector: Point3, options?: VffDimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, options: VffDimensionOptions): void;
    addConstructionLine(point: Point3, options?: AddConstructionLineOptions): void;
    addConstructionPoint(position: Point3, options?: GuideOptions): void;
    addSectionPlane(point: Point3, normal: Point3, options?: Omit<VffSectionPlaneOptions, 'active'>): void;
    addInstance(definition: VffComponentDefinitionBuilder, options?: VffAddInstanceOptions): void;
    addGroupInstance(definition: VffComponentDefinitionBuilder, options?: VffAddGroupInstanceOptions): void;
    addGroup(build: (grp: VffGroupBuilder) => void, options?: VffAddGroupOptions): VffGroupBuilder;
    addGroup(name: string, build: (grp: VffGroupBuilder) => void, options?: Omit<VffAddGroupOptions, 'name'>): VffGroupBuilder;
    addGroup(name?: string, options?: Omit<VffAddGroupOptions, 'name'>): VffGroupBuilder;
    addGroup(options: VffAddGroupOptions): VffGroupBuilder;
    /** Finalize this definition (and place its group instance if it is a {@link VffGroupBuilder}). */
    close(): this;
}
/** A group definition (`kind === 1`) whose placement is emitted automatically when closed. */
export declare class VffGroupBuilder extends VffComponentDefinitionBuilder {
    /** @internal */
    constructor(builder: VffBuilder, name: string | undefined, owner: EntityEditor, placement: Omit<GroupPlacementSpec, 'name'>, parent?: VffComponentDefinitionBuilder | null);
}
export declare function isVffTemplateSource(value: unknown): value is VffTemplateSource;
/**
 * Native SketchUp 2021+ VFF `.skp` writer.
 *
 * Construct via {@link createVff} or `new VffBuilder(...)`.
 */
export declare class VffBuilder {
    /** @internal */
    readonly _template: Template;
    /** @internal */
    readonly _root: EntityEditor;
    /** Every material registered so far (plus any materials in `template`), keyed by material name. */
    readonly materialsByName: Map<string, number>;
    /** Every tag/layer registered so far (plus `Layer0` and any tags in `template`), keyed by tag name. */
    readonly layersByName: Map<string, number>;
    /** @internal */
    readonly _openDefinitions: Set<VffComponentDefinitionBuilder>;
    private readonly definitionNames;
    constructor(template?: VffTemplateSource | null, options?: VffTemplateInternalOptions);
    /** @internal */
    _uniqueDefinitionName(name: string): string;
    addMaterial(name: string, rgba: readonly number[], opacityOrOptions?: number | VffAddMaterialOptions): number;
    /**
     * Register a PNG/JPEG-textured material and return its handle.
     *
     * Supports:
     * - Classic TS positional form: `(name, imageBytes, texturePath?, appliedHeight?, appliedWidth?, opacity?, options?)`
     * - Options-object form: `(name, imageBytesOrPath, options)`
     * - Node file-path form: `(name, imagePath, appliedWidth?, appliedHeight?, opacity?, options?)`
     */
    addTextureMaterial(name: string, imageBytes: BinaryInput, texturePath?: string, appliedHeight?: number, appliedWidth?: number, opacity?: number, options?: VffAddTextureMaterialOptions): number;
    addTextureMaterial(name: string, imageSource: BinaryInput | string, options?: VffAddTextureMaterialOptions): number;
    addTextureMaterial(name: string, imagePath: string, appliedWidth?: number, appliedHeight?: number, opacity?: number, options?: VffAddTextureMaterialOptions): number;
    /** Register a PNG/JPEG-textured material from bytes in memory using an options object. */
    addTextureMaterialBytes(name: string, imageBytes: BinaryInput, options?: VffAddTextureMaterialOptions): number;
    private _registerTextureMaterial;
    /** Register a tag (layer) and return its handle. */
    addLayer(name: string, optionsOrColor?: VffAddLayerOptions | readonly number[]): number;
    /** @internal */
    _validateMaterial(material: number | undefined | null): void;
    /** @internal */
    _validateLayer(layer: number | undefined | null): void;
    /** @internal */
    _checkPlacement(definition: VffComponentDefinitionBuilder, translation: readonly number[], matrix3x3: Matrix3x3 | undefined, rotation: Rotation | readonly [Point3, number] | undefined, material: number | undefined, layer: number | undefined): void;
    /** @internal */
    _writeCircleCurve(editor: EntityEditor, center: Point3, normal: Point3, radius: number, numSegments: number, flags?: number): VffCurveHandle;
    /** @internal */
    _addCircleTo(editor: EntityEditor, center: Point3, normal: Point3, radius: number, options: VffAddCircleOptions): void;
    /** @internal */
    _addArcTo(editor: EntityEditor, center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, options: AddArcOptions): void;
    /** @internal */
    _addPolylineTo(editor: EntityEditor, points: readonly Point3[], options: AddPolylineOptions): void;
    /** @internal */
    _addFaceTo(editor: EntityEditor, points: readonly Point3[], options: VffAddFaceOptions): void;
    private _addFaceToWithResolvedAttrs;
    addFace(points: readonly Point3[], options?: VffAddFaceOptions): void;
    addCircleCurve(center: Point3, normal: Point3, radius: number, optionsOrSegments?: VffAddCircleCurveOptions | number): VffCurveHandle;
    addCircle(center: Point3, normal: Point3, radius: number, optionsOrSegments?: VffAddCircleOptions | number): void;
    addArc(center: Point3, normal: Point3, radius: number, startAngle: number, endAngle: number, optionsOrSegments?: AddArcOptions | number): void;
    addPolyline(points: readonly Point3[], options?: AddPolylineOptions): void;
    addComponentDefinition(name: string, build: (def: VffComponentDefinitionBuilder) => void, options?: VffAddComponentDefinitionOptions): VffComponentDefinitionBuilder;
    addComponentDefinition(name: string, options?: VffAddComponentDefinitionOptions): VffComponentDefinitionBuilder;
    /** @internal */
    _startGroupIn(owner: EntityEditor, parent: VffComponentDefinitionBuilder | null, arg1?: string | ((grp: VffGroupBuilder) => void) | VffAddGroupOptions, arg2?: ((grp: VffGroupBuilder) => void) | VffAddGroupOptions, arg3?: Omit<VffAddGroupOptions, 'name'>): VffGroupBuilder;
    addGroup(build: (grp: VffGroupBuilder) => void, options?: VffAddGroupOptions): VffGroupBuilder;
    addGroup(name: string, build: (grp: VffGroupBuilder) => void, options?: Omit<VffAddGroupOptions, 'name'>): VffGroupBuilder;
    addGroup(name?: string, options?: Omit<VffAddGroupOptions, 'name'>): VffGroupBuilder;
    addGroup(options: VffAddGroupOptions): VffGroupBuilder;
    addInstance(definition: VffComponentDefinitionBuilder, options?: VffAddInstanceOptions): void;
    addGroupInstance(definition: VffComponentDefinitionBuilder, options?: VffAddGroupInstanceOptions): void;
    /** @internal */
    _addTextTo(editor: EntityEditor, text: string, point: Point3, leader: Point3, options: TextOptions): void;
    addText(text: string, point: Point3, leaderOrOptions?: Point3 | TextOptions, maybeOptions?: TextOptions): void;
    /** @internal */
    _addDimensionTo(editor: EntityEditor, p1: Point3, p2: Point3, offsetOrOptions?: number | Point3 | VffDimensionOptions, maybeOptions?: VffDimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, offset?: number, options?: VffDimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, offsetVector: Point3, options?: VffDimensionOptions): void;
    addDimension(p1: Point3, p2: Point3, options: VffDimensionOptions): void;
    /** @internal */
    _addConstructionLineTo(editor: EntityEditor, point: Point3, options: AddConstructionLineOptions): void;
    addConstructionLine(point: Point3, options?: AddConstructionLineOptions): void;
    /** @internal */
    _addConstructionPointTo(editor: EntityEditor, position: Point3, options: GuideOptions): void;
    addConstructionPoint(position: Point3, options?: GuideOptions): void;
    /** @internal */
    _addSectionPlaneTo(editor: EntityEditor, point: Point3, normal: Point3, options: VffSectionPlaneOptions, allowActive: boolean): void;
    addSectionPlane(point: Point3, normal: Point3, options?: VffSectionPlaneOptions): void;
    private validateCamera;
    /** Add a scene (saved page with camera and hidden tags) without altering the model start camera. */
    addScene(name: string, eye: Point3, target: Point3, upOrOptions?: Point3 | AddSceneOptions, maybeOptions?: AddSceneOptions): void;
    /** Set the model's start view camera (`0x01FA > 0x34BC`). */
    setCamera(eye: Point3, target: Point3, upOrOptions?: Point3 | SetCameraOptions, maybeOptions?: SetCameraOptions): void;
    /** Set the file/model UUID (`meta/meta.dat` `0x0066`); accepts 32 hex digits or 8-4-4-4-12. */
    setGuid(guid: string): void;
    /** Accept default document settings (`lengthUnit = 0`, `lengthPrecision = 3`); other values throw `SkpWriteError`. */
    setDocumentOptions(options?: DocumentOptions): void;
    /** Attach or update named attribute dictionaries on the model root entity container. */
    setModelAttributes(attributes?: VffAttributeDict, attributeDictName?: string, attributeDicts?: ReadonlyArray<readonly [string, VffAttributeDict]>): void;
    /** Encode and return the finished VFF `.skp` bytes. */
    toBytes(): Uint8Array;
    /** Write the finished VFF `.skp` file to `path` (Node.js only). */
    save(path: string): void;
}
/** Alias for {@link VffBuilder}. */
export declare const SkpVffBuilder: typeof VffBuilder;
export type SkpVffBuilder = VffBuilder;
/**
 * Open a new SketchUp 2021+ VFF `.skp` model builder, starting from the code-built
 * blank VFF document by default or extending `template` when provided.
 */
export declare function createVff(options?: CreateVffOptions): VffBuilder;
export declare function createVff(template: VffTemplateSource, options?: Omit<CreateVffOptions, 'template'>): VffBuilder;
