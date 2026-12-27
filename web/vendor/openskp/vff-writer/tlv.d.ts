/**
 * Minimal record-tree primitives for the SketchUp VFF `model.dat` format.
 *
 * Every VFF record is `<tag:u16le><length:u32le><payload>`. A container's
 * payload is an exact tiling of child records; unknown tags stay opaque bytes
 * so existing template records survive a round trip byte-for-byte.
 */
export declare function utf8Encode(text: string): Uint8Array;
export declare function utf8Decode(bytes: Uint8Array, strict?: boolean): string;
export declare function concatBytes(parts: readonly Uint8Array[]): Uint8Array;
export declare class VffRecord {
    tag: number;
    payload: Uint8Array;
    children: VffRecord[] | null;
    constructor(tag: number, payload?: Uint8Array, children?: VffRecord[] | null);
    get isContainer(): boolean;
    private encodedByteLength;
    private writeInto;
    value(): Uint8Array;
    encode(): Uint8Array;
    child(tag: number): VffRecord | null;
    childrenWith(tag: number): VffRecord[];
}
export declare function parseRecords(data: Uint8Array, containers?: Iterable<number>, strict?: boolean): VffRecord[];
export declare function encodeRecords(records: readonly VffRecord[]): Uint8Array;
export declare function record(tag: number, payload?: Uint8Array): VffRecord;
export declare function u8(value: number): Uint8Array;
export declare function u16(value: number): Uint8Array;
export declare function u32(value: number): Uint8Array;
export declare function i32(value: number): Uint8Array;
export declare function u64(value: bigint | number): Uint8Array;
export declare function f32(value: number): Uint8Array;
export declare function f64s(values: readonly number[]): Uint8Array;
export declare function varint(value: number): Uint8Array;
export declare function readVarint(payload: Uint8Array): number;
export declare function idList(ids: Iterable<number>): Uint8Array;
export declare function newellNormal(points: ReadonlyArray<readonly number[]>): [number, number, number];
/** Neumaier compensated 3-term float64 sum (matches Python 3.12+ `sum((a, b, c))`). */
export declare function sum3(a: number, b: number, c: number): number;
/** Compensated 3D Euclidean norm (matches Python `math.hypot(x, y, z)` to 0.5 ULP). */
export declare function hypot3(x: number, y: number, z: number): number;
export declare function unitNormal(normal: readonly number[]): [number, number, number];
