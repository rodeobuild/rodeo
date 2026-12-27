import * as flatbuffers from 'flatbuffers';
import { FloatVector } from '../../openskp/fragments-fb/float-vector.js';
export declare class BoundingBox {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): BoundingBox;
    min(obj?: FloatVector): FloatVector | null;
    max(obj?: FloatVector): FloatVector | null;
    static sizeOf(): number;
    static createBoundingBox(builder: flatbuffers.Builder, min_x: number, min_y: number, min_z: number, max_x: number, max_y: number, max_z: number): flatbuffers.Offset;
}
