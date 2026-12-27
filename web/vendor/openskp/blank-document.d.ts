/**
 * Construct an empty classic-format (SketchUp 2017, v17) `.skp` document in code.
 *
 * Every record of the empty MFC `CArchive` document is written field by field
 * through named builder methods and named OpenSKP defaults — no bundled binary
 * file, hex blob, or SDK-written template is read or embedded. As each section
 * is emitted, the builder tracks the 1-based MFC store-map slots and byte
 * offsets that `create.ts` splices into or patches when writing geometry,
 * materials, layers, component definitions, and document options.
 *
 * When `edit.ts` opens an existing classic `.skp` file, `extractClassicDefaults`
 * reads that file's units, start camera, `Layer0` colour and visibility,
 * geo-location and shadow settings, annotation fonts, and style settings so
 * `buildBlankV17` preserves the opened file's own defaults instead of
 * substituting OpenSKP's.
 */
export type BlankPoint3 = readonly [number, number, number];
export type BlankRgba4 = readonly [number, number, number, number];
export declare const SCAFFOLD_SHA256 = "2952885516eba6a4266678ba84e5b62d0538ca2630a6d1a98c7e218f5eab90a5";
export declare const ATTR_NULL = 0;
export declare const ATTR_BYTE = 2;
export declare const ATTR_SHORT = 3;
export declare const ATTR_INT32 = 4;
export declare const ATTR_FLOAT = 5;
export declare const ATTR_DOUBLE = 6;
export declare const ATTR_BOOL = 7;
export declare const ATTR_COLOR = 8;
export declare const ATTR_TIME = 9;
export declare const ATTR_STRING = 10;
export declare const ATTR_ARRAY = 11;
export declare const ATTR_LENGTH = 12;
export declare const ATTR_POINT3D = 17;
export declare const ATTR_VECTOR3D = 18;
/**
 * Lossless tagged attribute value covering all 13 classic `CAttributeNamed`
 * wire tags (`0x00`..`0x12`), disambiguating e.g. `double(25.0)` vs `int32(25)`
 * vs `float(25.0)` vs `length(25.0)` vs `time(25)` in JavaScript.
 */
export type TypedAttributeValue = {
    readonly __openskpAttr: true;
    readonly kind: 'null';
} | {
    readonly __openskpAttr: true;
    readonly kind: 'byte';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'short';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'int32';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'float';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'double';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'bool';
    readonly value: boolean;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'color';
    readonly value: BlankRgba4;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'time';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'string';
    readonly value: string;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'array';
    readonly items: readonly TypedAttributeValue[];
} | {
    readonly __openskpAttr: true;
    readonly kind: 'length';
    readonly value: number;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'point3d';
    readonly value: BlankPoint3;
} | {
    readonly __openskpAttr: true;
    readonly kind: 'vector3d';
    readonly value: BlankPoint3;
};
export type ClassicAttrEntry = readonly [string, TypedAttributeValue];
export type ClassicAttrDict = readonly [string, ReadonlyArray<ClassicAttrEntry>];
export declare function isTypedAttributeValue(value: unknown): value is TypedAttributeValue;
export declare function attrNull(): TypedAttributeValue;
export declare function attrByte(value: number): TypedAttributeValue;
export declare function attrShort(value: number): TypedAttributeValue;
export declare function attrInt32(value: number): TypedAttributeValue;
export declare function attrFloat(value: number): TypedAttributeValue;
export declare function attrDouble(value: number): TypedAttributeValue;
export declare function attrBool(value: boolean): TypedAttributeValue;
export declare function attrColor(r: number, g: number, b: number, a?: number): TypedAttributeValue;
export declare function attrTime(value: number): TypedAttributeValue;
export declare function attrString(value: string): TypedAttributeValue;
export declare function attrArray(items: readonly TypedAttributeValue[]): TypedAttributeValue;
export declare function attrLength(value: number): TypedAttributeValue;
export declare function attrPoint3d(x: number, y: number, z: number): TypedAttributeValue;
export declare function attrVector3d(x: number, y: number, z: number): TypedAttributeValue;
export declare function encodeClassicAttrDicts(dicts: ReadonlyArray<readonly [string, Record<string, unknown> | ReadonlyArray<readonly [string, unknown]>]>): ClassicAttrDict[];
/** SketchUp 2017 `CVersionMap` schema table (alphabetical class name -> schema version). */
export declare const VERSION_MAP_V17: ReadonlyArray<readonly [string, number]>;
export declare function packAbgr(r: number, g: number, b: number, a?: number): number;
export declare function uuidToBytesLe(canonicalGuid: string): Uint8Array;
/**
 * Serialize the body of an inline `CSkFont` (schema 1, `pid = 0`) after its MFC tag.
 */
