// The progressive mesh continuation of a U3D CLOD mesh (ECMA-363 9.6.1.3): each resolution update adds one position
// (predicted from its split position and corrected by quantised differences), splits the faces that used the split
// position between it and the new position, and adds new faces. Geometry only: the colour and texture-coordinate
// parts of an update are not read (a mesh with those is refused by the caller), and the normal part is read for its
// bit count and not kept. The counts that the spec does not write (faces using the split position, faces moved,
// neighbourhood positions) are the mesh's own, found from its faces as the update goes.
//
// The adaptive contexts are the spec's c-labels; each is its own histogram. A range context of n values is the static
// context of 0x400 + n (see u3dBits.ts).

import { C_SHADING, U3dBits, U3dDecoder } from "./u3dBits.ts";

/** a face: its shading (the material index) and the three corners' indices into the positions, in winding order */
export interface GrownFace {
  material: number;
  pos: [number, number, number];
}

/** a mesh being grown: its positions (the base's, then each update's) and its faces */
export interface GrownMesh {
  positions: number[][];
  faces: GrownFace[];
}

export interface GrowConfig {
  /** the position inverse quantisation factor (the first of the declaration's five) */
  positionIqf: number;
  excludeNormals: boolean;
  shadingCount: number;
}

/** the adaptive contexts of the update's fields; their ids are private to this module (below the static range) */
const CTX = {
  zero: 0x40, // cZero: the split index when no positions exist yet
  faceCount: 0x41, // cFaceCnt
  faceOrient: 0x42, // cFaceOrnt
  thirdType: 0x43, // cThrdPosType
  local3rd: 0x44, // cLocal3rdPos
  stayMove: 0x45, // cStayMove + StayMovePrediction, five contexts 0x45..0x49
  posSign: 0x4a, // cPosDiffSign
  posX: 0x4b, // cPosDiffX
  posY: 0x4c, // cPosDiffY
  posZ: 0x4d, // cPosDiffZ
  normalCount: 0x4e, // cNormlCnt
  normalSign: 0x4f, // cDiffNormalSign
  normalX: 0x50, // cDiffNormalX
  normalY: 0x51, // cDiffNormalY
  normalZ: 0x52, // cDiffNormalZ
  normalIndex: 0x53, // cNormlIdx
  diffuseCount: 0x54, // cDiffuseCount
  specularCount: 0x55, // cSpecularCount
  texcoordCount: 0x56, // cTexCoordCount
} as const;

/** the static range context of n values (ralovich/u3d's rangeContext) */
function rangeCtx(n: number): number {
  return 0x0400 + n;
}

const MAX_NEW_FACES = 1 << 20;

/** two faces share an edge when they have two corners in common */
function sharesEdge(a: readonly number[], b: readonly number[]): boolean {
  let common = 0;
  for (const c of a) if (b.includes(c)) common++;
  return common >= 2;
}

