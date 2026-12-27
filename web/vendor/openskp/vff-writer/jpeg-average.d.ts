/**
 * Compute average RGB `(r, g, b)` of a PNG or JPEG image buffer, falling back
 * to `[128, 128, 128]` on corrupt or unsupported streams.
 */
export declare function averageTextureRgb(imageBytes: Uint8Array): [number, number, number];
