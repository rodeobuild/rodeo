import * as flatbuffers from 'flatbuffers';
import { Axis } from '../../openskp/fragments-fb/axis.js';
export declare class CircleExtrusion {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): CircleExtrusion;
    static getRootAsCircleExtrusion(bb: flatbuffers.ByteBuffer, obj?: CircleExtrusion): CircleExtrusion;
    static getSizePrefixedRootAsCircleExtrusion(bb: flatbuffers.ByteBuffer, obj?: CircleExtrusion): CircleExtrusion;
    radius(index: number): number | null;
    radiusLength(): number;
    radiusArray(): Float64Array | null;
    axes(index: number, obj?: Axis): Axis | null;
    axesLength(): number;
    static startCircleExtrusion(builder: flatbuffers.Builder): void;
    static addRadius(builder: flatbuffers.Builder, radiusOffset: flatbuffers.Offset): void;
    static createRadiusVector(builder: flatbuffers.Builder, data: number[] | Float64Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createRadiusVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startRadiusVector(builder: flatbuffers.Builder, numElems: number): void;
    static addAxes(builder: flatbuffers.Builder, axesOffset: flatbuffers.Offset): void;
    static createAxesVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startAxesVector(builder: flatbuffers.Builder, numElems: number): void;
    static endCircleExtrusion(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createCircleExtrusion(builder: flatbuffers.Builder, radiusOffset: flatbuffers.Offset, axesOffset: flatbuffers.Offset): flatbuffers.Offset;
}
