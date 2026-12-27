import * as flatbuffers from 'flatbuffers';
import { AxisPartClass } from '../../openskp/fragments-fb/axis-part-class.js';
import { CircleCurve } from '../../openskp/fragments-fb/circle-curve.js';
import { Wire } from '../../openskp/fragments-fb/wire.js';
import { WireSet } from '../../openskp/fragments-fb/wire-set.js';
export declare class Axis {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Axis;
    static getRootAsAxis(bb: flatbuffers.ByteBuffer, obj?: Axis): Axis;
    static getSizePrefixedRootAsAxis(bb: flatbuffers.ByteBuffer, obj?: Axis): Axis;
    wires(index: number, obj?: Wire): Wire | null;
    wiresLength(): number;
    order(index: number): number | null;
    orderLength(): number;
    orderArray(): Uint32Array | null;
    parts(index: number): AxisPartClass | null;
    partsLength(): number;
    partsArray(): Int8Array | null;
    wireSets(index: number, obj?: WireSet): WireSet | null;
    wireSetsLength(): number;
    circleCurves(index: number, obj?: CircleCurve): CircleCurve | null;
    circleCurvesLength(): number;
    static startAxis(builder: flatbuffers.Builder): void;
    static addWires(builder: flatbuffers.Builder, wiresOffset: flatbuffers.Offset): void;
    static startWiresVector(builder: flatbuffers.Builder, numElems: number): void;
    static addOrder(builder: flatbuffers.Builder, orderOffset: flatbuffers.Offset): void;
    static createOrderVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createOrderVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startOrderVector(builder: flatbuffers.Builder, numElems: number): void;
    static addParts(builder: flatbuffers.Builder, partsOffset: flatbuffers.Offset): void;
    static createPartsVector(builder: flatbuffers.Builder, data: AxisPartClass[]): flatbuffers.Offset;
    static startPartsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addWireSets(builder: flatbuffers.Builder, wireSetsOffset: flatbuffers.Offset): void;
    static createWireSetsVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startWireSetsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addCircleCurves(builder: flatbuffers.Builder, circleCurvesOffset: flatbuffers.Offset): void;
    static startCircleCurvesVector(builder: flatbuffers.Builder, numElems: number): void;
    static endAxis(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createAxis(builder: flatbuffers.Builder, wiresOffset: flatbuffers.Offset, orderOffset: flatbuffers.Offset, partsOffset: flatbuffers.Offset, wireSetsOffset: flatbuffers.Offset, circleCurvesOffset: flatbuffers.Offset): flatbuffers.Offset;
}
