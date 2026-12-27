import * as flatbuffers from 'flatbuffers';
import { CircleExtrusion } from '../../openskp/fragments-fb/circle-extrusion.js';
import { Material } from '../../openskp/fragments-fb/material.js';
import { Representation } from '../../openskp/fragments-fb/representation.js';
import { Sample } from '../../openskp/fragments-fb/sample.js';
import { Shell } from '../../openskp/fragments-fb/shell.js';
import { Transform } from '../../openskp/fragments-fb/transform.js';
export declare class Meshes {
    bb: flatbuffers.ByteBuffer | null;
    bb_pos: number;
    __init(i: number, bb: flatbuffers.ByteBuffer): Meshes;
    static getRootAsMeshes(bb: flatbuffers.ByteBuffer, obj?: Meshes): Meshes;
    static getSizePrefixedRootAsMeshes(bb: flatbuffers.ByteBuffer, obj?: Meshes): Meshes;
    coordinates(obj?: Transform): Transform | null;
    meshesItems(index: number): number | null;
    meshesItemsLength(): number;
    meshesItemsArray(): Uint32Array | null;
    samples(index: number, obj?: Sample): Sample | null;
    samplesLength(): number;
    representations(index: number, obj?: Representation): Representation | null;
    representationsLength(): number;
    materials(index: number, obj?: Material): Material | null;
    materialsLength(): number;
    circleExtrusions(index: number, obj?: CircleExtrusion): CircleExtrusion | null;
    circleExtrusionsLength(): number;
    shells(index: number, obj?: Shell): Shell | null;
    shellsLength(): number;
    localTransforms(index: number, obj?: Transform): Transform | null;
    localTransformsLength(): number;
    globalTransforms(index: number, obj?: Transform): Transform | null;
    globalTransformsLength(): number;
    materialIds(index: number): number | null;
    materialIdsLength(): number;
    materialIdsArray(): Uint32Array | null;
    representationIds(index: number): number | null;
    representationIdsLength(): number;
    representationIdsArray(): Uint32Array | null;
    sampleIds(index: number): number | null;
    sampleIdsLength(): number;
    sampleIdsArray(): Uint32Array | null;
    localTransformIds(index: number): number | null;
    localTransformIdsLength(): number;
    localTransformIdsArray(): Uint32Array | null;
    globalTransformIds(index: number): number | null;
    globalTransformIdsLength(): number;
    globalTransformIdsArray(): Uint32Array | null;
    static startMeshes(builder: flatbuffers.Builder): void;
    static addCoordinates(builder: flatbuffers.Builder, coordinatesOffset: flatbuffers.Offset): void;
    static addMeshesItems(builder: flatbuffers.Builder, meshesItemsOffset: flatbuffers.Offset): void;
    static createMeshesItemsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createMeshesItemsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startMeshesItemsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addSamples(builder: flatbuffers.Builder, samplesOffset: flatbuffers.Offset): void;
    static startSamplesVector(builder: flatbuffers.Builder, numElems: number): void;
    static addRepresentations(builder: flatbuffers.Builder, representationsOffset: flatbuffers.Offset): void;
    static startRepresentationsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addMaterials(builder: flatbuffers.Builder, materialsOffset: flatbuffers.Offset): void;
    static startMaterialsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addCircleExtrusions(builder: flatbuffers.Builder, circleExtrusionsOffset: flatbuffers.Offset): void;
    static createCircleExtrusionsVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startCircleExtrusionsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addShells(builder: flatbuffers.Builder, shellsOffset: flatbuffers.Offset): void;
    static createShellsVector(builder: flatbuffers.Builder, data: flatbuffers.Offset[]): flatbuffers.Offset;
    static startShellsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addLocalTransforms(builder: flatbuffers.Builder, localTransformsOffset: flatbuffers.Offset): void;
    static startLocalTransformsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addGlobalTransforms(builder: flatbuffers.Builder, globalTransformsOffset: flatbuffers.Offset): void;
    static startGlobalTransformsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addMaterialIds(builder: flatbuffers.Builder, materialIdsOffset: flatbuffers.Offset): void;
    static createMaterialIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createMaterialIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startMaterialIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addRepresentationIds(builder: flatbuffers.Builder, representationIdsOffset: flatbuffers.Offset): void;
    static createRepresentationIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createRepresentationIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startRepresentationIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addSampleIds(builder: flatbuffers.Builder, sampleIdsOffset: flatbuffers.Offset): void;
    static createSampleIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createSampleIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startSampleIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addLocalTransformIds(builder: flatbuffers.Builder, localTransformIdsOffset: flatbuffers.Offset): void;
    static createLocalTransformIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createLocalTransformIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startLocalTransformIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static addGlobalTransformIds(builder: flatbuffers.Builder, globalTransformIdsOffset: flatbuffers.Offset): void;
    static createGlobalTransformIdsVector(builder: flatbuffers.Builder, data: number[] | Uint32Array): flatbuffers.Offset;
    /**
     * @deprecated This Uint8Array overload will be removed in the future.
     */
    static createGlobalTransformIdsVector(builder: flatbuffers.Builder, data: number[] | Uint8Array): flatbuffers.Offset;
    static startGlobalTransformIdsVector(builder: flatbuffers.Builder, numElems: number): void;
    static endMeshes(builder: flatbuffers.Builder): flatbuffers.Offset;
    static createMeshes(builder: flatbuffers.Builder, coordinatesOffset: flatbuffers.Offset, meshesItemsOffset: flatbuffers.Offset, samplesOffset: flatbuffers.Offset, representationsOffset: flatbuffers.Offset, materialsOffset: flatbuffers.Offset, circleExtrusionsOffset: flatbuffers.Offset, shellsOffset: flatbuffers.Offset, localTransformsOffset: flatbuffers.Offset, globalTransformsOffset: flatbuffers.Offset, materialIdsOffset: flatbuffers.Offset, representationIdsOffset: flatbuffers.Offset, sampleIdsOffset: flatbuffers.Offset, localTransformIdsOffset: flatbuffers.Offset, globalTransformIdsOffset: flatbuffers.Offset): flatbuffers.Offset;
}