export declare function packSkFontBody(faceName?: string, pointSize?: number, flags?: number, useWorldSize?: boolean, worldSize?: number): Uint8Array;
export interface PackCameraBodyOptions {
    eye: BlankPoint3;
    target: BlankPoint3;
    up: BlankPoint3;
    clipNear?: number;
    clipFar?: number;
    perspective?: boolean;
    fov?: number;
    orthoHeight?: number;
    windowParams?: BlankPoint3;
    aspectRatio?: number;
    fovIsHeight?: boolean;
    cameraFlag?: number;
    description?: string;
    imageWidth?: number;
    is2d?: boolean;
    scale2d?: number;
    center2d?: readonly [number, number];
}
/**
 * Serialize the body of a `CCamera` (schema 5) object after its MFC tag.
 * With an empty `description` string this body is 176 bytes.
 */
export declare function packCameraBody(opts: PackCameraBodyOptions): Uint8Array;
/**
 * Document-level settings extracted from an opened classic `.skp` file so
 * `openExisting` preserves the source file's defaults.
 */
export interface ClassicDefaults {
    modelGuid: string;
    hasModelGuid: boolean;
    saveTimestamp: number;
    noScaleMask: number;
    modelDescription: string;
    showTransition: boolean;
    transitionTime: number;
    loopSlideshow: boolean;
    slideTime: number;
    lengthPrecision: number;
    lengthFormat: number;
    lengthUnit: number;
    lengthSnapEnabled: boolean;
    lengthSnapLength: number;
    anglePrecision: number;
    angleSnapEnabled: boolean;
    snapAngle: number;
    suppressUnitsDisplay: boolean;
    forceInchDisplay: boolean;
    areaUnit: number;
    volumeUnit: number;
    areaPrecision: number;
    volumePrecision: number;
    cameraEye: BlankPoint3;
    cameraTarget: BlankPoint3;
    cameraUp: BlankPoint3;
    cameraClipNear: number;
    cameraClipFar: number;
    cameraPerspective: boolean;
    cameraFov: number;
    cameraOrthoHeight: number;
    cameraWindowParams: BlankPoint3;
    cameraAspectRatio: number;
    cameraFovIsHeight: boolean;
    cameraFlag: number;
    cameraDescription: string;
    cameraImageWidth: number;
    cameraIs2d: boolean;
    cameraScale2d: number;
    cameraCenter2d: readonly [number, number];
    layer0Color: BlankRgba4;
    layer0Hidden: boolean;
    shadowTime: number;
    daylightSavings: boolean;
    city: string;
    country: string;
    longitude: number;
    latitude: number;
    tzOffset: number;
    northAngle: number;
    northDirX: number;
    northDirY: number;
    displayNorth: boolean;
    displayOnAllFaces: boolean;
    displayOnGroundPlane: boolean;
    edgesCastShadows: boolean;
    shadowLight: number;
    shadowDark: number;
    useSunForAllShading: boolean;
    dimFontName: string;
    dimFontFlags: number;
    dimFontPointSize: number;
    dimFontUseWorldSize: boolean;
    dimFontWorldSize: number;
    textFontName: string;
    textFontFlags: number;
    textFontPointSize: number;
    textFontUseWorldSize: boolean;
    textFontWorldSize: number;
    savedStyleGuid: string;
    savedStyleName: string;
    savedStyleDescription: string;
    savedStyleItems: Map<number, number>;
    workingStyleGuid: string;
    workingStyleName: string;
    workingStyleDescription: string;
    workingStyleItems: Map<number, number>;
    activeStyleChanged: boolean;
    displayShadows: boolean;
    displayInstanceAxes: boolean;
    drawProfilesOnly: boolean;
    inactiveFade: number;
    instanceFade: number;
    inactiveHidden: boolean;
    instanceHidden: boolean;
    displayFog: boolean;
    fogColor: BlankRgba4;
    fogUseBkColor: boolean;
    fogStartDist: number;
    fogEndDist: number;
    displayText: boolean;
    displayDims: boolean;
    creaseAngleRad: number;
    showViewName: boolean;
    geoReferenceEntries: Array<readonly [string, number, number | boolean | string]>;
    modelAttributeDicts: ClassicAttrDict[];
    layer0AttributeDicts: ClassicAttrDict[];
}
export declare function defaultClassicDefaults(): ClassicDefaults;
/**
 * Serialized empty v17 `.skp` document together with every named splice
 * position, field offset, length, and MFC store-map slot `create.ts` needs.
 */
