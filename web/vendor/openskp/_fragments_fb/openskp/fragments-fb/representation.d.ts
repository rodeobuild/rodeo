import * as flatbuffers from 'flatbuffers';
import { BoundingBox } from '../../openskp/fragments-fb/bounding-box.js';
import { RepresentationClass } from '../../openskp/fragments-fb/representation-class.js';
export declare class Representation {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Representation;
    id(): number;
    bbox(obj?: BoundingBox): BoundingBox | null;
    representationClass(): RepresentationClass;
    static sizeOf(): number;
    static createRepresentation(builder: flatbuffers.Builder, id: number, bbox_min_x: number, bbox_min_y: number, bbox_min_z: number, bbox_max_x: number, bbox_max_y: number, bbox_max_z: number, representation_class: RepresentationClass): flatbuffers.Offset;
}
