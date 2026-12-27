/**
 * Per-face texture placement for the VFF writer.
 *
 * SketchUp stores a positioned texture as a projective 3x3 matrix in the face's
 * attribute block (`0x05dd > 0x36b1 > 0x36b2 > 0x2710 > 0x2711` front /
 * `0x2712` back -> `0x2713 > 0x2715`).
 */
import { VffRecord } from './tlv';
export declare const IDENTITY_MATRIX: readonly number[];
export declare const T_UV_ATTR = 1501;
export declare const T_UV_LIST = 14001;
export declare const T_UV_SET = 14002;
export declare const T_UV_COORDS = 10000;
export declare const T_UV_EMPTY = 14000;
export declare const T_UV_FRONT = 10001;
export declare const T_UV_BACK = 10002;
export declare const T_UV_SIDE = 10003;
export declare const T_UV_FLAGS = 10004;
export declare const T_UV_MATRIX = 10005;
export declare const T_UV_OFFSET = 10006;
export declare const T_UV_PINS = 10007;
export type VffUvPin = readonly [readonly number[], readonly [number, number]];
export declare function faceUvBasis(normal: readonly number[]): [[number, number, number], [number, number, number]];
export declare function invert3(matrix: readonly number[]): number[];
export declare function uvMatrixFromPins(pins: readonly VffUvPin[], normal: readonly number[], tileWidth: number, tileHeight: number): number[];
export declare function uvAttribute(front?: readonly number[] | null, back?: readonly number[] | null): VffRecord;
