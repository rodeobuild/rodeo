import * as flatbuffers from 'flatbuffers';
import { FloatVector } from '../../openskp/fragments-fb/float-vector.js';
export declare class WireSet {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): WireSet;
    static getRootAsWireSet(bb: flatbuffers.ByteBuffer, obj?: WireSet): WireSet;
    static getSizePrefixedRootAsWireSet(bb: flatbuffers.ByteBuffer, obj?: WireSet): WireSet;
    ps(index: number, obj?: FloatVector): FloatVector | null;
    psLength(): number;
    static startWireSet(builder: flatbuffers.Builder): void;
    static addPs(builder: flatbuffers.Builder, psOffset: flatbuffers.Offset): void;
    static startPsVector(builder: flatbuffers.Builder, numElems: number): void;
    static endWireSet(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createWireSet(builder: flatbuffers.Builder, psOffset: flatbuffers.Offset): flatbuffers.Offset;
}
