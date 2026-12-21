// The 3D view's point clouds: each point-cloud object (@rodeo.build/vwx's cloudObject.ts) drawn as GL points in its
// colours, placed by its matrix, cut by the clip cube, picked by the point nearest the pointer and outlined when
// selected. Its points go to the GPU as the record holds them (32-bit floats in the object's own frame), and stay
// there until the object's points or colouring change: moving one only moves its matrix.

import * as THREE from "three";
import { FRONT_LAYER } from "./cornerShade.ts";
import { coloursOf, type CloudColour, type PackedCloud } from "@rodeo.build/vwx/cloudObject";
import type { PlacedCloud } from "@rodeo.build/vwx";

/** How near the pointer a point is picked, in CSS pixels beyond its own size. */
const PICK_PX = 4;
/** Past this many points a cloud keeps an order that spreads any first part of it evenly, so a moving view draws less of it. */
const LIGHT_POINTS = 1_000_000;
/** Every n-th point first, in that order. */
const LIGHT_STRIDE = 16;

/** A cloud as the view draws it. */
interface Drawn {
  /** the point-cloud object's id */
  readonly id: string;
  /** the top-level object holding it, which a click picks */
  readonly top: string;
  readonly layer: string;
  readonly points: PackedCloud;
  readonly colour: CloudColour;
  readonly object: THREE.Points;
  readonly material: THREE.PointsMaterial;
  /** its points' box, placed */
  readonly box: THREE.Box3;
}

/** A material for points coloured by their own colours, sized in pixels, as the scan has them (not shaded or tone mapped). */
function pointsMaterial(size: number): THREE.PointsMaterial {
  const m = new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, toneMapped: false });
  // the colours are sRGB bytes; the view works in linear colour and turns it back to sRGB on the way out
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <color_vertex>",
      "#include <color_vertex>\n\tvColor.rgb = mix(vColor.rgb / 12.92, pow((vColor.rgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, vColor.rgb));",
    );
  };
  m.customProgramCacheKey = () => "rodeo-cloud";
  return m;
}

/** A cloud's matrix (12 numbers: its axes' images, then its origin) as three's. */
function matrixOf(m: readonly number[]): THREE.Matrix4 {
  return new THREE.Matrix4().set(m[0], m[3], m[6], m[9], m[1], m[4], m[7], m[10], m[2], m[5], m[8], m[11], 0, 0, 0, 1);
}

/** An index that draws every LIGHT_STRIDE-th point first, then the ones after each, and so on: any first part of it is spread through the cloud. */
function spreadIndex(n: number): THREE.BufferAttribute {
  const order = new Uint32Array(n);
  let k = 0;
  for (let first = 0; first < LIGHT_STRIDE; first++) for (let i = first; i < n; i += LIGHT_STRIDE) order[k++] = i;
  return new THREE.BufferAttribute(order, 1);
}