/** one resolution update, read in the order of the spec's diagram (9.6.1.3.4) */
function growOnce(b: U3dBits, dec: U3dDecoder, mesh: GrownMesh, cfg: GrowConfig): void {
  const count = mesh.positions.length;

  // Split Position Index: the split position is the zero vector while there are no positions (cZero)
  const split = dec.readCompressedU32(b, count === 0 ? CTX.zero : rangeCtx(count));
  if (count > 0 && split >= count) throw new Error("a progressive split position is out of range");
  const sp = count > 0 ? mesh.positions[split] : [0, 0, 0];
  const newIndex = count;

  // New Diffuse, Specular and Texture Coord Info: always present, each opening with its count. Colours and texture
  // coordinates are not read, so an update that adds any is refused.
  const colours = [
    dec.readCompressedU16(b, CTX.diffuseCount),
    dec.readCompressedU16(b, CTX.specularCount),
    dec.readCompressedU16(b, CTX.texcoordCount),
  ];
  if (colours.some((c) => c > 0)) throw new Error("a progressive update that adds colours or texture coordinates is not read");

  // the faces that use the split position, and the local third positions: the other corners of those faces, once each,
  // larger indices first
  const using: number[] = [];
  if (count > 0) {
    for (let i = 0; i < mesh.faces.length; i++) if (mesh.faces[i].pos.includes(split)) using.push(i);
  }
  const localSet = new Set<number>();
  for (const i of using) for (const c of mesh.faces[i].pos) if (c !== split) localSet.add(c);
  const localOf = () => [...localSet].sort((x, y) => y - x);

  // New Face Count, then New Face Position Info for each new face
  const faceCount = dec.readCompressedU32(b, CTX.faceCount);
  if (faceCount > MAX_NEW_FACES) throw new Error("a progressive update with too many faces");
  const added: { shading: number; orient: number; third: number }[] = [];
  for (let i = 0; i < faceCount; i++) {
    const shading = dec.readCompressedU32(b, C_SHADING);
    if (shading >= cfg.shadingCount) throw new Error("a progressive face with a shading the declaration does not have");
    const orient = dec.readCompressedU8(b, CTX.faceOrient);
    if (orient !== 1 && orient !== 2) throw new Error("a progressive face with an unknown orientation");
    const thirdType = dec.readCompressedU8(b, CTX.thirdType);
    let third: number;
    if (thirdType === 1) {
      const local = localOf();
      const li = dec.readCompressedU32(b, CTX.local3rd);
      if (li >= local.length) throw new Error("a progressive local third position is out of range");
      third = local[li];
    } else if (thirdType === 2) {
      third = dec.readCompressedU32(b, rangeCtx(count));
      if (third >= count) throw new Error("a progressive global third position is out of range");
    } else {
      throw new Error("a progressive face with an unknown third position type");
    }
    added.push({ shading, orient, third });
    // a new face's other corners join the local list for the faces after it in this update
    if (third !== split) localSet.add(third);
  }

  // Stay Or Move: the prediction of each face that uses the split position. A face sharing a third position with a new
  // face is predicted from the winding and the new face's orientation; otherwise a face sharing an edge with a predicted
  // face is predicted the same way, unless its neighbours disagree.
  const byThird = new Map<number, number>();
  for (const i of using) {
    const corners = mesh.faces[i].pos;
    const k = corners.indexOf(split);
    for (const a of added) {
      if (!corners.includes(a.third)) continue;
      const splitBeforeThird = corners[(k + 1) % 3] === a.third;
      const right = a.orient === 2;
      const stay = splitBeforeThird ? right : !right;
      byThird.set(i, stay ? 2 : 1);
      break;
    }
  }
  const pred = new Map<number, number>(byThird);
  for (const i of using) {
    if (byThird.has(i)) continue;
    let stay = false;
    let move = false;
    for (const j of using) {
      if (j === i || !byThird.has(j) || !sharesEdge(mesh.faces[i].pos, mesh.faces[j].pos)) continue;
      if (byThird.get(j) === 2) stay = true;
      else move = true;
    }
    if (stay !== move) pred.set(i, stay ? 4 : 3);
  }
  const moves: number[] = [];
  for (const i of [...using].sort((x, y) => y - x)) {
    const v = dec.readCompressedU8(b, CTX.stayMove + (pred.get(i) ?? 0));
    if (v > 1) throw new Error("a progressive stay-or-move value is not 0 or 1");
    if (v === 1) moves.push(i);
  }

  // Move Face Info and New Face Info: colour and texture-coordinate parts only, none for a geometry-only mesh

  // New Position Info: the predicted split position, corrected by the signed differences
  const sign = dec.readCompressedU8(b, CTX.posSign);
  const d = [dec.readCompressedU32(b, CTX.posX), dec.readCompressedU32(b, CTX.posY), dec.readCompressedU32(b, CTX.posZ)];
  const np = [0, 1, 2].map((k) => sp[k] + (1 - 2 * ((sign >> k) & 1)) * d[k] * cfg.positionIqf);
  mesh.positions.push(np);

  for (const i of moves) {
    const f = mesh.faces[i];
    f.pos = [f.pos[0] === split ? newIndex : f.pos[0], f.pos[1] === split ? newIndex : f.pos[1], f.pos[2] === split ? newIndex : f.pos[2]];
  }
  for (const a of added) {
    const pos: [number, number, number] = a.orient === 1 ? [split, newIndex, a.third] : [newIndex, split, a.third];
    mesh.faces.push({ material: a.shading, pos });
  }

  // New Normal Info: for the new position and each position of the faces around it, the new normals and the normal
  // index of each face using it (read for the bit count; the normal values are not kept)
  if (!cfg.excludeNormals) {
    const hood = new Set<number>();
    for (const f of mesh.faces) if (f.pos.includes(newIndex)) for (const c of f.pos) hood.add(c);
    for (const p of [...hood].sort((x, y) => y - x)) {
      const normals = dec.readCompressedU32(b, CTX.normalCount);
      if (normals > MAX_NEW_FACES) throw new Error("a progressive update with too many normals");
      for (let k = 0; k < normals; k++) {
        dec.readCompressedU8(b, CTX.normalSign);
        dec.readCompressedU32(b, CTX.normalX);
        dec.readCompressedU32(b, CTX.normalY);
        dec.readCompressedU32(b, CTX.normalZ);
      }
      let users = 0;
      for (const f of mesh.faces) if (f.pos.includes(p)) users++;
      for (let j = 0; j < users; j++) dec.readCompressedU32(b, CTX.normalIndex);
    }
  }
}

/**
 * Reads a progressive continuation's resolution updates (the block's data after its name, chain index and range, from
 * the bit position b) and grows the mesh by them. The decoder must be fresh for the block (reset()).
 */
export function readGrowth(b: U3dBits, dec: U3dDecoder, mesh: GrownMesh, cfg: GrowConfig, updates: number): void {
  for (let r = 0; r < updates; r++) growOnce(b, dec, mesh, cfg);
}