export interface BlankDocument {
    readonly data: Uint8Array;
    readonly modelGuidOffset: number;
    readonly pidCounterOffset: number;
    readonly nextPid: number;
    readonly noScaleMaskOffset: number;
    readonly unitOptionOffsets: Readonly<Record<string, number>>;
    readonly attrContainerSlot: number;
    readonly attributeNamedSlot: number;
    readonly ccameraSlot: number;
    readonly cameraBodyOffset: number;
    readonly cameraBodyLen: number;
    readonly renderingOptionsOffset: number;
    readonly renderingOptionsLen: number;
    readonly renderingOptionFields: ReadonlyArray<readonly [number, number, boolean]>;
    readonly materialCountPos: number;
    readonly materialInsertPos: number;
    readonly materialBaseSlot: number;
    readonly layerCountPos: number;
    readonly origLayerCount: number;
    readonly layerInsertPos: number;
    readonly layerWriterBaseSlot: number;
    readonly activeLayerRefPos: number;
    readonly defCountPos: number;
    readonly origDefCount: number;
    readonly rootCountPos: number;
    readonly origRootCount: number;
    readonly tailPos: number;
    readonly scaffoldNextSlot: number;
    readonly scaffoldClassSlot: Readonly<Record<string, number>>;
    readonly shadowInfoTailRel: number;
    readonly shadowInfoLen: number;
    readonly pageListTailRel: number;
    readonly fontTailRefs: readonly number[];
    readonly styleObjectTailRel: number;
    readonly styleTailRefs: readonly [number, number];
    readonly tailRefPositions: readonly number[];
    readonly savedStyleGuidTailRel: number;
    readonly workingStyleGuidTailRel: number;
    readonly savedStyleItemsTailRel: number;
    readonly workingStyleItemsTailRel: number;
    readonly styleItemCount: number;
    readonly dimFontName: string;
    readonly dimFontFlags: number;
    readonly dimFontPointSize: number;
    readonly dimFontUseWorldSize: boolean;
    readonly dimFontWorldSize: number;
}
/**
 * Build the empty classic SketchUp 2017 (v17) document and return its
 * serialized bytes alongside every splice offset and slot index.
 */
export declare function buildBlankV17(defaults?: Partial<ClassicDefaults>): BlankDocument;
export interface ClassicParsedModelHint {
    layers?: ReadonlyArray<{
        name: string;
        color: {
            r: number;
            g: number;
            b: number;
        };
        hidden: boolean;
        attributeDictionaries?: Record<string, Record<string, unknown>>;
        typedAttributeDictionaries?: ReadonlyArray<readonly [string, Record<string, TypedAttributeValue>]>;
    }>;
    faceFrontColor?: readonly [number, number, number] | null;
    faceBackColor?: readonly [number, number, number] | null;
    colorByTag?: boolean;
    root?: {
        readonly name?: string;
        readonly noScaleMask?: number;
    };
}
/**
 * Extract document-level defaults from a classic `.skp` byte buffer and
 * optional parsed `SkpModel`.
 */
export declare function extractClassicDefaults(raw: Uint8Array, model?: ClassicParsedModelHint): ClassicDefaults;
