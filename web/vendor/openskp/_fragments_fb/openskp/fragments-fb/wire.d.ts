import * as flatbuffers from 'flatbuffers';
import { FloatVector } from '../../openskp/fragments-fb/float-vector.js';
export declare class Wire {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Wire;
    p1(obj?: FloatVector): FloatVector | null;
    p2(obj?: FloatVector): FloatVector | null;
    static sizeOf(): number;
    static createWire(builder: flatbuffers.Builder, p1_x: number, p1_y: number, p1_z: number, p2_x: number, p2_y: number, p2_z: number): flatbuffers.Offset;
}
