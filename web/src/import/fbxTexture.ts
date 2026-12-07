// FBX texture placement: the Translation, Rotation and Scaling of a Texture record (with the pivots they turn
// about), worked out as the 2D map a UV goes through to reach the picture. It follows ufbx's rule
// (`ufbxi_get_texture_transform` and `ufbxi_update_texture` in ufbx.c, MIT): the placement moves each point
// by scaling about the scaling pivot, then turning about the rotation pivot, then moving by the translation
// (texture to UV); the picture is sampled at the inverse of that map. ufbx and Blender both ignore the old
// ModelUVTranslation, ModelUVScaling and Cropping properties, so they are not read here. Clamp wrapping is
// not baked: Rodeo's textures tile, and the reader says so once per texture.

export type V3 = [number, number, number];

/** One Texture record's placement, as its Properties70 gives it (zeros and ones where it does not). */
export interface TexturePlacement {
  translation: V3;
  /** degrees, Euler XYZ (the order FBX uses for texture rotation) */
  rotation: V3;
  scaling: V3;
  rotationPivot: V3;
  scalingPivot: V3;
}

type M3 = [number, number, number, number, number, number, number, number, number];

const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const RAD = Math.PI / 180;

/** The placement's rotation matrix for Euler XYZ degrees: the X turn first, then Y, then Z (R = Rz · Ry · Rx). */
function eulerXyz(deg: V3): M3 {
  const [a, b, c] = deg.map((d) => d * RAD) as V3;
  const [ca, sa] = [Math.cos(a), Math.sin(a)];
  const [cb, sb] = [Math.cos(b), Math.sin(b)];
  const [cc, sc] = [Math.cos(c), Math.sin(c)];
  const rx: M3 = [1, 0, 0, 0, ca, -sa, 0, sa, ca];
  const ry: M3 = [cb, 0, sb, 0, 1, 0, -sb, 0, cb];
  const rz: M3 = [cc, -sc, 0, sc, cc, 0, 0, 0, 1];
  return mul3(rz, mul3(ry, rx));
}

function mul3(a: M3, b: M3): M3 {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out.push(a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c]);
  }
  return out as M3;
}

function apply(m: M3, v: V3): V3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/**
 * The texture-to-UV map as ufbx builds it, one operation at a time on the transform `tr + R·diag(S)·p`:
 * sub the scaling pivot, scale, add it back; sub the rotation pivot, turn, add it back; then add the translation.
 * Each operation acts on the result so far, the way ufbx's helpers do (translation and rotation are multiplied
 * through, so the later operations sit outside the earlier ones).
 */
function textureToUv(p: TexturePlacement): { tr: V3; lin: M3 } {
  let tr: V3 = [0, 0, 0];
  let rot: M3 = IDENTITY;
  let scale: V3 = [1, 1, 1];
  const addV = (v: V3): void => {
    tr = [tr[0] + v[0], tr[1] + v[1], tr[2] + v[2]];
  };
  const subV = (v: V3): void => {
    tr = [tr[0] - v[0], tr[1] - v[1], tr[2] - v[2]];
  };
  const mulScale = (v: V3): void => {
    tr = [tr[0] * v[0], tr[1] * v[1], tr[2] * v[2]];
    scale = [scale[0] * v[0], scale[1] * v[1], scale[2] * v[2]];
  };
  const mulRotate = (deg: V3): void => {
    if (deg[0] === 0 && deg[1] === 0 && deg[2] === 0) return;
    const q = eulerXyz(deg);
    rot = mul3(q, rot);
    tr = apply(q, tr);
  };
  subV(p.scalingPivot);
  mulScale(p.scaling);
  addV(p.scalingPivot);
  subV(p.rotationPivot);
  mulRotate(p.rotation);
  addV(p.rotationPivot);
  addV(p.translation);
  // the linear part is R · diag(S): column j of R scaled by S[j]
  const lin: M3 = [
    rot[0] * scale[0], rot[1] * scale[1], rot[2] * scale[2],
    rot[3] * scale[0], rot[4] * scale[1], rot[5] * scale[2],
    rot[6] * scale[0], rot[7] * scale[1], rot[8] * scale[2],
  ];
  return { tr, lin };
}

/**
 * Whether a placement moves nothing: no translation, no turn and unit scale. The pivots then cancel out, so they
 * do not matter (ufbx's identity test).
 */
export function isIdentityPlacement(p: TexturePlacement): boolean {
  const zero = (v: V3): boolean => v[0] === 0 && v[1] === 0 && v[2] === 0;
  const one = (v: V3): boolean => v[0] === 1 && v[1] === 1 && v[2] === 1;
  return zero(p.translation) && zero(p.rotation) && one(p.scaling);
}

/**
 * The map from a UV coordinate to the texture coordinate the picture is sampled at (the inverse of the texture-to-UV
 * map), as a function of (u, v). Undefined when the placement is the identity, or when it cannot be inverted
 * (a zero scale: the texture is flat, and the file's own placement cannot be undone).
 */
export function uvToTextureMap(p: TexturePlacement): ((u: number, v: number) => [number, number]) | undefined {
  if (isIdentityPlacement(p)) return undefined;
  const { tr, lin } = textureToUv(p);
  // the 2D map of a point on the texture's plane (z = 0): UV = tr.xy + B · (x, y), with B the top-left 2 × 2 of lin
  const b00 = lin[0];
  const b01 = lin[1];
  const b10 = lin[3];
  const b11 = lin[4];
  const det = b00 * b11 - b01 * b10;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return undefined;
  // the inverse: (x, y) = B⁻¹ · (u - tr.x, v - tr.y)
  const i00 = b11 / det;
  const i01 = -b01 / det;
  const i10 = -b10 / det;
  const i11 = b00 / det;
  return (u, v) => {
    const du = u - tr[0];
    const dv = v - tr[1];
    return [i00 * du + i01 * dv, i10 * du + i11 * dv];
  };
}
