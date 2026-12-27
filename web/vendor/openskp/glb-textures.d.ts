import type { SceneTexture } from './model';
import type { LogLevel } from './observability';
/** Maximum pixels per `float32` colorize row-block (`256k` pixels). */
export declare const MAX_COLORIZE_BLOCK_PIXELS = 262144;
/** Maximum decoded image size (`178,956,970` pixels, matching C++ and Pillow's bomb refusal ceiling). */
export declare const MAX_DECODE_TEXTURE_PIXELS = 178956970;
/** Decoded 8-bit RGBA image (`width * height * 4` bytes, row-major). */
export interface RawRgbaImage {
    width: number;
    height: number;
    data: Uint8Array | Uint8ClampedArray;
}
/**
 * Synchronous codec hook for decoding and encoding colorized JPEG textures
 * during scene building and GLB export (PNG textures are decoded and encoded
 * natively via `fflate`).
 */
export interface ImageCodec {
    decode(data: Uint8Array, mimeType: string): RawRgbaImage | null;
    encode(image: RawRgbaImage, mimeType: 'image/jpeg', quality: number): Uint8Array;
}
/** Internal counters exposed for caching unit tests. */
export interface GltfTextureBakeStats {
    decodeCalls: number;
    colorizeCalls: number;
}
/**
 * Drop JPEG `APP1` (`0xFFE1`, Exif / XMP orientation) marker segments before
 * `SOS` (`0xFFDA`) without re-encoding.
 */
export declare function stripJpegExifApp1(input: Uint8Array): Uint8Array;
/** Read JPEG frame `(width, height)` from its `SOF` marker before `SOS`. */
export declare function readJpegDimensions(input: Uint8Array): {
    width: number;
    height: number;
} | null;
/** Read PNG `IHDR` `(width, height)` before any `IDAT` inflation. */
export declare function readPngDimensions(input: Uint8Array): {
    width: number;
    height: number;
} | null;
/**
 * Decode PNG bytes into 8-bit RGBA pixels using `fflate.unzlibSync`.
 * Enforces `MAX_DECODE_TEXTURE_PIXELS` on `IHDR` before decompressing `IDAT`.
 */
export declare function decodePngRgba(input: Uint8Array): {
    width: number;
    height: number;
    rgba: Uint8Array;
};
/**
 * Encode 8-bit RGB (`channels === 3`) or RGBA (`channels === 4`) pixels to PNG
 * using adaptive scanline filtering and `fflate.zlibSync`.
 */
export declare function encodePngU8(pixels: Uint8Array, width: number, height: number, channels: 3 | 4): Uint8Array;
export declare function colorizePixelsImpl(rgba: Uint8Array | Uint8ClampedArray, dst: Uint8Array, width: number, height: number, targetRgb: readonly [number, number, number], colorizeType: number, keepAlpha: boolean, maxBlockPixels?: number, avgRgb?: readonly [number, number, number] | null): void;
/**
 * Apply SketchUp's HLS colorize rules (`colorizeType` `0` = shift, `1` = tint)
 * in `float32` row blocks, matching `SUTextureGetColorizedImageRep` within `1/255`.
 */
export declare function colorizeImageU8(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, targetRgb: readonly [number, number, number], colorizeType: number, keepAlpha?: boolean, maxBlockPixels?: number, avgRgb?: readonly [number, number, number] | null): Uint8Array;
/**
 * Resolve embedded GLB textures and per-material PBR properties for `toGLB()`
 * and `toInstancedGLB()` without mutating the caller's scene:
 * - Bakes colorized PNGs out of the box via `fflate`, and colorized JPEGs at
 *   `quality = 95` when `imageCodec` is provided, once per unique
 *   `(textureIndex, colorizeType, targetRgb)`.
 * - Strips JPEG `APP1` EXIF orientation segments without re-encoding.
 * - Enforces `MAX_DECODE_TEXTURE_PIXELS` (`178,956,970`) from the image header
 *   before decoding, keeping source bytes and the tinted factor with one warning
 *   when exceeded, corrupt, or when a colorized JPEG has no `imageCodec`.
 */
export declare function resolveGltfTextures(rawTextures: SceneTexture[], rawMaterials: unknown[], embed: boolean, onLog?: (level: LogLevel, message: string) => void, imageCodec?: ImageCodec, stats?: GltfTextureBakeStats): {
    textures: SceneTexture[];
    materials: unknown[];
};
/**
 * Bake SketchUp colorized textures directly into `SkpScene.textures` /
 * `InstancedScene.textures` once per unique `(texture, colorizeType, rgb)`,
 * preserving sRGB `baseColorFactor` on scene materials and clearing
 * `extras.sketchup.colorized` on baked entries.
 */
export declare function bakeSceneTextures(rawTextures: SceneTexture[], rawMaterials: unknown[], onLog?: (level: LogLevel, message: string) => void, imageCodec?: ImageCodec, stats?: GltfTextureBakeStats): {
    textures: SceneTexture[];
    materials: unknown[];
};
