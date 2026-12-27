import * as flatbuffers from 'flatbuffers';
export declare class ModelIndex {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): ModelIndex;
    static getRootAsModelIndex(bb: flatbuffers.ByteBuffer, obj?: ModelIndex): ModelIndex;
    static getSizePrefixedRootAsModelIndex(bb: flatbuffers.ByteBuffer, obj?: ModelIndex): ModelIndex;
    name(): string | null;
    name(optionalEncoding: flatbuffers.Encoding): string | Uint8Array | null;
    stringKeys(index: number): string;
    stringKeys(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    stringKeysLength(): number;
    numberKeys(index: number): number | null;
    numberKeysLength(): number;
    numberKeysArray(): Uint32Array | null;
    stringValues(index: number): string;
    stringValues(index: number, optionalEncoding: flatbuffers.Encoding): string | Uint8Array;
    stringValuesLength(): number;
    numberValues(index: number): number | null;
    numberValuesLength(): number;
    numberValuesArray(): Uint32Array | null;
    end(index: number): number | null;
    endLength(): number;
    endArray(): Uint32Array | null;
    start(index: number): number | null;
    startLength(): number;
    startArray(): Uint32Array | null;
    static startModelIndex(builder: flatbuffers.Builder): void;
    static addName(builder: flatbuffers.Builder, nameOffset: flatbuffers.Offset): void;
    static addStringKeys(builder: flatbuffers.Builder, stringKeysOffset: flatbuffers.Offset): void;
    static createStringKeysVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startStringKeysVector(builder: flatbuffers.Builder, numElems: number): void;
    static addNumberKeys(builder: flatbuffers.Builder, numberKeysOffset: flatbuffers.Offset): void;
    static createNumberKeysVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createNumberKeysVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startNumberKeysVector(builder: flatbuffers.Builder, numElems: number): void;
    static addStringValues(builder: flatbuffers.Builder, stringValuesOffset: flatbuffers.Offset): void;
    static createStringValuesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startStringValuesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addNumberValues(builder: flatbuffers.Builder, numberValuesOffset: flatbuffers.Offset): void;
    static createNumberValuesVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createNumberValuesVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startNumberValuesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addEnd(builder: flatbuffers.Builder, endOffset: flatbuffers.Offset): void;
    static createEndVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createEndVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startEndVector(builder: flatbuffers.Builder, numElems: number): void;
    static addStart(builder: flatbuffers.Builder, startOffset: flatbuffers.Offset): void;
    static createStartVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createStartVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startStartVector(builder: flatbuffers.Builder, numElems: number): void;
    static endModelIndex(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createModelIndex(builder: flatbuffers.Builder, nameOffset: flatbuffers.Offset, stringKeysOffset: flatbuffers.Offset, numberKeysOffset: flatbuffers.Offset, stringValuesOffset: flatbuffers.Offset, numberValuesOffset: flatbuffers.Offset, endOffset: flatbuffers.Offset, startOffset: flatbuffers.Offset): flatbuffers.Offset;
}