export class CloudLayer {
  readonly group = new THREE.Group();
  private drawn = new Map<string, Drawn>();
  private byObject = new Map<THREE.Object3D, string>();
  private readonly outline = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ toneMapped: false }));
  private outlined = "";

  constructor() {
    this.group.name = "point clouds";
    this.outline.frustumCulled = false;
  }

  /** The clouds to draw: one drawn before with the same points and colouring is kept and only moved. */
  set(clouds: readonly PlacedCloud[]): void {
    const next = new Map<string, Drawn>();
    for (const c of clouds) {
      const was = this.drawn.get(c.cloudId);
      let d: Drawn;
      if (was && was.points === c.points && was.colour === c.colour && was.layer === c.layerId && was.top === c.objectId) {
        d = was;
        this.drawn.delete(c.cloudId);
      } else {
        if (was) this.free(was);
        d = this.make(c);
      }
      d.material.size = c.size;
      const m = matrixOf(c.matrix);
      d.object.matrix.copy(m);
      d.object.matrixWorld.copy(m);
      const [x0, y0, z0, x1, y1, z1] = c.points.box;
      d.box.set(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)).applyMatrix4(m);
      next.set(c.cloudId, d);
    }
    for (const d of this.drawn.values()) this.free(d);
    this.drawn = next;
    this.byObject = new Map([...next.values()].map((d) => [d.object, d.top]));
    this.outlined = "";
  }

  private make(c: PlacedCloud): Drawn {
    const g = new THREE.BufferGeometry();
    const n = c.points.count;
    g.setAttribute("position", new THREE.BufferAttribute(c.points.xyz.subarray(0, n * 3), 3));
    g.setAttribute("color", new THREE.BufferAttribute(coloursOf(c.points, c.colour).subarray(0, n * 3), 3, true));
    if (n > LIGHT_POINTS) g.setIndex(spreadIndex(n));
    const [x0, y0, z0, x1, y1, z1] = c.points.box;
    g.boundingBox = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const material = pointsMaterial(c.size);
    const object = new THREE.Points(g, material);
    object.matrixAutoUpdate = false;
    object.matrixWorldAutoUpdate = false;
    object.castShadow = false;
    object.receiveShadow = false;
    // in front of a corner, the points aren't darkened by its shade
    object.layers.enable(FRONT_LAYER);
    this.group.add(object);
    return { id: c.cloudId, top: c.objectId, layer: c.layerId, points: c.points, colour: c.colour, object, material, box: new THREE.Box3() };
  }

  private free(d: Drawn): void {
    d.object.removeFromParent();
    d.object.geometry.dispose();
    d.material.dispose();
  }

  get size(): number {
    return this.drawn.size;
  }

  /** The materials, for the clip cube's planes. */
  materials(): THREE.Material[] {
    return [...this.drawn.values()].map((d) => d.material);
  }

  /** Shows the clouds on the layers `shown` says; how many show. */
  applyVisibility(shown: (layer: string) => boolean): number {
    let n = 0;
    for (const d of this.drawn.values()) {
      d.object.visible = shown(d.layer);
      if (d.object.visible) n++;
    }
    return n;
  }

  /** The box round the clouds: those on the layers `shown` says when given, and of `ids` when given. */
  box(shown?: (layer: string) => boolean, ids?: ReadonlySet<string>): THREE.Box3 {
    const out = new THREE.Box3();
    for (const d of this.drawn.values()) if ((!shown || shown(d.layer)) && (!ids || ids.has(d.top) || ids.has(d.id))) out.union(d.box);
    return out;
  }

  /** Whether `o` is the selection's outline. */
  isOutline(o: THREE.Object3D): boolean {
    return o === this.outline;
  }

  /** The top-level object a pick's hit is of, when it is a cloud's. */
  idOf(object: THREE.Object3D): string | undefined {
    return this.byObject.get(object);
  }

  /**
   * Draws `detail` (0..1) of each big cloud's points, spread evenly, for one frame of a moving view; returns what puts
   * them all back.
   */
  lighter(detail: number): () => void {
    const changed: THREE.BufferGeometry[] = [];
    if (detail < 1) {
      for (const d of this.drawn.values()) {
        const g = d.object.geometry;
        if (!g.index) continue;
        g.setDrawRange(0, Math.max(1, Math.ceil(g.index.count * detail)));
        changed.push(g);
      }
    }
    return () => {
      for (const g of changed) g.setDrawRange(0, Infinity);
    };
  }

  /**
   * The shown point nearest the camera of those within a few pixels of the pointer (at `px`, `py` in CSS pixels on a
   * canvas `w` by `h`), as a hit: where it is and how far from the camera. Points the clip cube cuts away (`kept`
   * false) are passed over.
   */
  pick(camera: THREE.Camera, px: number, py: number, w: number, h: number, kept: (p: THREE.Vector3) => boolean): THREE.Intersection | null {
    let best: { d: Drawn; i: number; depth: number } | null = null;
    const mvp = new THREE.Matrix4();
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const corner = new THREE.Vector4();
    for (const d of this.drawn.values()) {
      if (!d.object.visible) continue;
      mvp.multiplyMatrices(view, d.object.matrixWorld);
      const e = mvp.elements;
      const r = d.material.size / 2 + PICK_PX;
      // passed over when its box is off to one side of the pointer
      const [x0, y0, z0, x1, y1, z1] = d.points.box;
      let lx = Infinity;
      let ly = Infinity;
      let hx = -Infinity;
      let hy = -Infinity;
      let behind = false;
      for (let k = 0; k < 8; k++) {
        corner.set(k & 1 ? x1 : x0, k & 2 ? y1 : y0, k & 4 ? z1 : z0, 1).applyMatrix4(mvp);
        if (corner.w <= 0) {
          behind = true;
          break;
        }
        const sx = ((corner.x / corner.w) * 0.5 + 0.5) * w;
        const sy = (0.5 - (corner.y / corner.w) * 0.5) * h;
        lx = Math.min(lx, sx);
        hx = Math.max(hx, sx);
        ly = Math.min(ly, sy);
        hy = Math.max(hy, sy);
      }
      if (!behind && (px < lx - r || px > hx + r || py < ly - r || py > hy + r)) continue;
      const xyz = d.points.xyz;
      const r2 = r * r;
      for (let i = 0, n = d.points.count; i < n; i++) {
        const x = xyz[i * 3];
        const y = xyz[i * 3 + 1];
        const z = xyz[i * 3 + 2];
        const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (cw <= 0) continue;
        const sx = (((e[0] * x + e[4] * y + e[8] * z + e[12]) / cw) * 0.5 + 0.5) * w - px;
        const sy = (0.5 - ((e[1] * x + e[5] * y + e[9] * z + e[13]) / cw) * 0.5) * h - py;
        if (sx * sx + sy * sy > r2) continue;
        // nearer the camera: its depth through the projection (0 near, 1 far)
        const depth = (e[2] * x + e[6] * y + e[10] * z + e[14]) / cw;
        if (best && depth >= best.depth) continue;
        best = { d, i, depth };
      }
    }
    if (!best) return null;
    const xyz = best.d.points.xyz;
    const point = new THREE.Vector3(xyz[best.i * 3], xyz[best.i * 3 + 1], xyz[best.i * 3 + 2]).applyMatrix4(best.d.object.matrixWorld);
    if (!kept(point)) return null;
    const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    return { distance: eye.distanceTo(point), point, object: best.d.object, index: best.i } as THREE.Intersection;
  }

  /** The selected clouds' outline (their placed boxes' edges), in `color`, for the selection's scene; null when none is selected. */
  selection(ids: ReadonlySet<string>, color: THREE.ColorRepresentation): THREE.LineSegments | null {
    const chosen = [...this.drawn.values()].filter((d) => d.object.visible && (ids.has(d.top) || ids.has(d.id)));
    const key = chosen.map((d) => d.id).join(" ");
    if (key !== this.outlined) {
      this.outlined = key;
      const seg: number[] = [];
      for (const d of chosen) {
        const [x0, y0, z0, x1, y1, z1] = d.points.box;
        const c = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new THREE.Vector3(k & 1 ? x1 : x0, k & 2 ? y1 : y0, k & 4 ? z1 : z0).applyMatrix4(d.object.matrixWorld));
        for (const [a, b] of BOX_EDGES) seg.push(c[a].x, c[a].y, c[a].z, c[b].x, c[b].y, c[b].z);
      }
      this.outline.geometry.dispose();
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(seg, 3));
      this.outline.geometry = g;
    }
    (this.outline.material as THREE.LineBasicMaterial).color.set(color);
    return chosen.length ? this.outline : null;
  }

  dispose(): void {
    for (const d of this.drawn.values()) this.free(d);
    this.drawn.clear();
    this.byObject.clear();
    this.outline.geometry.dispose();
    (this.outline.material as THREE.Material).dispose();
  }
}

/** A box's twelve edges, by its corners numbered as bits x, y, z. */
const BOX_EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];
